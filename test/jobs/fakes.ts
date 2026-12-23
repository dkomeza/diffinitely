import { pino } from "pino";
import type { SessionRequest, SessionResult } from "../../src/claude/index.ts";
import type { RawThread, ReviewOutput } from "../../src/engine/index.ts";
import type {
	ConfigLookup,
	PullInfo,
	ReviewRecord,
} from "../../src/github/index.ts";
import type { JobDeps, PrApi } from "../../src/jobs/index.ts";
import { DIFF, HEAD } from "../engine/fixtures.ts";

export {
	DIFF,
	finding,
	HEAD,
	output,
	rawThread,
	WALK,
} from "../engine/fixtures.ts";

export const repo = {
	fullName: "o/a",
	defaultBranch: "main",
	installationId: 7,
};

export type Call = { method: string; args: unknown[] };

export function pullInfo(over: Partial<PullInfo> = {}): PullInfo {
	return {
		number: 5,
		title: "t",
		body: "",
		state: "open",
		draft: false,
		author: { login: "dkomeza", isBot: false },
		headSha: HEAD,
		baseSha: "b".repeat(40),
		baseRef: "main",
		labels: [],
		...over,
	};
}

/** An in-memory PR that records every call. */
export class FakePr implements PrApi {
	info = pullInfo();
	reviewList: ReviewRecord[] = [];
	threadList: RawThread[] = [];
	diffs: Record<string, string> = { full: DIFF };
	fileList = ["app/core/walk.c", "old.c", "app/new.h"];
	rejectInline = false;
	calls: Call[] = [];

	#record(method: string, ...args: unknown[]) {
		this.calls.push({ method, args });
	}
	named(method: string): unknown[][] {
		return this.calls.filter((c) => c.method === method).map((c) => c.args);
	}

	async pull() {
		return this.info;
	}
	async diff(range?: { since: string; head: string }) {
		this.#record("diff", range);
		return range === undefined
			? (this.diffs.full ?? "")
			: (this.diffs[range.since] ?? "");
	}
	async files() {
		return this.fileList;
	}
	async reviews() {
		return this.reviewList;
	}
	async threads() {
		return this.threadList;
	}
	async createReview(review: Parameters<PrApi["createReview"]>[0]) {
		this.#record("createReview", review);
		if (this.rejectInline && review.comments.length > 0)
			throw Object.assign(new Error("Unprocessable"), { status: 422 });
		return 1;
	}
	async dismissReview(id: number, message: string) {
		this.#record("dismissReview", id, message);
	}
	async replyInThread(commentId: number, body: string) {
		this.#record("replyInThread", commentId, body);
	}
	async setThreadResolved(threadId: string, resolved: boolean) {
		this.#record("setThreadResolved", threadId, resolved);
	}
	async comment(body: string) {
		this.#record("comment", body);
	}
	async startCheck(headSha: string) {
		this.#record("startCheck", headSha);
		return 99;
	}
	async finishCheck(id: number, result: Parameters<PrApi["finishCheck"]>[1]) {
		this.#record("finishCheck", id, result);
	}
}

export type Harness = {
	pr: FakePr;
	deps: JobDeps;
	runs: SessionRequest<unknown>[];
	context: Record<string, string>;
	disposed: () => boolean;
	files: Record<string, string>;
	setConfig(lookup: ConfigLookup): void;
	setResult(result: SessionResult<unknown>): void;
};

/** Jobs wired to fakes; `result` is what every Claude session returns. */
export function harness(): Harness {
	const pr = new FakePr();
	const runs: SessionRequest<unknown>[] = [];
	const context: Record<string, string> = {};
	const files: Record<string, string> = {};
	let disposed = false;
	let config: ConfigLookup = { kind: "none" };
	let result: SessionResult<unknown> = {
		kind: "ok",
		output: okOutput(),
		turns: 3,
		costUsd: 0.1,
	};
	const deps: JobDeps = {
		slug: "diffinitely",
		botLogin: "diffinitely[bot]",
		github: {
			pr: () => pr,
			config: async () => config,
			text: async (_repo, path) => files[path],
			token: async () => "ghs_token",
		},
		run: async <T>(req: SessionRequest<T>) => {
			runs.push(req as SessionRequest<unknown>);
			return result as SessionResult<T>;
		},
		workspace: async () => ({
			checkout: "/ws/checkout",
			context: "/ws/context",
			writeContext: async (f) => {
				Object.assign(context, f);
			},
			read: async () => undefined,
			search: async () => [],
			dispose: async () => {
				disposed = true;
			},
		}),
		prompts: {
			review:
				"{{REPO}} {{CONTEXT_DIR}} {{MODE}} {{SCOPE}} {{GUIDE}} {{INSTRUCTIONS}}",
			reply: "{{REPO}} {{CONTEXT_DIR}} {{GUIDE}} {{INSTRUCTIONS}}",
			guide: "GUIDE",
		},
		log: pino({ level: "silent" }),
	};
	return {
		pr,
		deps,
		runs,
		context,
		files,
		disposed: () => disposed,
		setConfig: (c) => {
			config = c;
		},
		setResult: (r) => {
			result = r;
		},
	};
}

function okOutput(): ReviewOutput {
	return {
		summary: "s",
		agentNotes: "notes",
		findings: [],
		resolvedThreads: [],
		verdict: "approve",
		verdictReason: "fine",
		generalConcern: false,
	};
}

export const ctx = () => ({ jobId: 1, signal: new AbortController().signal });
