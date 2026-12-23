import { describe, expect, it } from "vitest";
import {
	checkOutput,
	type PageInput,
	type PageOutput,
	parseDiff,
	renderPage,
} from "../../src/page/index.ts";
import { explanation, place } from "./fixtures.ts";

const line = (path: string, text: string) =>
	`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n+${text}\n`;

function page(
	diff: string,
	explanations: PageOutput["explanations"] = [explanation()],
	over: Partial<PageInput> = {},
): string {
	return renderPage({
		pr: { repo: "o/a", number: 5, title: "Walk", headSha: "h".repeat(40) },
		summary: "s",
		files: parseDiff(diff),
		ignoredPaths: [],
		checked: checkOutput(
			{ summary: "s", explanations },
			{
				fileLines: () => ['x = "<b>";', "walk();"],
				mentions: () => [],
				quotable: ["walk it b now"],
			},
		),
		assets: { css: "", js: "" },
		...over,
	});
}

const NAME = '<button class="name" data-popup="0">walk</button>';

describe("renderPage", () => {
	it("links a name to its popup, but not in comments, strings or longer words", () => {
		const html = page(line("a.c", 'walk(walker, "walk"); // walk'));
		expect(html.split(NAME)).toHaveLength(2);
		expect(html).toContain('<template id="popup-0">');
	});

	it("keeps a local name inside its file and prefers it there", () => {
		const html = page(line("a.c", "walk();") + line("b.c", "walk();"), [
			explanation(),
			explanation({ onlyInFile: "b.c" }),
		]);
		expect(html.split(NAME)).toHaveLength(2);
		expect(html.split('data-popup="1"')).toHaveLength(2);
	});

	it("escapes the PR's text, its code and Claude's words", () => {
		const evil = "<img src=x onerror=alert(1)>";
		const html = page(
			line(`${evil}.c`, evil),
			[
				explanation({
					does: evil,
					check: evil,
					kind: evil,
					usedAt: [place({ note: evil })],
				}),
			],
			{
				pr: { repo: "o/a", number: 5, title: evil, headSha: evil },
				summary: evil,
				ignoredPaths: [evil],
			},
		);
		expect(html).not.toContain("<img");
		expect(html).not.toContain('"<b>"');
	});

	it("says so when a new name has no stated reason", () => {
		expect(page("")).toContain("Not stated in the PR.");
		expect(page("", [explanation({ status: "existing" })])).not.toContain(
			"Not stated",
		);
	});

	it("shows code in backticks and a quoted comment without its marks", () => {
		const html = page("", [
			explanation({
				does: "Calls `a < b`.",
				why: { text: "A comment says:", quote: "// walk it\n// `b` now" },
			}),
		]);
		expect(html).toContain("Calls <code>a &lt; b</code>.");
		expect(html).toContain("<q> walk it <code>b</code> now</q>");
	});

	it("unfolds only the first use", () => {
		const html = page("", [
			explanation({
				usedAt: [place({ note: "one" }), place({ note: "two" })],
				related: [place({ note: "three" })],
			}),
		]);
		expect(html).toContain("<details open><summary><span>one<");
		expect(html).toContain("<details><summary><span>two<");
		expect(html).toContain("<details><summary><span>three<");
	});

	it("folds tests and docs and opens the rest", () => {
		const open = (path: string) =>
			page(line(path, "x")).includes('<details class="file" open>');
		expect(["src/a.ts", "src/latest/a.ts"].map(open)).toEqual([true, true]);
		expect(
			["tests/a.c", "src/a.test.ts", "docs/a.c", "README.md"].map(open),
		).toEqual([false, false, false, false]);
	});

	it("names ignored files and counts what was left out", () => {
		const html = page(
			"",
			[
				explanation({
					usedAt: [place({ code: "nope" })],
					why: { text: "t", quote: "never said this" },
				}),
			],
			{ ignoredPaths: ["gen/a.c"] },
		);
		expect(html).toContain("gen/a.c");
		expect(html).toContain("1 code reference(s)");
		expect(html).toContain("1 reason(s)");
	});

	it("reads # as a comment only where it is one", () => {
		expect(page(line("a.toml", "x = 1 # walk"))).not.toContain(NAME);
		expect(page(line("a.c", "#define W walk"))).toContain(NAME);
	});
});
