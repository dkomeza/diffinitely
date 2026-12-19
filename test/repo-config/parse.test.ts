import { describe, expect, it } from "vitest";
import { parseRepoConfig } from "../../src/repo-config/index.ts";

function errors(text: string): string[] {
	const r = parseRepoConfig(text);
	if (r.ok) throw new Error("expected errors");
	return r.errors;
}

const BLDC = `
instructions: .github/diffinitely/guide.md   # file path or inline text
context: [scripts/update-upstream.sh]
ignore: ["lib/**", "**/*.bin"]
trusted_bots: [cycleiq-spoke]
rules:
  - when: { label: safety }
    instructions: .github/diffinitely/safety.md
    block_on: should-fix
    effort: max
    caps: { turns: 150, minutes: 50 }
  - when: { paths: ["hwconf/**"] }
    instructions: "Check pins and alternate functions against the board file."
`;

describe("parseRepoConfig", () => {
	it("parses the bldc example from the design doc", () => {
		const r = parseRepoConfig(BLDC);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.config.trusted_bots).toEqual(["cycleiq-spoke"]);
		expect(r.config.rules?.[0]).toMatchObject({
			when: { label: "safety" },
			block_on: "should-fix",
			effort: "max",
		});
	});

	it("treats an empty file or one with only comments as all defaults", () => {
		expect(parseRepoConfig("")).toEqual({ ok: true, config: {} });
		expect(parseRepoConfig("# nothing yet\n")).toEqual({
			ok: true,
			config: {},
		});
	});

	it("names an unknown key with its line", () => {
		expect(errors("enabled: true\nblock-on: should-fix\n")).toEqual([
			"line 2: block-on: unknown setting",
		]);
		expect(errors("rules:\n  - when: { label: a }\n    efort: max\n")).toEqual([
			"line 3: rules.0.efort: unknown setting",
		]);
	});

	it("names a bad value with its line", () => {
		expect(errors("enabled: true\neffort: huge\n")[0]).toMatch(
			/^line 2: effort: /,
		);
		expect(errors("model: gpt-5\n")[0]).toBe(
			"line 1: model: must be opus, sonnet, haiku or a claude-... model id",
		);
		expect(errors("caps: { turns: 0 }\n")[0]).toMatch(/^line 1: caps\.turns: /);
		expect(errors("block_on: nit\n")[0]).toMatch(/^line 1: block_on: /);
		expect(errors("trusted_bots: cycleiq-spoke\n")[0]).toMatch(
			/^line 1: trusted_bots: /,
		);
	});

	it("requires a condition on each rule", () => {
		expect(errors("rules:\n  - when: {}\n    effort: max\n")).toEqual([
			"line 2: rules.0.when: needs a label or paths",
		]);
		expect(errors("rules:\n  - effort: max\n")[0]).toMatch(/rules\.0\.when/);
	});

	it("reports YAML syntax errors and duplicate keys with a line", () => {
		expect(errors("enabled: true\nrules: [\n")[0]).toMatch(/^line \d+: /);
		expect(errors("effort: high\neffort: max\n")[0]).toMatch(
			/^line 2: .*unique/i,
		);
	});

	it("returns an error for an unknown or runaway alias", () => {
		expect(errors("instructions: *missing\n")[0]).toMatch(/^invalid YAML: /);
		// Each level repeats the previous one ten times: 10^10 nodes if expanded.
		const names = "abcdefghij".split("");
		const bomb = names.map((n, i) => {
			const item = i === 0 ? "x" : `*${names[i - 1]}`;
			return `${n}: &${n} [${Array(10).fill(item).join(", ")}]`;
		});
		expect(errors(`${bomb.join("\n")}\n`)[0]).toMatch(/^invalid YAML: /);
	});

	it("rejects a file that isn't a mapping", () => {
		expect(errors("- a\n- b\n")).toEqual([
			"the file must be a mapping of settings",
		]);
		expect(errors("just text\n")).toEqual([
			"the file must be a mapping of settings",
		]);
	});

	it("lists every problem at once", () => {
		expect(errors("effort: huge\nmodel: x\nfoo: 1\n")).toHaveLength(3);
	});
});
