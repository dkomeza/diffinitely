import { describe, expect, it } from "vitest";
import {
	blocks,
	commentableLines,
	placeFindings,
	scopeFindings,
} from "../../src/engine/index.ts";
import { DIFF, finding, WALK } from "./fixtures.ts";

describe("blocks", () => {
	it("blocks on blocking always and on should-fix only when the repo asks", () => {
		expect(blocks("blocking", "blocking")).toBe(true);
		expect(blocks("should-fix", "blocking")).toBe(false);
		expect(blocks("should-fix", "should-fix")).toBe(true);
		expect(blocks("nit", "should-fix")).toBe(false);
	});
});

describe("placeFindings", () => {
	it("puts findings on diff lines inline and the rest in the body", () => {
		const inside = finding({ line: 12 });
		const outside = finding({ line: 30 });
		const cross = finding({ line: 42, startLine: 11 });
		const otherFile = finding({ path: "motor/foc.c", line: 1 });
		const { inline, outside: out } = placeFindings(
			[inside, outside, cross, otherFile],
			commentableLines(DIFF),
		);
		expect(inline).toEqual([inside, finding({ line: 42 })]);
		expect(out).toEqual([outside, otherFile]);
	});

	it("keeps a valid range and drops one that runs backwards", () => {
		const lines = commentableLines(DIFF);
		const ok = finding({ line: 13, startLine: 11 });
		const backwards = finding({ line: 11, startLine: 13 });
		const { inline } = placeFindings([ok, backwards], lines);
		expect(inline).toEqual([ok, finding({ line: 11 })]);
	});
});

describe("scopeFindings", () => {
	it("caps nits in a full review", () => {
		const fs = [
			...[0, 1, 2, 3, 4].map((i) =>
				finding({ severity: "nit", title: String(i) }),
			),
			finding({ severity: "should-fix" }),
		];
		const { kept, dropped } = scopeFindings(fs, undefined);
		expect(
			kept.filter((f) => f.severity === "nit").map((f) => f.title),
		).toEqual(["0", "1", "2"]);
		expect(dropped).toHaveLength(2);
		expect(kept.some((f) => f.severity === "should-fix")).toBe(true);
	});

	it("keeps blocking anywhere and should-fix only on new lines in a follow-up", () => {
		const since = commentableLines(DIFF);
		const fs = [
			finding({ severity: "blocking", line: 500 }),
			finding({ severity: "should-fix", line: 11 }),
			finding({ severity: "should-fix", line: 500 }),
			finding({ severity: "should-fix", path: "x.c" }),
			finding({ severity: "nit", line: 11 }),
		];
		const { kept, dropped } = scopeFindings(fs, since);
		expect(kept.map((f) => [f.severity, f.path, f.line])).toEqual([
			["blocking", WALK, 500],
			["should-fix", WALK, 11],
		]);
		expect(dropped).toHaveLength(3);
		expect(scopeFindings(fs, new Map()).kept.map((f) => f.severity)).toEqual([
			"blocking",
		]);
	});

	it("drops should-fix on context lines in a follow-up", () => {
		const since = commentableLines(DIFF, { addedOnly: true });
		const { kept, dropped } = scopeFindings(
			[
				finding({ severity: "should-fix", line: 10 }),
				finding({ severity: "should-fix", line: 12 }),
			],
			since,
		);
		expect(kept.map((f) => f.line)).toEqual([12]);
		expect(dropped.map((f) => f.line)).toEqual([10]);
	});
});
