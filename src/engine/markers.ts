import { z } from "zod";
import { CATEGORIES, SEVERITIES } from "./output.ts";

/**
 * Hidden HTML comments in review and comment bodies. They are the reviewer's
 * memory on the PR: which findings block, which head a review covered, and
 * the notes for the next review. GitHub doesn't show them; the API returns
 * them.
 *
 * Markers written by the Actions-based reviewer in CycleIQ/bldc
 * (`ai-review:*`) are read too, so its open threads keep counting.
 */

const FINDING = "diffinitely:finding";
const REVIEW = "diffinitely:review";
const NOTES = "diffinitely:notes";
const LEGACY = {
	finding: "ai-review:finding",
	review: "ai-review:review",
	notes: "ai-review:notes",
};

/** GitHub rejects a review body over 65,536 characters. */
export const MAX_NOTES_CHARS = 20_000;

const findingMarkSchema = z.object({
	blocks: z.boolean(),
	severity: z.enum(SEVERITIES),
	category: z.enum(CATEGORIES),
});
export type FindingMark = z.infer<typeof findingMarkSchema>;

const reviewMarkSchema = z.object({
	head: z.string(),
	blockOn: z.enum(["blocking", "should-fix"]),
	/** The run hit a cap or failed: it reviewed nothing. */
	incomplete: z.boolean(),
	/** Reasons to block that live in no thread, so a follow-up would lose them. */
	generalConcern: z.boolean(),
	outsideBlocking: z.int().min(0),
	bareRequest: z.boolean(),
});
export type ReviewMark = z.infer<typeof reviewMarkSchema>;

const legacyReviewMarkSchema = z
	.object({
		head: z.string(),
		safety: z.boolean().default(false),
		capped: z.boolean().default(false),
		general_concern: z.boolean().default(false),
		outside_blocking: z.int().min(0).default(0),
		bare_request: z.boolean().default(false),
	})
	.transform(
		(m): ReviewMark => ({
			head: m.head,
			blockOn: m.safety ? "should-fix" : "blocking",
			incomplete: m.capped,
			generalConcern: m.general_concern,
			outsideBlocking: m.outside_blocking,
			bareRequest: m.bare_request,
		}),
	);

function write(kind: string, data: object): string {
	return `<!-- ${kind} ${JSON.stringify(data)} -->`;
}

function readJson(kind: string, body: string): unknown {
	const start = body.indexOf(`<!-- ${kind} {`);
	if (start === -1) return undefined;
	const from = start + kind.length + 6;
	const end = body.indexOf("} -->", from);
	if (end === -1) return undefined;
	try {
		return JSON.parse(body.slice(from, end + 1));
	} catch {
		return undefined;
	}
}

export function findingMark(mark: FindingMark): string {
	return write(FINDING, mark);
}

export function readFindingMark(body: string): FindingMark | undefined {
	for (const kind of [FINDING, LEGACY.finding]) {
		const parsed = findingMarkSchema.safeParse(readJson(kind, body));
		if (parsed.success) return parsed.data;
	}
	return undefined;
}

export function reviewMark(mark: ReviewMark): string {
	return write(REVIEW, mark);
}

export function readReviewMark(body: string): ReviewMark | undefined {
	const current = reviewMarkSchema.safeParse(readJson(REVIEW, body));
	if (current.success) return current.data;
	const legacy = legacyReviewMarkSchema.safeParse(
		readJson(LEGACY.review, body),
	);
	return legacy.success ? legacy.data : undefined;
}

/** Agent notes as an HTML comment, or "" when there are none. */
export function notesBlock(notes: string): string {
	let text = notes.trim();
	if (text === "") return "";
	if (text.length > MAX_NOTES_CHARS) {
		text = `${text.slice(0, MAX_NOTES_CHARS)}\n[notes truncated]`;
	}
	// No "--" at all, so nothing in the notes can end the comment early.
	text = text.replaceAll("--", "-&#45;");
	return `<!-- ${NOTES}\n${text}\n-->`;
}

export function readNotes(body: string): string {
	for (const kind of [NOTES, LEGACY.notes]) {
		const start = body.indexOf(`<!-- ${kind}\n`);
		if (start === -1) continue;
		const from = start + kind.length + 6;
		const end = body.indexOf("\n-->", from);
		if (end !== -1) return body.slice(from, end);
	}
	return "";
}
