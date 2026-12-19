import { describe, expect, it } from "vitest";
import { reviewMark } from "../../src/engine/index.ts";
import { createJobHandler, MAX_REPLIES } from "../../src/jobs/index.ts";
import { ctx, HEAD, harness, rawThread, repo } from "./fakes.ts";

const job = {
	kind: "reply" as const,
	repo,
	pr: 5,
	commentId: 21,
	threadRootId: 11,
};

async function run(h: ReturnType<typeof harness>) {
	await createJobHandler(h.deps)(
		{
			id: 2,
			job,
			state: "running",
			createdAt: 0,
			startedAt: 0,
			finishedAt: null,
			error: null,
		},
		ctx().signal,
	);
}

function withReply(
	h: ReturnType<typeof harness>,
	extra: { id: number; login: string }[] = [],
) {
	const t = rawThread("T1", 11);
	t.comments.push({
		databaseId: 21,
		author: { login: "dkomeza" },
		body: "fixed it",
	});
	for (const c of extra)
		t.comments.push({
			databaseId: c.id,
			author: { login: c.login },
			body: "x",
		});
	h.pr.threadList = [t];
}

const changesRequested = {
	id: 1,
	author: "diffinitely[bot]",
	state: "CHANGES_REQUESTED" as const,
	commitId: HEAD,
	body: reviewMark({
		head: HEAD,
		blockOn: "blocking",
		incomplete: false,
		generalConcern: false,
		outsideBlocking: 0,
		bareRequest: false,
	}),
};

describe("reply job", () => {
	it("answers, resolves, and approves when no blocking thread is left", async () => {
		const h = harness();
		withReply(h);
		h.pr.reviewList = [changesRequested];
		h.setResult({
			kind: "ok",
			output: { reply: "Right, thanks.", resolve: true },
			turns: 1,
			costUsd: 0,
		});
		await run(h);
		expect(h.pr.named("replyInThread")).toEqual([[11, "Right, thanks."]]);
		expect(h.pr.named("setThreadResolved")).toEqual([["T1", true]]);
		const review = h.pr.named("createReview")[0]?.[0] as { event: string };
		expect(review.event).toBe("APPROVE");
		expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
			conclusion: "success",
		});
		const thread = JSON.parse(h.context["thread.json"] ?? "{}");
		expect(thread.comments.map((c: { byYou: boolean }) => c.byYou)).toEqual([
			true,
			false,
		]);
		expect(h.disposed()).toBe(true);
	});

	it("keeps the thread open and doesn't approve when the reply is wrong", async () => {
		const h = harness();
		withReply(h);
		h.pr.reviewList = [changesRequested];
		h.setResult({
			kind: "ok",
			output: { reply: "Still broken at a.c:3.", resolve: false },
			turns: 1,
			costUsd: 0,
		});
		await run(h);
		expect(h.pr.named("setThreadResolved")).toEqual([]);
		expect(h.pr.named("createReview")).toEqual([]);
	});

	it("doesn't approve while another blocking thread is open", async () => {
		const h = harness();
		withReply(h);
		h.pr.threadList.push(rawThread("T2", 12));
		h.pr.reviewList = [changesRequested];
		h.setResult({
			kind: "ok",
			output: { reply: "ok", resolve: true },
			turns: 1,
			costUsd: 0,
		});
		await run(h);
		expect(h.pr.named("createReview")).toEqual([]);
	});

	it("skips other threads, answered replies and threads at the cap", async () => {
		const cases: [string, (h: ReturnType<typeof harness>) => void][] = [
			[
				"not ours",
				(h) => {
					h.pr.threadList = [rawThread("T1", 11, { author: "someone" })];
					h.pr.threadList[0]?.comments.push({
						databaseId: 21,
						author: { login: "dkomeza" },
						body: "?",
					});
				},
			],
			[
				"answered",
				(h) => withReply(h, [{ id: 22, login: "diffinitely[bot]" }]),
			],
			[
				"cap",
				(h) => {
					const t = rawThread("T1", 11);
					for (let i = 0; i < MAX_REPLIES; i++) {
						t.comments.push({
							databaseId: 100 + i,
							author: { login: "dkomeza" },
							body: "?",
						});
						t.comments.push({
							databaseId: 200 + i,
							author: { login: "diffinitely" },
							body: "!",
						});
					}
					t.comments.push({
						databaseId: 21,
						author: { login: "dkomeza" },
						body: "again",
					});
					h.pr.threadList = [t];
				},
			],
			[
				"closed",
				(h) => {
					withReply(h);
					h.pr.info.state = "closed";
				},
			],
			[
				"bad config",
				(h) => {
					withReply(h);
					h.setConfig({
						kind: "invalid",
						path: ".diffinitely.yml",
						errors: ["x"],
					});
				},
			],
		];
		for (const [name, setup] of cases) {
			const h = harness();
			setup(h);
			await run(h);
			expect(h.runs, name).toHaveLength(0);
			expect(h.pr.calls, name).toEqual([]);
		}
	});

	it("says so in the thread when the run doesn't finish", async () => {
		const h = harness();
		withReply(h);
		h.setResult({ kind: "capped", reason: "the 30-minute time cap", turns: 4 });
		await run(h);
		expect(h.pr.named("replyInThread")[0]?.[1]).toContain(
			"hit the 30-minute time cap",
		);
		expect(h.pr.named("setThreadResolved")).toEqual([]);
	});
});
