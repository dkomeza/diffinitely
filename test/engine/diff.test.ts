import { describe, expect, it } from "vitest";
import { unquotePath } from "../../src/engine/diff.ts";
import { commentableLines, filterDiff } from "../../src/engine/index.ts";
import { DIFF, WALK } from "./fixtures.ts";

const keys = (m: Map<number, number> | undefined) =>
	[...(m?.keys() ?? [])].sort((a, b) => a - b);

describe("commentableLines", () => {
	it("maps added and context lines to their hunk", () => {
		const lines = commentableLines(DIFF);
		const walk = lines.get(WALK);
		expect(keys(walk)).toEqual([10, 11, 12, 13, 41, 42, 43]);
		expect(walk?.get(11)).toBe(walk?.get(13));
		expect(walk?.get(11)).not.toBe(walk?.get(42));
		expect(lines.has("old.c")).toBe(false);
		expect(keys(lines.get("app/new.h"))).toEqual([1, 2]);
	});

	it("keeps only added lines when asked", () => {
		const lines = commentableLines(DIFF, { addedOnly: true });
		expect(keys(lines.get(WALK))).toEqual([11, 12, 42]);
		expect(keys(lines.get("app/new.h"))).toEqual([1, 2]);
	});

	it("handles an empty diff and a file without hunks", () => {
		expect(commentableLines("").size).toBe(0);
		const modeOnly =
			"diff --git a/x.sh b/x.sh\nold mode 100644\nnew mode 100755\n";
		expect(commentableLines(modeOnly).size).toBe(0);
	});

	it("doesn't mistake a removed line starting with -- for a file header", () => {
		const diff = `diff --git a/a.sql b/a.sql
--- a/a.sql
+++ b/a.sql
@@ -1,3 +1,3 @@
--- a comment
+-- a new comment
 select 1;
`;
		expect(keys(commentableLines(diff).get("a.sql"))).toEqual([1, 2]);
	});

	it("keeps a path with spaces", () => {
		const diff =
			"diff --git a/a b.txt b/a b.txt\n--- a/a b.txt\n+++ b/a b.txt\n@@ -0,0 +1 @@\n+x\n";
		expect(keys(commentableLines(diff).get("a b.txt"))).toEqual([1]);
	});
});

describe("quoted paths", () => {
	it("decodes git's quoting of non-ASCII and special characters", () => {
		const diff =
			'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"\n--- "a/caf\\303\\251.ts"\n+++ "b/caf\\303\\251.ts"\n@@ -0,0 +1 @@\n+x\n';
		expect([...commentableLines(diff).keys()]).toEqual(["café.ts"]);
	});

	it("unquotes escapes and leaves plain paths alone", () => {
		expect(unquotePath('"b/a\\tb\\"c\\\\d.txt"')).toBe('b/a\tb"c\\d.txt');
		expect(unquotePath("b/plain.ts")).toBe("b/plain.ts");
		expect(unquotePath('"b/\\360\\237\\232\\262.md"')).toBe("b/🚲.md");
	});
});

describe("filterDiff", () => {
	const diff = [
		"diff --git a/src/a.ts b/src/a.ts",
		"--- a/src/a.ts",
		"+++ b/src/a.ts",
		"@@ -1 +1 @@",
		"-old",
		"+new",
		"diff --git a/lib/gen.js b/lib/gen.js",
		"--- a/lib/gen.js",
		"+++ b/lib/gen.js",
		"@@ -1 +1 @@",
		"+generated",
		"diff --git a/lib/gone.js b/lib/gone.js",
		"deleted file mode 100644",
		"--- a/lib/gone.js",
		"+++ /dev/null",
		"@@ -1 +0,0 @@",
		"-x",
		"diff --git a/img/logo.png b/img/logo.png",
		"Binary files a/img/logo.png and b/img/logo.png differ",
		"",
	].join("\n");

	it("drops the sections of rejected files and keeps the rest intact", () => {
		const out = filterDiff(
			diff,
			(p) => !p.startsWith("lib/") && !p.endsWith(".png"),
		);
		expect(out).toBe(
			[
				"diff --git a/src/a.ts b/src/a.ts",
				"--- a/src/a.ts",
				"+++ b/src/a.ts",
				"@@ -1 +1 @@",
				"-old",
				"+new",
				"",
			].join("\n"),
		);
	});

	it("keeps everything when nothing is rejected, and handles an empty diff", () => {
		expect(filterDiff(diff, () => true)).toBe(diff);
		expect(filterDiff("", () => false)).toBe("");
	});
});
