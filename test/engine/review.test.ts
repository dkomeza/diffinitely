import { describe, expect, it } from "vitest";
import {
	decide,
	ownThreads,
	type PlanReviewInput,
	planReview,
	readFindingMark,
	readNotes,
	readReviewMark,
	threadsToResolve,
} from "../../src/engine/index.ts";
import { BOT, DIFF, finding, HEAD, output, rawThread } from "./fixtures.ts";

function plan(over: Partial<PlanReviewInput> = {}) {
	return planReview({
		output: output(),
		diff: DIFF,
		sinceDiff: undefined,
		threads: [],
		resolvedIds: new Set(),
		blockOn: "blocking",
		headSha: HEAD,
		slug: "diffinitely",
		...over,
	});
}

describe("decide", () => {
	const base = {
		findings: [],
		openBlockingThreads: 0,
		verdict: "approve",
		generalConcern: false,
		blockOn: "blocking",
	} as const;

	it("approves only when nothing blocks", () => {
		expect(decide(base)).toBe("APPROVE");
		expect(decide({ ...base, findings: [finding({ severity: "nit" })] })).toBe(
			"APPROVE",
		);
		expect(decide({ ...base, findings: [finding()] })).toBe("REQUEST_CHANGES");
		expect(decide({ ...base, openBlockingThreads: 1 })).toBe("REQUEST_CHANGES");
	});

	it("blocks on should-fix only when the repo asks", () => {
		const findings = [finding({ severity: "should-fix" })];
		expect(decide({ ...base, findings })).toBe("APPROVE");
		expect(decide({ ...base, findings, blockOn: "should-fix" })).toBe(
			"REQUEST_CHANGES",
		);
	});

	it("lets Claude only make the verdict stricter", () => {
		expect(decide({ ...base, verdict: "request_changes" })).toBe(
			"REQUEST_CHANGES",
		);
		expect(decide({ ...base, generalConcern: true })).toBe("REQUEST_CHANGES");
	});
});

describe("threadsToResolve", () => {
	it("takes only the reviewer's open threads, once each", () => {
		const threads = ownThreads(
			[
				rawThread("T1", 11),
				rawThread("T2", 12, { resolved: true }),
				rawThread("T3", 13, { resolved: true, resolvedBy: "x" }),
			],
			BOT,
		);
		const out = output({
			resolvedThreads: [
				{ threadId: "T1", reason: "fixed" },
				{ threadId: "T1", reason: "again" },
				{ threadId: "T2", reason: "already settled" },
				{ threadId: "T3", reason: "taken back" },
				{ threadId: "NOT-OURS", reason: "x" },
			],
		});
		expect(
			threadsToResolve(out, threads).map((r) => [r.thread.id, r.reason]),
		).toEqual([
			["T1", "fixed"],
			["T3", "taken back"],
		]);
	});
});

