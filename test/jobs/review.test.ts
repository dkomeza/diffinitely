import { describe, expect, it } from "vitest";
import { readReviewMark, reviewMark } from "../../src/engine/index.ts";
import { createJobHandler } from "../../src/jobs/index.ts";
import {
	ctx,
	finding,
	HEAD,
	harness,
	output,
	rawThread,
	repo,
	WALK,
} from "./fakes.ts";

type Review = {
	event: string;
	body: string;
	comments: unknown[];
	commitId: string;
};

const job = (over: Record<string, unknown> = {}) => ({
	kind: "review" as const,
	repo,
	pr: 5,
	headSha: HEAD,
	scope: "full" as const,
	trigger: "opened",
	...over,
});

async function run(
	h: ReturnType<typeof harness>,
	over: Record<string, unknown> = {},
) {
	await createJobHandler(h.deps)(
		{
			id: 1,
			job: job(over),
			state: "running",
			createdAt: 0,
			startedAt: 0,
			finishedAt: null,
			error: null,
		},
		ctx().signal,
	);
}

function reviews(h: ReturnType<typeof harness>): Review[] {
	return h.pr.named("createReview").map((a) => a[0] as Review);
}

function ourReview(
	head: string,
	state = "APPROVED",
	over: Record<string, unknown> = {},
) {
	const body = `x\n${reviewMark({ head, blockOn: "blocking", incomplete: false, generalConcern: false, outsideBlocking: 0, bareRequest: false, ...over })}`;
	return {
		id: 1,
		author: "diffinitely[bot]",
		state: state as "APPROVED",
		commitId: head,
		body,
	};
}

