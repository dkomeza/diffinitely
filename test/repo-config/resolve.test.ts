import { describe, expect, it } from "vitest";
import {
	DEFAULTS,
	ignoredMatcher,
	labelTrigger,
	parseRepoConfig,
	type RepoConfig,
	resolveSettings,
	toInstructions,
} from "../../src/repo-config/index.ts";

function config(text: string): RepoConfig {
	const r = parseRepoConfig(text);
	if (!r.ok) throw new Error(r.errors.join("\n"));
	return r.config;
}

const none = { labels: [], changedPaths: [] };

describe("resolveSettings", () => {
	it("uses the defaults with no config", () => {
		expect(resolveSettings({}, none)).toEqual({
			enabled: true,
			instructions: [],
			blockOn: DEFAULTS.blockOn,
			model: DEFAULTS.model,
			effort: DEFAULTS.effort,
			caps: DEFAULTS.caps,
			context: [],
			ignore: [],
			trustedBots: [],
			matchedRules: [],
		});
	});

	it("honours enabled: false", () => {
		expect(resolveSettings(config("enabled: false"), none).enabled).toBe(false);
	});

	it("applies a rule by label and by changed path", () => {
		const c = config(`
instructions: guide.md
rules:
  - when: { label: safety }
    instructions: safety.md
    block_on: should-fix
    effort: max
    caps: { turns: 150, minutes: 50 }
  - when: { paths: ["hwconf/**"] }
    instructions: Check the pins.
`);
		const plain = resolveSettings(c, {
			labels: ["docs"],
			changedPaths: ["src/a.c"],
		});
		expect(plain.matchedRules).toEqual([]);
		expect(plain.instructions).toEqual([{ file: "guide.md" }]);

		const both = resolveSettings(c, {
			labels: ["safety"],
			changedPaths: ["hwconf/x/board.h"],
		});
		expect(both.matchedRules).toEqual([0, 1]);
		expect(both.instructions).toEqual([
			{ file: "guide.md" },
			{ file: "safety.md" },
			{ text: "Check the pins." },
		]);
		expect(both).toMatchObject({
			blockOn: "should-fix",
			effort: "max",
			caps: { turns: 150, minutes: 50 },
		});
	});

	it("needs both the label and a path when a rule names both", () => {
		const c = config(
			'rules:\n  - when: { label: safety, paths: ["motor/**"] }\n    effort: max\n',
		);
		expect(
			resolveSettings(c, { labels: ["safety"], changedPaths: ["docs/a.md"] })
				.matchedRules,
		).toEqual([]);
		expect(
			resolveSettings(c, { labels: ["safety"], changedPaths: ["motor/foc.c"] })
				.matchedRules,
		).toEqual([0]);
	});

	it("lets the strictest setting win and the last model", () => {
		const c = config(`
block_on: should-fix
effort: high
model: sonnet
caps: { turns: 50 }
rules:
  - when: { label: a }
    block_on: blocking
    effort: low
    model: opus
    caps: { turns: 20, minutes: 60 }
  - when: { label: b }
    model: haiku
`);
		const s = resolveSettings(c, { labels: ["a", "b"], changedPaths: [] });
		expect(s).toMatchObject({
			blockOn: "should-fix",
			effort: "high",
			model: "haiku",
			caps: { turns: 50, minutes: 60 },
		});
	});

	it("matches dotfiles in path rules", () => {
		const c = config(
			'rules:\n  - when: { paths: [".github/**"] }\n    effort: max\n',
		);
		expect(
			resolveSettings(c, {
				labels: [],
				changedPaths: [".github/workflows/ci.yml"],
			}).effort,
		).toBe("max");
	});
});

describe("toInstructions", () => {
	it("reads one path-like value as a file and anything else as text", () => {
		expect(toInstructions(".github/diffinitely/guide.md")).toEqual({
			file: ".github/diffinitely/guide.md",
		});
		expect(toInstructions("./docs/review.txt")).toEqual({
			file: "docs/review.txt",
		});
		expect(toInstructions("Read guide.md first.")).toEqual({
			text: "Read guide.md first.",
		});
		expect(toInstructions("Check pins.\nAnd timers.")).toEqual({
			text: "Check pins.\nAnd timers.",
		});
	});
});

describe("ignoredMatcher", () => {
	it("matches the ignore globs", () => {
		const ignored = ignoredMatcher(["lib/**", "**/*.bin"]);
		expect(ignored("lib/chibios/os.c")).toBe(true);
		expect(ignored("build/fw.bin")).toBe(true);
		expect(ignored("src/main.c")).toBe(false);
		expect(ignoredMatcher([])("anything")).toBe(false);
	});
});

describe("labelTrigger", () => {
	it("returns no when config has no matching rule or reviews are disabled", () => {
		expect(labelTrigger({}, "safety")).toBe("no");
		const disabled = config(
			"enabled: false\nrules:\n  - when: { label: safety }\n    effort: max\n",
		);
		expect(labelTrigger(disabled, "safety")).toBe("no");
		const other = config(
			"rules:\n  - when: { label: safety }\n    effort: max\n",
		);
		expect(labelTrigger(other, "esc-app")).toBe("no");
		expect(labelTrigger(other, "safety")).toBe("yes");
	});

	it("asks for changed paths only when every matching label rule also filters on paths", () => {
		const withPaths = config(
			'rules:\n  - when: { label: safety, paths: ["motor/**"] }\n    effort: max\n',
		);
		expect(labelTrigger(withPaths, "safety")).toBe("paths");
		expect(labelTrigger(withPaths, "safety", ["docs/a.md"])).toBe("no");
		expect(labelTrigger(withPaths, "safety", ["motor/foc.c"])).toBe("yes");

		const mixed = config(`
rules:
  - when: { label: safety, paths: ["motor/**"] }
    effort: max
  - when: { label: safety }
    block_on: should-fix
`);
		expect(labelTrigger(mixed, "safety")).toBe("yes");
	});
});
