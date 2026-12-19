import { blocks } from "./findings.ts";
import {
	findingMark,
	notesBlock,
	type ReviewMark,
	reviewMark,
} from "./markers.ts";
import type { BlockOn, Finding, Severity } from "./output.ts";

export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES";

function title(event: ReviewEvent | "INCOMPLETE", blockOn: BlockOn): string {
	const verdict = {
		APPROVE: "Approved",
		REQUEST_CHANGES: "Changes requested",
		INCOMPLETE: "not completed",
	}[event];
	const mode = blockOn === "should-fix" ? " (strict)" : "";
	return `## Review${mode}: ${verdict}`;
}

export function findingText(f: Finding): string {
	const tag: string[] = [f.category, f.severity];
	if (f.confidence === "uncertain") tag.push("uncertain");
	return `**[${tag.join(" · ")}]** ${f.title.trim()}\n\n${f.body.trim()}`;
}

/** An inline comment: the finding plus the marker later runs read. */
export function findingComment(f: Finding, blockOn: BlockOn): string {
	const mark = findingMark({
		blocks: blocks(f.severity, blockOn),
		severity: f.severity,
		category: f.category,
	});
	return `${findingText(f)}\n\n${mark}`;
}

function findingList(heading: string, findings: readonly Finding[]): string[] {
	if (findings.length === 0) return [];
	const items = findings.map(
		(f) =>
			`- \`${f.path}:${f.line}\` ${findingText(f).replaceAll("\n", "\n  ")}`,
	);
	return [`### ${heading}\n`, ...items, ""];
}

function footer(slug: string): string {
	return (
		"<sub>Reply in a thread to discuss a finding; I re-check it and resolve " +
		`it if you're right. Comment \`@${slug} review\` to run the review again.</sub>`
	);
}

export type ReviewBodyInput = {
	event: ReviewEvent;
	summary: string;
	reason: string;
	counts: Record<Severity, number>;
	/** Earlier blocking threads that are still open. */
	stillBlocking: number;
	/** Findings that couldn't go inline. */
	outside: readonly Finding[];
	/** Follow-up findings on code the new commits didn't change. */
	notBlocking: readonly Finding[];
	agentNotes: string;
	mark: ReviewMark;
	slug: string;
};

export function reviewBody(input: ReviewBodyInput): string {
	const parts = [
		title(input.event, input.mark.blockOn),
		"",
		input.summary.trim(),
		"",
	];
	const tally = (Object.entries(input.counts) as [Severity, number][])
		.filter(([, n]) => n > 0)
		.map(([severity, n]) => `${n} ${severity}`);
	if (input.stillBlocking > 0) {
		tally.push(`${input.stillBlocking} earlier blocking threads still open`);
	}
	if (tally.length > 0) parts.push(`**Findings:** ${tally.join(", ")}.`, "");
	parts.push(...findingList("Findings outside the diff", input.outside));
	parts.push(
		...findingList(
			"Not blocking (code outside the new commits)",
			input.notBlocking,
		),
	);
	parts.push(`_${input.reason.trim()}_`, "", footer(input.slug));
	const notes = notesBlock(input.agentNotes);
	if (notes !== "") parts.push(notes);
	parts.push(reviewMark(input.mark));
	return parts.join("\n");
}

/** Posted as a COMMENT review when a run hits a cap or fails. */
export function incompleteBody(input: {
	head: string;
	blockOn: BlockOn;
	reason: string;
	slug: string;
}): string {
	return [
		title("INCOMPLETE", input.blockOn),
		"",
		`The review ${input.reason}, so I'm not approving this commit. ` +
			`Comment \`@${input.slug} review\` to try again.`,
		"",
		reviewMark({
			head: input.head,
			blockOn: input.blockOn,
			incomplete: true,
			generalConcern: false,
			outsideBlocking: 0,
			bareRequest: false,
		}),
	].join("\n");
}

export function approvedAfterDiscussionBody(mark: ReviewMark): string {
	return [
		title("APPROVE", mark.blockOn),
		"",
		"All blocking findings on this commit were resolved in discussion.",
		"",
		reviewMark(mark),
	].join("\n");
}
