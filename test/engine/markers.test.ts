import { describe, expect, it } from "vitest";
import {
	findingMark,
	MAX_NOTES_CHARS,
	notesBlock,
	type ReviewMark,
	readFindingMark,
	readNotes,
	readReviewMark,
	reviewMark,
} from "../../src/engine/index.ts";

const mark: ReviewMark = {
	head: "a".repeat(40),
	blockOn: "should-fix",
	incomplete: false,
	generalConcern: false,
	outsideBlocking: 2,
	bareRequest: false,
};

describe("markers", () => {
	it("round-trips a review mark inside other text", () => {
		expect(readReviewMark(`## Review\n\ntext\n${reviewMark(mark)}\n`)).toEqual(
			mark,
		);
	});

	it("round-trips a finding mark", () => {
		const m = {
			blocks: true,
			severity: "should-fix",
			category: "safety",
		} as const;
		expect(readFindingMark(`x\n\n${findingMark(m)}`)).toEqual(m);
	});

	it("returns undefined for missing, broken or wrong-shaped marks", () => {
		expect(readReviewMark("no marker")).toBeUndefined();
		expect(
			readReviewMark("<!-- diffinitely:review {not json} -->"),
		).toBeUndefined();
		expect(
			readReviewMark('<!-- diffinitely:review {"head": 1} -->'),
		).toBeUndefined();
		expect(
			readFindingMark('<!-- diffinitely:finding {"blocks": true} -->'),
		).toBeUndefined();
		expect(readReviewMark("<!-- diffinitely:review {")).toBeUndefined();
	});

	it("reads the bldc reviewer's marks", () => {
		const legacy =
			'<!-- ai-review:review {"bare_request": false, "capped": false, "general_concern": true, "head": "abc", "outside_blocking": 1, "safety": true} -->';
		expect(readReviewMark(legacy)).toEqual({
			head: "abc",
			blockOn: "should-fix",
			incomplete: false,
			generalConcern: true,
			outsideBlocking: 1,
			bareRequest: false,
		});
		expect(
			readReviewMark(
				'<!-- ai-review:review {"head": "abc", "capped": true} -->',
			),
		).toMatchObject({
			blockOn: "blocking",
			incomplete: true,
		});
		expect(
			readFindingMark(
				'<!-- ai-review:finding {"blocks": true, "category": "bug", "severity": "blocking"} -->',
			),
		).toEqual({ blocks: true, category: "bug", severity: "blocking" });
		expect(readNotes("<!-- ai-review:notes\nold notes\n-->")).toBe("old notes");
	});
});

describe("notes", () => {
	it("are hidden and can't close the comment early", () => {
		const block = notesBlock("- traced `a.c`\n- x --> y <!-- z");
		const notes = readNotes(`body\n${block}\n${reviewMark(mark)}`);
		expect(notes).toContain("traced `a.c`");
		expect(notes).not.toContain("--");
		expect(block.replace(/<!--[\s\S]*?-->/g, "")).toBe("");
	});

	it("are left out when empty", () => {
		expect(notesBlock("  \n")).toBe("");
		expect(readNotes("nothing here")).toBe("");
	});

	it("are truncated when long", () => {
		const notes = readNotes(notesBlock("x".repeat(100_000)));
		expect(notes.length).toBeLessThan(MAX_NOTES_CHARS + 100);
		expect(notes).toContain("[notes truncated]");
	});
});
