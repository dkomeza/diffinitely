import { commentableLines } from "./diff.ts";
import {
	blocks,
	countBySeverity,
	placeFindings,
	scopeFindings,
} from "./findings.ts";
import type { ReviewMark } from "./markers.ts";
import type { BlockOn, Finding, ReviewOutput } from "./output.ts";
import { findingComment, type ReviewEvent, reviewBody } from "./render.ts";
import type { Thread } from "./threads.ts";

export type InlineComment = {
	path: string;
	line: number;
	startLine?: number;
	body: string;
};

export type ReviewPlan = {
	event: ReviewEvent;
	body: string;
	comments: InlineComment[];
	/**
	 * For when GitHub rejects an inline comment: every finding in the body,
	 * without the notes, so an over-long body can't fail twice.
	 */
	fallbackBody: string;
	/** Findings left out by the scope rules, for the log. */
	dropped: Finding[];
};

export type PlanReviewInput = {
	output: ReviewOutput;
	/** The PR's diff, merge base to head. */
	diff: string;
	/** For a follow-up: the diff of the PR's files since the last reviewed head. */
	sinceDiff: string | undefined;
	threads: readonly Thread[];
	/** Threads actually resolved this run (see threadsToResolve). */
	resolvedIds: ReadonlySet<string>;
	blockOn: BlockOn;
	headSha: string;
	slug: string;
};

/** Open threads of the reviewer that Claude says are now settled. */
export function threadsToResolve(
	output: ReviewOutput,
	threads: readonly Thread[],
): { thread: Thread; reason: string }[] {
	const open = new Map(
		threads.filter((t) => !t.resolved).map((t) => [t.id, t]),
	);
	const out: { thread: Thread; reason: string }[] = [];
	for (const r of output.resolvedThreads) {
		const thread = open.get(r.threadId);
		if (thread !== undefined) {
			out.push({ thread, reason: r.reason });
			open.delete(r.threadId);
		}
	}
	return out;
}

/** The review event. Claude's verdict can make it stricter, never looser. */
export function decide(input: {
	findings: readonly Finding[];
	openBlockingThreads: number;
	verdict: ReviewOutput["verdict"];
	generalConcern: boolean;
	blockOn: BlockOn;
}): ReviewEvent {
	const blocked =
		input.verdict !== "approve" ||
		input.generalConcern ||
		input.openBlockingThreads > 0 ||
		input.findings.some((f) => blocks(f.severity, input.blockOn));
	return blocked ? "REQUEST_CHANGES" : "APPROVE";
}

/** Decides everything a review posts. The caller only sends it. */
export function planReview(input: PlanReviewInput): ReviewPlan {
	const { output, blockOn } = input;
	const isBlocking = (f: Finding) => blocks(f.severity, blockOn);

	const stillBlocking = input.threads.filter(
		(t) => !t.resolved && t.blocks && !input.resolvedIds.has(t.id),
	).length;

	const since =
		input.sinceDiff === undefined
			? undefined
			: commentableLines(input.sinceDiff, { addedOnly: true });
	const { kept, dropped } = scopeFindings(output.findings, since);
	const notBlocking = dropped.filter((f) => f.severity !== "nit");

	// A request for changes that rested only on dropped findings has
	// nothing left to fix.
	const verdict =
		output.verdict !== "approve" &&
		!output.generalConcern &&
		dropped.some(isBlocking) &&
		!kept.some(isBlocking)
			? "approve"
			: output.verdict;

	const { inline, outside } = placeFindings(kept, commentableLines(input.diff));
	const event = decide({
		findings: kept,
		openBlockingThreads: stillBlocking,
		verdict,
		generalConcern: output.generalConcern,
		blockOn,
	});
	const overridden = verdict !== output.verdict && event === "APPROVE";

	const mark = (outsideFindings: readonly Finding[]): ReviewMark => ({
		head: input.headSha,
		blockOn,
		incomplete: false,
		generalConcern: output.generalConcern,
		outsideBlocking: outsideFindings.filter(isBlocking).length,
		bareRequest:
			output.verdict !== "approve" && !output.findings.some(isBlocking),
	});
	const common = {
		event,
		summary: output.summary,
		reason: overridden
			? "Changes were asked only for code outside the new commits, listed above as not blocking."
			: output.verdictReason,
		counts: countBySeverity(kept),
		stillBlocking,
		notBlocking,
		slug: input.slug,
	};

	return {
		event,
		body: reviewBody({
			...common,
			outside,
			agentNotes: output.agentNotes,
			mark: mark(outside),
		}),
		comments: inline.map((f) => ({
			path: f.path,
			line: f.line,
			...(f.startLine === undefined ? {} : { startLine: f.startLine }),
			body: findingComment(f, blockOn),
		})),
		fallbackBody: reviewBody({
			...common,
			outside: kept,
			agentNotes: "",
			mark: mark(kept),
		}),
		dropped,
	};
}
