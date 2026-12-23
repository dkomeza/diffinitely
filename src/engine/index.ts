/**
 * The review rules, ported from the Actions-based reviewer in CycleIQ/bldc.
 * Pure: everything comes in as arguments, nothing is fetched or posted here.
 */

export {
	commentableLines,
	type DiffLines,
	filterDiff,
	unquotePath,
} from "./diff.ts";
export {
	blocks,
	countBySeverity,
	MAX_NITS,
	placeFindings,
	scopeFindings,
} from "./findings.ts";
export {
	approvalAfterDiscussion,
	earlierNotes,
	lastReviewedHead,
	type PriorReview,
} from "./history.ts";
export {
	type FindingMark,
	findingMark,
	MAX_NOTES_CHARS,
	notesBlock,
	type ReviewMark,
	readFindingMark,
	readNotes,
	readReviewMark,
	reviewMark,
} from "./markers.ts";
export {
	type BlockOn,
	CATEGORIES,
	type Category,
	type Finding,
	findingSchema,
	type ReplyOutput,
	type ReviewOutput,
	replyOutputSchema,
	reviewOutputSchema,
	SEVERITIES,
	type Severity,
} from "./output.ts";
export { redact } from "./redact.ts";
export {
	approvedAfterDiscussionBody,
	incompleteBody,
	type ReviewEvent,
} from "./render.ts";
export {
	decide,
	type InlineComment,
	type PlanReviewInput,
	planReview,
	type ReviewPlan,
	threadsToResolve,
} from "./review.ts";
export {
	ownThreads,
	type RawThread,
	sameLogin,
	type Thread,
} from "./threads.ts";
