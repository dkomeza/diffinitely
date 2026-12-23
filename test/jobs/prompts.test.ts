import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { fill, loadPrompts } from "../../src/jobs/index.ts";

describe("prompts", () => {
	it("loads the shipped templates, which take every value the jobs fill in", async () => {
		const p = await loadPrompts("prompts");
		expect(() =>
			fill(p.review, {
				REPO: "",
				CONTEXT_DIR: "",
				MODE: "",
				SCOPE: "",
				GUIDE: "",
				INSTRUCTIONS: "",
			}),
		).not.toThrow();
		expect(() =>
			fill(p.reply, { REPO: "", CONTEXT_DIR: "", GUIDE: "", INSTRUCTIONS: "" }),
		).not.toThrow();
		expect(p.guide).toContain("## Severity");
	});

	it("ships an explain template that takes the values of a page", async () => {
		const explain = await readFile("prompts/explain.md", "utf8");
		const filled = fill(explain, { REPO: "o/a", CONTEXT_DIR: "/ctx" });
		expect(filled).not.toContain("{{");
	});

	it("fills values literally and rejects unknown keys", () => {
		expect(fill("a {{X}} b {{X}}", { X: "$& $1" })).toBe("a $& $1 b $& $1");
		expect(() => fill("a", { X: "" })).toThrow("template has no {{X}}");
	});
});
