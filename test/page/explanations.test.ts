import { describe, expect, it } from "vitest";
import { checkOutput, type PageOutput } from "../../src/page/index.ts";
import { explanation, place } from "./fixtures.ts";

const APP = ["void tick(void) {", "\twalk();", "\trun();", "\twalk();", "}"];

function check(
	e: Partial<PageOutput["explanations"][number]>,
	over: Partial<Parameters<typeof checkOutput>[1]> = {},
) {
	const result = checkOutput(
		{ summary: "s", explanations: [explanation(e)] },
		{
			fileLines: (path) => (path === "app.c" ? APP : undefined),
			mentions: () => [],
			quotable: [],
			...over,
		},
	);
	const [popup] = result.popups;
	if (popup === undefined) throw new Error("no popup");
	return { ...result, popup };
}

describe("places", () => {
	it("shows the repository's lines around the cited one", () => {
		const { popup, droppedPlaces } = check({ usedAt: [place()] });
		expect(popup.usedAt).toEqual([
			{
				path: "app.c",
				note: "each tick",
				line: 2,
				lines: [
					{ number: 1, text: "void tick(void) {" },
					{ number: 2, text: "\twalk();" },
					{ number: 3, text: "\trun();" },
				],
			},
		]);
		expect(droppedPlaces).toBe(0);
	});

	it.each([
		[5, 4],
		[1, 2],
		[900, 4],
	])("moves a wrong line number %i to the nearest match", (line, found) => {
		expect(check({ usedAt: [place({ line })] }).popup.usedAt[0]?.line).toBe(
			found,
		);
	});

	it.each([
		["code that isn't in the file", { code: "fly();" }],
		["a file that doesn't exist", { path: "made-up.c" }],
		["blank code", { code: " \n" }],
	])("drops and counts %s", (_name, over) => {
		const { popup, droppedPlaces } = check({
			usedAt: [place()],
			related: [place(over)],
		});
		expect(popup.usedAt).toHaveLength(1);
		expect(popup.related).toEqual([]);
		expect(droppedPlaces).toBe(1);
	});

	it("limits how much code a place can show", () => {
		const long = Array.from({ length: 100 }, (_, i) => `line${i + 1};`);
		const { popup } = check(
			{
				related: [place({ line: 50, code: "line50;", before: 99, after: 99 })],
			},
			{ fileLines: () => long },
		);
		expect(popup.related[0]?.lines).toHaveLength(21);
	});
});

describe("reasons", () => {
	const why = { text: "The PR says:", quote: "clearing it could crash VESC" };

	it("keeps a quote whatever its line breaks, markers and case", () => {
		const { popup, droppedReasons } = check(
			{ why },
			{ quotable: ["+// so Clearing it\n+// could `crash` VESC."] },
		);
		expect(popup.why).toEqual(why);
		expect(droppedReasons).toBe(0);
	});

	it("accepts a comment in a file it points to", () => {
		const { popup } = check(
			{ why, related: [place({ path: "vesc.c", code: "int x;" })] },
			{
				fileLines: () => ["int x;", "// clearing it", "// could crash VESC"],
			},
		);
		expect(popup.why).toEqual(why);
	});

	it.each([
		["made up", "it is faster this way"],
		["too short to mean anything", "crash VESC"],
	])("drops a reason whose quote is %s", (_name, quote) => {
		const { popup, droppedReasons } = check(
			{ why: { text: "Because.", quote } },
			{ quotable: ["clearing it could crash VESC"] },
		);
		expect(popup.why).toBeNull();
		expect(droppedReasons).toBe(1);
	});
});

describe("other mentions", () => {
	const found = [
		{ path: "app.c", line: 2, text: "\twalk();" },
		{ path: "app.c", line: 4, text: "\twalk();" },
		{ path: "other.c", line: 2, text: "cb = walk;" },
	];

	it("lists every line that isn't already shown", () => {
		const { popup } = check(
			{ usedAt: [place({ before: 0, after: 0 })] },
			{ mentions: () => found },
		);
		expect(popup.otherMentions).toEqual(found.slice(1));
	});

	it("stays inside the file for a local name", () => {
		const { popup } = check({ onlyInFile: "app.c" }, { mentions: () => found });
		expect(popup.otherMentions).toEqual(found.slice(0, 2));
	});
});