describe("planReview", () => {
	it("approves a clean review with the head and mode in its mark", () => {
		const p = plan();
		expect(p.event).toBe("APPROVE");
		expect(readReviewMark(p.body)).toEqual({
			head: HEAD,
			blockOn: "blocking",
			incomplete: false,
			generalConcern: false,
			outsideBlocking: 0,
			bareRequest: false,
		});
		expect(p.body).toContain("`@diffinitely review`");
	});

	it("puts findings inline or in the body and marks each comment", () => {
		const p = plan({
			output: output({
				findings: [finding(), finding({ line: 200 })],
				verdict: "request_changes",
			}),
		});
		expect(p.event).toBe("REQUEST_CHANGES");
		expect(p.comments).toHaveLength(1);
		expect(readFindingMark(p.comments[0]?.body ?? "")).toEqual({
			blocks: true,
			severity: "blocking",
			category: "bug",
		});
		expect(p.body).toContain("Findings outside the diff");
		expect(readReviewMark(p.body)?.outsideBlocking).toBe(1);
	});

	it("keeps a multi-line range on the comment", () => {
		const p = plan({
			output: output({
				findings: [finding({ line: 13, startLine: 11, severity: "nit" })],
			}),
		});
		expect(p.comments[0]).toMatchObject({ line: 13, startLine: 11 });
	});

	it("marks a request for changes with no blocking finding as bare", () => {
		const cases = [
			[[], "request_changes", true],
			[[finding()], "request_changes", false],
			[[], "approve", false],
		] as const;
		for (const [findings, verdict, bare] of cases) {
			const p = plan({ output: output({ findings: [...findings], verdict }) });
			expect(readReviewMark(p.body)?.bareRequest).toBe(bare);
		}
	});

	it("counts open blocking threads unless resolved this run", () => {
		const threads = ownThreads([rawThread("T1", 11), rawThread("T2", 12)], BOT);
		expect(plan({ threads, resolvedIds: new Set(["T1"]) }).event).toBe(
			"REQUEST_CHANGES",
		);
		const p = plan({ threads, resolvedIds: new Set(["T1", "T2"]) });
		expect(p.event).toBe("APPROVE");
		expect(plan({ threads, resolvedIds: new Set(["T1"]) }).body).toContain(
			"1 earlier blocking threads still open",
		);
	});

	it("approves a follow-up whose only blocker is on code the new commits didn't touch", () => {
		const p = plan({
			output: output({
				findings: [finding({ severity: "should-fix", line: 500 })],
				verdict: "request_changes",
			}),
			sinceDiff: "",
			blockOn: "should-fix",
		});
		expect(p.event).toBe("APPROVE");
		expect(p.comments).toEqual([]);
		expect(p.body).not.toContain("Findings outside the diff");
		expect(p.body).toContain("Not blocking (code outside the new commits)");
		expect(p.body).toContain("asked only for code outside");
		expect(p.body).not.toContain("_r_");
		expect(readReviewMark(p.body)?.outsideBlocking).toBe(0);
		expect(p.dropped).toHaveLength(1);
	});

	it("keeps Claude's reason when an open thread still blocks", () => {
		const threads = ownThreads([rawThread("T1", 11)], BOT);
		const p = plan({
			output: output({
				findings: [finding({ severity: "should-fix", line: 500 })],
				verdict: "request_changes",
			}),
			sinceDiff: "",
			blockOn: "should-fix",
			threads,
		});
		expect(p.event).toBe("REQUEST_CHANGES");
		expect(p.body).not.toContain("asked only for code outside");
	});

	it("keeps other reasons to block in a follow-up", () => {
		const dropped = finding({ severity: "should-fix", line: 500 });
		for (const extra of [
			{ generalConcern: true },
			{ findings: [dropped, finding({ line: 500 })] },
		]) {
			const p = plan({
				output: output({
					findings: [dropped],
					verdict: "request_changes",
					...extra,
				}),
				sinceDiff: "",
				blockOn: "should-fix",
			});
			expect(p.event).toBe("REQUEST_CHANGES");
		}
		const bare = plan({
			output: output({ verdict: "request_changes" }),
			sinceDiff: "",
			blockOn: "should-fix",
		});
		expect(bare.event).toBe("REQUEST_CHANGES");
	});

	it("hides the notes in the body and leaves them out of the fallback", () => {
		const p = plan({
			output: output({
				agentNotes: "detail",
				findings: [finding()],
				verdict: "request_changes",
			}),
		});
		expect(readNotes(p.body)).toBe("detail");
		expect(readNotes(p.fallbackBody)).toBe("");
		expect(p.fallbackBody).toContain("Findings outside the diff");
		expect(readReviewMark(p.fallbackBody)?.outsideBlocking).toBe(1);
	});

	it("titles a strict review", () => {
		expect(plan({ blockOn: "should-fix" }).body).toMatch(
			/^## Review \(strict\): Approved/,
		);
	});
});
