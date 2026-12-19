import { describe, expect, it } from "vitest";
import {
	approvalAfterDiscussion,
	earlierNotes,
	lastReviewedHead,
	notesBlock,
	ownThreads,
	type PriorReview,
	type ReviewMark,
	reviewMark,
} from "../../src/engine/index.ts";
import { BOT, HEAD, rawThread } from "./fixtures.ts";

function mark(over: Partial<ReviewMark> = {}): ReviewMark {
	return {
		head: HEAD,
		blockOn: "blocking",
		incomplete: false,
		generalConcern: false,
		outsideBlocking: 0,
		bareRequest: false,
		...over,
	};
}

function review(
	m: Partial<ReviewMark>,
	over: Partial<PriorReview> = {},
	notes = "",
): PriorReview {
	return {
		state: "CHANGES_REQUESTED",
		commitId: HEAD,
		body: `x\n${notesBlock(notes)}\n${reviewMark(mark(m))}`,
		...over,
	};
}

const plain: PriorReview = {
	state: "COMMENTED",
	commitId: HEAD,
	body: "a reply without a mark",
};

describe("lastReviewedHead", () => {
	it("skips incomplete runs and reviews without a mark", () => {
		const reviews = [
			review({ head: "a" }),
			plain,
			review({ head: "b", incomplete: true }),
		];
		expect(lastReviewedHead(reviews, "blocking")).toBe("a");
		expect(lastReviewedHead(reviews.slice(1), "blocking")).toBeUndefined();
		expect(lastReviewedHead([], "blocking")).toBeUndefined();
	});

	it("ignores a pending review that was never published", () => {
		const reviews = [
			review({ head: "a" }),
			review({ head: "b" }, { state: "PENDING" }, "draft notes"),
		];
		expect(lastReviewedHead(reviews, "blocking")).toBe("a");
		expect(earlierNotes(reviews, () => true)).not.toContain("draft notes");
	});

	it("needs a review with the same blockOn before a follow-up", () => {
		const normal = review({ head: "a" });
		const strict = review({ head: "b", blockOn: "should-fix" });
		const capped = review({
			head: "c",
			blockOn: "should-fix",
			incomplete: true,
		});
		expect(lastReviewedHead([normal], "should-fix")).toBeUndefined();
		expect(lastReviewedHead([normal, strict, capped], "should-fix")).toBe("b");
		expect(lastReviewedHead([normal, capped], "should-fix")).toBeUndefined();
	});

	it("forces a full review after a block no thread carries", () => {
		for (const extra of [
			{ outsideBlocking: 1 },
			{ generalConcern: true },
			{ bareRequest: true },
		]) {
			expect(
				lastReviewedHead([review({ head: "a", ...extra })], "blocking"),
			).toBeUndefined();
		}
	});
});

describe("earlierNotes", () => {
	it("joins notes oldest first and skips heads that are gone", () => {
		const reviews = [
			review({ head: "a".repeat(40) }, {}, "first"),
			plain,
			review({ head: "g".repeat(40) }, {}, "gone"),
			review({ head: "b".repeat(40) }, {}, "second"),
		];
		const text = earlierNotes(reviews, (h) => !h.startsWith("g"));
		expect(text.indexOf("first")).toBeLessThan(text.indexOf("second"));
		expect(text).not.toContain("gone");
		expect(text).toContain(`Review of ${"a".repeat(12)}`);
		expect(earlierNotes([], () => true)).toBe("");
	});
});

describe("approvalAfterDiscussion", () => {
	const settled = ownThreads(
		[
			rawThread("T1", 11, { resolved: true }),
			rawThread("T2", 12, { blocks: false }),
		],
		BOT,
	);

	it("approves when the last request's blocking threads are all resolved", () => {
		expect(approvalAfterDiscussion([review({})], settled, HEAD)).toEqual(
			mark(),
		);
	});

	it("keeps the blockOn of the review it follows", () => {
		expect(
			approvalAfterDiscussion([review({ blockOn: "should-fix" })], [], HEAD)
				?.blockOn,
		).toBe("should-fix");
	});

	it("does not approve while a blocking thread is open, even if resolved by hand", () => {
		const open = ownThreads([rawThread("T1", 11)], BOT);
		const byHand = ownThreads(
			[rawThread("T1", 11, { resolved: true, resolvedBy: "someone" })],
			BOT,
		);
		expect(approvalAfterDiscussion([review({})], open, HEAD)).toBeUndefined();
		expect(approvalAfterDiscussion([review({})], byHand, HEAD)).toBeUndefined();
	});

	it("does not approve on an old head, an incomplete run or a reason outside threads", () => {
		for (const m of [
			{ head: "o".repeat(40) },
			{ incomplete: true },
			{ generalConcern: true },
			{ outsideBlocking: 1 },
			{ bareRequest: true },
		]) {
			expect(approvalAfterDiscussion([review(m)], [], HEAD)).toBeUndefined();
		}
		expect(
			approvalAfterDiscussion(
				[review({}, { commitId: "o".repeat(40) })],
				[],
				HEAD,
			),
		).toBeUndefined();
	});

	it("does nothing if the last review already approved or there is none", () => {
		expect(
			approvalAfterDiscussion(
				[review({}), review({}, { state: "APPROVED" })],
				[],
				HEAD,
			),
		).toBeUndefined();
		expect(approvalAfterDiscussion([plain], [], HEAD)).toBeUndefined();
	});
});
