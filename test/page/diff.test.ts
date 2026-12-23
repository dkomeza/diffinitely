import { describe, expect, it } from "vitest";
import { parseDiff } from "../../src/page/index.ts";

const EDIT = `diff --git a/a.c b/a.c
index 1111111..2222222 100644
--- a/a.c
+++ b/a.c
@@ -10,3 +10,4 @@ int f(void)
 	int x;
--- gone
+++ here
+	x = 1;
 	return x;
\\ No newline at end of file
@@ -30 +31 @@
-old
+new
`;

describe("parseDiff", () => {
	it("numbers removed lines on the old side and the rest on the new", () => {
		const [file] = parseDiff(EDIT);
		expect(file?.path).toBe("a.c");
		expect(file?.hunks).toEqual([
			{
				heading: "int f(void)",
				lines: [
					{ kind: "context", number: 10, text: "\tint x;" },
					{ kind: "removed", number: 11, text: "-- gone" },
					{ kind: "added", number: 11, text: "++ here" },
					{ kind: "added", number: 12, text: "\tx = 1;" },
					{ kind: "context", number: 13, text: "\treturn x;" },
				],
			},
			{
				heading: "",
				lines: [
					{ kind: "removed", number: 30, text: "old" },
					{ kind: "added", number: 31, text: "new" },
				],
			},
		]);
	});

	it.each([
		[
			"deleted",
			"diff --git a/old.c b/old.c\ndeleted file mode 100644\n--- a/old.c\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n",
			"old.c",
			1,
		],
		[
			"renamed",
			"diff --git a/a b.c b/c d.c\nsimilarity index 100%\nrename from a b.c\nrename to c d.c\n",
			"c d.c",
			0,
		],
		[
			"binary",
			"diff --git a/a b.png b/a b.png\nindex 1..2 100644\nBinary files a/a b.png and b/a b.png differ\n",
			"a b.png",
			0,
		],
		[
			"quoted",
			'diff --git "a/caf\\303\\251.png" "b/caf\\303\\251.png"\nBinary files differ\n',
			"café.png",
			0,
		],
	])("names a %s file", (_kind, diff, path, hunks) => {
		const files = parseDiff(diff);
		expect(files.map((f) => f.path)).toEqual([path]);
		expect(files[0]?.hunks).toHaveLength(hunks);
	});

	it("gives no files for an empty diff", () => {
		expect(parseDiff("")).toEqual([]);
	});
});