describe("review job", () => {
	it("reviews the head on a fresh checkout and approves a clean PR", async () => {
		const h = harness();
		await run(h);
		const [review] = reviews(h);
		expect(review?.event).toBe("APPROVE");
		expect(review?.commitId).toBe(HEAD);
		expect(readReviewMark(review?.body ?? "")?.head).toBe(HEAD);
		expect(h.pr.named("startCheck")).toEqual([[HEAD]]);
		expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
			conclusion: "success",
		});
		expect(Object.keys(h.context).sort()).toEqual([
			"diff.patch",
			"files.txt",
			"pr.json",
			"threads.json",
		]);
		const req = h.runs[0];
		expect(req).toMatchObject({
			cwd: "/ws/checkout",
			contextDir: "/ws/context",
			model: "opus",
			effort: "medium",
		});
		expect(req?.prompt).toContain("o/a /ws/context Review mode: normal");
		expect(req?.prompt).toContain("Scope: a full review");
		expect(req?.prompt.endsWith("GUIDE None.")).toBe(true);
		expect(h.disposed()).toBe(true);
	});

	it("requests changes with inline findings, falling back to the body when GitHub rejects them", async () => {
		const h = harness();
		h.setResult({
			kind: "ok",
			output: output({
				verdict: "request_changes",
				findings: [finding({ path: WALK, line: 11 })],
			}),
			turns: 1,
			costUsd: 0,
		});
		h.pr.rejectInline = true;
		await run(h);
		const [first, second] = reviews(h);
		expect(first?.event).toBe("REQUEST_CHANGES");
		expect(first?.comments).toHaveLength(1);
		expect(second?.comments).toEqual([]);
		expect(second?.event).toBe("REQUEST_CHANGES");
		expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
			conclusion: "success",
			title: "Changes requested",
		});
	});

	it("skips closed, draft and stale PRs, a repo that opted out and a reviewed commit", async () => {
		const cases: [
			string,
			(h: ReturnType<typeof harness>) => void,
			Record<string, unknown>?,
		][] = [
			[
				"closed",
				(h) => {
					h.pr.info.state = "closed";
				},
			],
			[
				"draft",
				(h) => {
					h.pr.info.draft = true;
				},
			],
			["stale", () => {}, { headSha: "other" }],
			[
				"disabled",
				(h) =>
					h.setConfig({
						kind: "ok",
						path: ".diffinitely.yml",
						config: { enabled: false },
					}),
			],
			[
				"reviewed",
				(h) => {
					h.pr.reviewList = [ourReview(HEAD)];
				},
			],
			["label without rule", () => {}, { label: "safety" }],
			[
				"nothing new",
				(h) => {
					h.pr.reviewList = [ourReview(HEAD)];
				},
				{ scope: "follow-up", trigger: "synchronize" },
			],
		];
		for (const [name, setup, over] of cases) {
			const h = harness();
			setup(h);
			await run(h, over);
			expect(
				h.pr.calls.filter((c) => c.method !== "diff"),
				name,
			).toEqual([]);
			expect(h.runs, name).toHaveLength(0);
		}
	});

	it("reviews a reviewed commit again when asked to", async () => {
		const h = harness();
		h.pr.reviewList = [ourReview(HEAD)];
		await run(h, { trigger: "review requested", headSha: null });
		expect(reviews(h)).toHaveLength(1);
	});

	it("reports an invalid config once, without approving", async () => {
		const h = harness();
		h.setConfig({
			kind: "invalid",
			path: ".diffinitely.yml",
			errors: ["line 1: colour: unknown setting"],
		});
		await run(h);
		const [review] = reviews(h);
		expect(review?.event).toBe("COMMENT");
		expect(review?.body).toContain(
			"`.diffinitely.yml` is invalid (line 1: colour: unknown setting)",
		);
		expect(readReviewMark(review?.body ?? "")?.incomplete).toBe(true);
		expect(h.runs).toHaveLength(0);

		h.pr.reviewList = [
			{
				id: 2,
				author: "diffinitely[bot]",
				state: "COMMENTED",
				commitId: HEAD,
				body: review?.body ?? "",
			},
		];
		h.pr.calls = [];
		await run(h);
		expect(reviews(h)).toHaveLength(0);
	});

	it("stops on a missing instructions file", async () => {
		const h = harness();
		h.setConfig({
			kind: "ok",
			path: ".diffinitely.yml",
			config: { instructions: "docs/review.md" },
		});
		await run(h);
		expect(reviews(h)[0]?.body).toContain(
			"`docs/review.md` is missing on main",
		);
		expect(h.runs).toHaveLength(0);
	});

	it("uses repo instructions, context files, ignore globs and a matching label rule", async () => {
		const h = harness();
		h.files["docs/review.md"] = "Check the units.";
		h.files["docs/spec.md"] = "spec";
		h.pr.info.labels = ["safety"];
		h.setConfig({
			kind: "ok",
			path: ".diffinitely.yml",
			config: {
				instructions: "docs/review.md",
				context: ["docs/spec.md"],
				ignore: ["old.c"],
				rules: [
					{ when: { label: "safety" }, block_on: "should-fix", effort: "max" },
				],
			},
		});
		await run(h, { label: "safety", trigger: "labeled" });
		const req = h.runs[0];
		expect(req?.prompt).toContain("Check the units.");
		expect(req?.prompt).toContain("Review mode: strict");
		expect(req?.effort).toBe("max");
		expect(h.context["repo/docs/spec.md"]).toBe("spec");
		expect(h.context["diff.patch"]).not.toContain("old.c");
		expect(h.context["files.txt"]).not.toContain("old.c");
	});

	it("reviews only what changed since the last review on a push", async () => {
		const h = harness();
		const prev = "p".repeat(40);
		h.pr.reviewList = [ourReview(prev, "APPROVED")];
		h.pr.reviewList[0] = {
			...ourReview(prev),
			body: `${ourReview(prev).body}\n<!-- diffinitely:notes\nold notes\n-->`,
		};
		h.pr.diffs[prev] = "since";
		await run(h, { scope: "follow-up", trigger: "synchronize" });
		expect(h.pr.named("diff")).toContainEqual([{ since: prev, head: HEAD }]);
		expect(h.context["since.patch"]).toBe("since");
		expect(h.context).toHaveProperty("previous_notes.md");
		expect(h.runs[0]?.prompt).toContain(`Your last review covered ${prev}`);
	});

	it("replies to and resolves the threads the review settles", async () => {
		const h = harness();
		h.pr.threadList = [rawThread("T1", 11), rawThread("T2", 12)];
		h.setResult({
			kind: "ok",
			output: output({
				resolvedThreads: [{ threadId: "T1", reason: "fixed" }],
			}),
			turns: 1,
			costUsd: 0,
		});
		await run(h);
		expect(h.pr.named("replyInThread")).toEqual([[11, "Resolved: fixed"]]);
		expect(h.pr.named("setThreadResolved")).toEqual([["T1", true]]);
		// T2 still blocks.
		expect(reviews(h)[0]?.event).toBe("REQUEST_CHANGES");
	});

	it("posts an incomplete review when a cap or a failure ends the run", async () => {
		for (const result of [
			{ kind: "capped" as const, reason: "the 80-turn cap", turns: 80 },
			{ kind: "failed" as const, reason: "Claude failed: boom" },
		]) {
			const h = harness();
			h.setResult(result);
			await run(h);
			const [review] = reviews(h);
			expect(review?.event).toBe("COMMENT");
			expect(readReviewMark(review?.body ?? "")?.incomplete).toBe(true);
			expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
				conclusion: "failure",
				title: "Review incomplete",
			});
			expect(h.disposed()).toBe(true);
		}
	});

	it("fails the check if checkout fails before the review starts", async () => {
		const h = harness();
		h.deps.workspace = async () => {
			throw new Error("checkout failed");
		};
		await expect(run(h)).rejects.toThrow("checkout failed");
		expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
			conclusion: "failure",
			title: "Review failed",
		});
		expect(reviews(h)).toHaveLength(0);
	});

	it("closes the check run and cleans up when the job is aborted", async () => {
		const h = harness();
		const job2 = new AbortController();
		h.deps.run = async () => {
			job2.abort(new Error("superseded"));
			throw new Error("superseded");
		};
		await expect(
			createJobHandler(h.deps)(
				{
					id: 1,
					job: job(),
					state: "running",
					createdAt: 0,
					startedAt: 0,
					finishedAt: null,
					error: null,
				},
				job2.signal,
			),
		).rejects.toThrow("superseded");
		expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
			conclusion: "cancelled",
		});
		expect(reviews(h)).toHaveLength(0);
		expect(h.disposed()).toBe(true);
	});

	it("cancels the check run if the job is aborted during checkout", async () => {
		const h = harness();
		const ac = new AbortController();
		h.deps.workspace = async () => {
			ac.abort(new Error("superseded"));
			throw new Error("superseded");
		};
		await expect(
			createJobHandler(h.deps)(
				{
					id: 1,
					job: job(),
					state: "running",
					createdAt: 0,
					startedAt: 0,
					finishedAt: null,
					error: null,
				},
				ac.signal,
			),
		).rejects.toThrow("superseded");
		expect(h.pr.named("startCheck")).toEqual([[HEAD]]);
		expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
			conclusion: "cancelled",
			title: "Review cancelled",
		});
		expect(reviews(h)).toHaveLength(0);
	});

	it("does not open a check run if aborted before startCheck", async () => {
		const h = harness();
		const ac = new AbortController();
		const origThreads = h.pr.threads.bind(h.pr);
		h.pr.threads = async () => {
			ac.abort(new Error("superseded"));
			return origThreads();
		};
		await expect(
			createJobHandler(h.deps)(
				{
					id: 1,
					job: job(),
					state: "running",
					createdAt: 0,
					startedAt: 0,
					finishedAt: null,
					error: null,
				},
				ac.signal,
			),
		).rejects.toThrow("superseded");
		expect(h.pr.named("startCheck")).toEqual([]);
		expect(h.pr.named("finishCheck")).toEqual([]);
		expect(reviews(h)).toHaveLength(0);
	});

	it("cancels the check run immediately if aborted while startCheck is in flight", async () => {
		const h = harness();
		const ac = new AbortController();
		const origStart = h.pr.startCheck.bind(h.pr);
		h.pr.startCheck = async (headSha) => {
			ac.abort(new Error("superseded"));
			return origStart(headSha);
		};
		let checkoutCalled = false;
		h.deps.workspace = async () => {
			checkoutCalled = true;
			throw new Error("should not reach checkout");
		};
		await expect(
			createJobHandler(h.deps)(
				{
					id: 1,
					job: job(),
					state: "running",
					createdAt: 0,
					startedAt: 0,
					finishedAt: null,
					error: null,
				},
				ac.signal,
			),
		).rejects.toThrow("superseded");
		expect(checkoutCalled).toBe(false);
		expect(h.pr.named("startCheck")).toEqual([[HEAD]]);
		expect(h.pr.named("finishCheck")[0]?.[1]).toMatchObject({
			conclusion: "cancelled",
		});
	});
});
