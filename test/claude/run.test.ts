import type { Options, Query } from "@anthropic-ai/claude-agent-sdk";
import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createRunner, type SessionRequest } from "../../src/claude/index.ts";

const silent = pino({ level: "silent" });
const schema = z.object({ verdict: z.enum(["approve", "request_changes"]) });

function request(over: Partial<SessionRequest<z.infer<typeof schema>>> = {}) {
	return {
		prompt: "review it",
		cwd: "/work/checkout",
		contextDir: "/work/context",
		model: "opus",
		effort: "high" as const,
		caps: { turns: 80, minutes: 30 },
		schema,
		signal: new AbortController().signal,
		...over,
	};
}

function result(over: Record<string, unknown>) {
	return {
		type: "result",
		subtype: "success",
		is_error: false,
		num_turns: 12,
		result: "",
		total_cost_usd: 0.5,
		errors: [],
		...over,
	};
}

/** A fake `query` that yields the given messages and records its options. */
function fake(
	messages: unknown[] | ((options: Options) => AsyncGenerator<unknown>),
) {
	const seen: Options[] = [];
	const query = (params: { prompt: string; options: Options }) => {
		seen.push(params.options);
		const gen =
			typeof messages === "function"
				? messages(params.options)
				: (async function* () {
						yield* messages;
					})();
		return gen as unknown as Query;
	};
	return { query, seen };
}

/** Waits until the session is aborted, then fails the way the SDK does. */
async function* hang(options: Options): AsyncGenerator<unknown> {
	const signal = options.abortController?.signal;
	await new Promise((_, reject) =>
		signal?.addEventListener("abort", () => reject(new Error("aborted"))),
	);
}

afterEach(() => {
	vi.useRealTimers();
});

describe("createRunner", () => {
	it("runs a read-only session with nothing from the checkout and only the Claude token", async () => {
		vi.stubEnv("GITHUB_PRIVATE_KEY", "secret-key");
		const f = fake([result({ structured_output: { verdict: "approve" } })]);
		const run = createRunner({
			oauthToken: "oauth-token",
			log: silent,
			query: f.query,
		});
		await run(request());
		const o = f.seen[0];
		expect(o).toMatchObject({
			cwd: "/work/checkout",
			additionalDirectories: ["/work/context"],
			model: "opus",
			effort: "high",
			maxTurns: 80,
			tools: ["Read", "Grep", "Glob"],
			allowedTools: ["Read", "Grep", "Glob"],
			permissionMode: "dontAsk",
			settingSources: [],
			strictMcpConfig: true,
			persistSession: false,
		});
		expect(o?.outputFormat?.schema).toMatchObject({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "object",
		});
		expect(o?.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe("oauth-token");
		expect(Object.keys(o?.env ?? {}).sort()).toEqual(
			expect.not.arrayContaining(["GITHUB_PRIVATE_KEY"]),
		);
		expect(Object.values(o?.env ?? {})).not.toContain("secret-key");
	});

	it("returns the checked structured output", async () => {
		const f = fake([
			{ type: "assistant" },
			result({ structured_output: { verdict: "request_changes" } }),
		]);
		const run = createRunner({ oauthToken: "t", log: silent, query: f.query });
		expect(await run(request())).toEqual({
			kind: "ok",
			output: { verdict: "request_changes" },
			turns: 12,
			costUsd: 0.5,
		});
	});

	it("fails on output that doesn't match the schema", async () => {
		const f = fake([result({ structured_output: { verdict: "lgtm" } })]);
		const run = createRunner({ oauthToken: "t", log: silent, query: f.query });
		expect(await run(request())).toMatchObject({ kind: "failed" });
	});

	it("fails without a result, on an error result and when the SDK throws", async () => {
		const cases = [
			fake([]),
			fake([result({ is_error: true, result: "overloaded" })]),
			fake([result({ subtype: "error_during_execution", errors: ["boom"] })]),
			fake([result({ subtype: "error_max_structured_output_retries" })]),
			fake(async function* () {
				yield* [];
				throw new Error("spawn failed");
			}),
		];
		for (const f of cases) {
			const run = createRunner({
				oauthToken: "t",
				log: silent,
				query: f.query,
			});
			expect(await run(request())).toMatchObject({ kind: "failed" });
		}
	});

	it("reports the turn cap as capped", async () => {
		const f = fake([result({ subtype: "error_max_turns", num_turns: 80 })]);
		const run = createRunner({ oauthToken: "t", log: silent, query: f.query });
		expect(await run(request())).toEqual({
			kind: "capped",
			reason: "the 80-turn cap",
			turns: 80,
		});
	});

	it("aborts the session at the time cap and reports it as capped", async () => {
		vi.useFakeTimers();
		const f = fake(hang);
		const run = createRunner({ oauthToken: "t", log: silent, query: f.query });
		const pending = run(request({ caps: { turns: 80, minutes: 2 } }));
		await vi.advanceTimersByTimeAsync(2 * 60_000);
		expect(await pending).toMatchObject({
			kind: "capped",
			reason: "the 2-minute time cap",
		});
		expect(f.seen[0]?.abortController?.signal.aborted).toBe(true);
	});

	it("aborts the session and throws when the job is aborted", async () => {
		const job = new AbortController();
		const f = fake(hang);
		const run = createRunner({ oauthToken: "t", log: silent, query: f.query });
		const pending = run(request({ signal: job.signal }));
		job.abort(new Error("superseded"));
		await expect(pending).rejects.toThrow("superseded");
		expect(f.seen[0]?.abortController?.signal.aborted).toBe(true);
	});

	it("doesn't start when the job is already aborted", async () => {
		const job = new AbortController();
		job.abort(new Error("stopping"));
		const f = fake([]);
		const run = createRunner({ oauthToken: "t", log: silent, query: f.query });
		await expect(run(request({ signal: job.signal }))).rejects.toThrow(
			"stopping",
		);
		expect(f.seen).toHaveLength(0);
	});
});
