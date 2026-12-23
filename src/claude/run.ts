import {
	type Options,
	type Query,
	type SDKMessage,
	type SDKResultMessage,
	query as sdkQuery,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Logger } from "../log.ts";
import type { Caps, Effort } from "../repo-config/index.ts";

/** Claude reads the checkout and the context files; it never writes or runs anything. */
export const TOOLS = ["Read", "Grep", "Glob"];

export type SessionRequest<T> = {
	prompt: string;
	/** The PR's checkout. */
	cwd: string;
	/** Context files (diff, threads, notes) outside the checkout. */
	contextDir: string;
	model: string;
	effort: Effort;
	caps: Caps;
	/** What the structured output must be; it is checked again after the run. */
	schema: z.ZodType<T>;
	/** Aborts when the job is superseded or the service stops. */
	signal: AbortSignal;
};

export type SessionResult<T> =
	| { kind: "ok"; output: T; turns: number; costUsd: number }
	/** A cap ended it: the review is incomplete, never an approval. */
	| { kind: "capped"; reason: string; turns: number }
	| { kind: "failed"; reason: string };

type QueryFn = (params: { prompt: string; options: Options }) => Query;

type RunnerOptions = {
	/** Undefined uses the login of the Claude CLI in `HOME`. */
	oauthToken: string | undefined;
	log: Logger;
	/** Replaces the SDK's `query`; tests use it so that no Claude runs. */
	query?: QueryFn;
};

export type Runner = <T>(req: SessionRequest<T>) => Promise<SessionResult<T>>;

/**
 * Runs one Agent SDK session. The session gets the read-only tools and
 * nothing from the checkout's own settings, hooks or MCP servers, and an
 * environment with the Claude token only, so a review can't reach GitHub.
 * Throws only when `signal` aborts.
 */
export function createRunner(opts: RunnerOptions): Runner {
	const query = opts.query ?? (sdkQuery as QueryFn);
	return async <T>(req: SessionRequest<T>): Promise<SessionResult<T>> => {
		req.signal.throwIfAborted();
		const controller = new AbortController();
		const onAbort = () => controller.abort(req.signal.reason);
		req.signal.addEventListener("abort", onAbort, { once: true });
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			controller.abort(new Error("time cap"));
		}, req.caps.minutes * 60_000);
		const timeCap: SessionResult<T> = {
			kind: "capped",
			reason: `the ${req.caps.minutes}-minute time cap`,
			turns: 0,
		};
		try {
			let result: SDKResultMessage | undefined;
			const messages = query({
				prompt: req.prompt,
				options: sessionOptions(req, opts, controller),
			});
			for await (const message of messages as AsyncIterable<SDKMessage>) {
				if (message.type === "result") result = message;
			}
			if (timedOut) return timeCap;
			req.signal.throwIfAborted();
			return toResult(result, req);
		} catch (e) {
			if (timedOut) return timeCap;
			req.signal.throwIfAborted();
			return { kind: "failed", reason: `Claude failed: ${errorText(e)}` };
		} finally {
			clearTimeout(timer);
			req.signal.removeEventListener("abort", onAbort);
		}
	};
}

function sessionOptions<T>(
	req: SessionRequest<T>,
	opts: RunnerOptions,
	controller: AbortController,
): Options {
	const log = opts.log.child({ component: "claude" });
	return {
		cwd: req.cwd,
		additionalDirectories: [req.contextDir],
		model: req.model,
		effort: req.effort,
		maxTurns: req.caps.turns,
		tools: TOOLS,
		allowedTools: TOOLS,
		// Anything not allowed above is denied, never asked about.
		permissionMode: "dontAsk",
		settingSources: [],
		strictMcpConfig: true,
		persistSession: false,
		outputFormat: {
			type: "json_schema",
			// The CLI validates the schema with a validator that only knows
			// draft-07, and rejects zod's default draft 2020-12 `$schema`.
			schema: z.toJSONSchema(req.schema, { target: "draft-07" }),
		},
		abortController: controller,
		env: claudeEnv(opts.oauthToken),
		stderr: (data) => log.debug({ stderr: data.slice(-2000) }, "claude stderr"),
	};
}

/** The env replaces the service's own, which holds the GitHub key. */
export function claudeEnv(
	oauthToken: string | undefined,
): Record<string, string> {
	const env: Record<string, string> = {
		...(oauthToken === undefined
			? {}
			: { CLAUDE_CODE_OAUTH_TOKEN: oauthToken }),
		DISABLE_AUTOUPDATER: "1",
		CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
	};
	for (const key of ["PATH", "HOME", "LANG", "TMPDIR"]) {
		const value = process.env[key];
		if (value !== undefined) env[key] = value;
	}
	return env;
}

function toResult<T>(
	result: SDKResultMessage | undefined,
	req: SessionRequest<T>,
): SessionResult<T> {
	if (result === undefined)
		return { kind: "failed", reason: "Claude ended without a result" };
	const turns = result.num_turns;
	switch (result.subtype) {
		case "success": {
			if (result.is_error)
				return {
					kind: "failed",
					reason: `Claude reported an error: ${result.result.slice(0, 300)}`,
				};
			const parsed = req.schema.safeParse(result.structured_output);
			if (!parsed.success)
				return {
					kind: "failed",
					reason: `Claude's output didn't match the schema: ${parsed.error.issues[0]?.message ?? "invalid"}`,
				};
			return {
				kind: "ok",
				output: parsed.data,
				turns,
				costUsd: result.total_cost_usd,
			};
		}
		case "error_max_turns":
			return {
				kind: "capped",
				reason: `the ${req.caps.turns}-turn cap`,
				turns,
			};
		case "error_max_structured_output_retries":
			return {
				kind: "failed",
				reason: "Claude gave no valid structured output",
			};
		default:
			return {
				kind: "failed",
				reason: `Claude stopped with ${result.subtype}: ${result.errors.join("; ").slice(0, 300)}`,
			};
	}
}

function errorText(e: unknown): string {
	return (e instanceof Error ? e.message : String(e)).slice(0, 300);
}
