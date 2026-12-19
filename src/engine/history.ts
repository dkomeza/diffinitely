import { type ReviewMark, readNotes, readReviewMark } from "./markers.ts";
import type { BlockOn } from "./output.ts";
import type { Thread } from "./threads.ts";

/** One of the reviewer's own earlier reviews on the PR, oldest first. */
export type PriorReview = {
	state:
		| "APPROVED"
		| "CHANGES_REQUESTED"
		| "COMMENTED"
		| "DISMISSED"
		| "PENDING";
	commitId: string | null;
	body: string;
};

/**
 * The head of the last completed review made with the same `blockOn`, which
 * a follow-up review can build on; undefined means review the whole PR.
 * A stricter rule that now applies (say a label was added) needs a full
 * review first, and so does a review that blocked for a reason no thread
 * carries, since a follow-up would forget it.
 */
export function lastReviewedHead(
	reviews: readonly PriorReview[],
	blockOn: BlockOn,
): string | undefined {
	for (let i = reviews.length - 1; i >= 0; i--) {
		const review = reviews[i];
		if (review === undefined || review.state === "PENDING") continue;
		const mark = readReviewMark(review.body);
		if (mark === undefined || mark.incomplete || mark.blockOn !== blockOn) {
			continue;
		}
		if (mark.generalConcern || mark.outsideBlocking > 0 || mark.bareRequest) {
			return undefined;
		}
		return mark.head;
	}
	return undefined;
}

/**
 * Agent notes of earlier reviews whose head `keep` accepts (normally: still
 * in the branch's history), oldest first, for the next review to build on.
 */
export function earlierNotes(
	reviews: readonly PriorReview[],
	keep: (head: string) => boolean,
): string {
	const parts: string[] = [];
	for (const r of reviews) {
		if (r.state === "PENDING") continue;
		const notes = readNotes(r.body);
		const head = readReviewMark(r.body)?.head ?? "";
		if (notes !== "" && keep(head)) {
			parts.push(`## Review of ${head.slice(0, 12) || "?"}\n\n${notes}`);
		}
	}
	return parts.join("\n\n");
}

/**
 * After a thread is resolved in discussion: the mark to approve with, if the
 * reviewer's last verdict on the current head requested changes only
 * because of threads that are now all resolved; otherwise undefined.
 */
export function approvalAfterDiscussion(
	reviews: readonly PriorReview[],
	threads: readonly Thread[],
	headSha: string,
): ReviewMark | undefined {
	let last: { review: PriorReview; mark: ReviewMark } | undefined;
	for (const review of reviews) {
		const mark = readReviewMark(review.body);
		if (mark !== undefined && review.state !== "PENDING") {
			last = { review, mark };
		}
	}
	if (last === undefined) return undefined;
	const { review, mark } = last;
	if (
		review.state !== "CHANGES_REQUESTED" ||
		review.commitId !== headSha ||
		mark.head !== headSha ||
		mark.incomplete ||
		mark.generalConcern ||
		mark.outsideBlocking > 0 ||
		mark.bareRequest
	) {
		return undefined;
	}
	if (threads.some((t) => t.blocks && !t.resolved)) return undefined;
	return { ...mark, bareRequest: false };
}
