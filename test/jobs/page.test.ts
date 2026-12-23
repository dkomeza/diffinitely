import { describe, expect, it } from "vitest";
import type { SessionRequest, SessionResult } from "../../src/claude/index.ts";
import { buildPage, type PageDeps } from "../../src/jobs/index.ts";
import { explanation, place } from "../page/fixtures.ts";
import { FakePr } from "./fakes.ts";

const DIFF = `diff --git a/app.c b/app.c
--- a/app.c
+++ b/app.c
@@ -1 +1,2 @@
 int x;
+walk();
diff --git a/gen/out.c b/gen/out.c
--- a/gen/out.c
+++ b/gen/out.c
@@ -1 +1 @@
-secret_old
+secret_new
`;

function setup(over: Partial<PageDeps> = {}) {
	const pr = new FakePr();
	pr.diffs.full = DIFF;
	pr.fileList = ["app.c", "gen/out.c"];
	const state = {
		runs: [] as SessionRequest<unknown>[],
		context: {} as Record<string, string>,
		disposed: 0,
		result: {
			kind: "ok",
			output: {
				summary: "Adds walking.",
				explanations: [
					explanation({ usedAt: [place({ before: 0, after: 0 })] }),
				],
			},
			turns: 3,
			costUsd: 0.5,
		} as SessionResult<unknown>,
	};
	const deps: PageDeps = {
		pr,
		config: async () => ({
			kind: "ok",
			path: ".diffinitely.yml",
			config: { ignore: ["gen/**"], model: "sonnet" },
		}),
		workspace: async () => ({
			checkout: "/ws/checkout",
			context: "/ws/context",
			writeContext: async (files) => {
				Object.assign(state.context, files);
			},
			read: async (path) =>
				path === "app.c" ? "int x;\nwalk();\n" : undefined,
			search: async () => [
				{ path: "app.c", line: 2, text: "walk();" },
				{ path: "table.c", line: 9, text: "{ walk }," },
				{ path: "table.c", line: 10, text: "{ walker }," },
			],
			dispose: async () => {
				state.disposed++;
			},
		}),
		run: async <T>(req: SessionRequest<T>) => {
			state.runs.push(req as SessionRequest<unknown>);
			return state.result as SessionResult<T>;
		},
		prompt: "{{REPO}} {{CONTEXT_DIR}}",
		assets: { css: "", js: "" },
		signal: new AbortController().signal,
		...over,
	};
	return { state, deps, pr };
}

describe("buildPage", () => {
	it("makes a page with code from the commit and the uses Claude missed", async () => {
		const { state, deps } = setup();
		const result = await buildPage("o/a", deps);
		if (result.kind !== "ok") throw new Error(result.reason);
		expect(result.html).toContain("Adds walking.");
		expect(result.html).toContain("app.c:2");
		expect(result.html).toContain("Other lines with this name (1)");
		expect(result.html).toContain("table.c:9");
		expect(result.costUsd).toBe(0.5);
		expect(state.disposed).toBe(1);
	});

	it("uses the repo's settings and hides ignored files from Claude too", async () => {
		const { state, deps } = setup();
		const result = await buildPage("o/a", deps);
		expect(state.runs[0]?.model).toBe("sonnet");
		expect(state.context["diff.patch"]).not.toContain("secret_new");
		expect(result.kind === "ok" && result.html).not.toContain("secret_new");
		expect(result.kind === "ok" && result.html).toContain("gen/out.c");
	});

	it("posts nothing to GitHub", async () => {
		const { deps, pr } = setup();
		await buildPage("o/a", deps);
		expect(pr.calls.map((c) => c.method)).toEqual(["diff"]);
	});

	it.each<[SessionResult<unknown>, string]>([
		[
			{ kind: "capped", reason: "the 80-turn cap", turns: 80 },
			"Claude hit the 80-turn cap",
		],
		[{ kind: "failed", reason: "no output" }, "no output"],
	])(
		"gives a reason instead of a page when Claude doesn't finish",
		async (outcome, reason) => {
			const { state, deps } = setup();
			state.result = outcome;
			expect(await buildPage("o/a", deps)).toEqual({ kind: "failed", reason });
			expect(state.disposed).toBe(1);
		},
	);

	it("stops at an invalid config before Claude runs", async () => {
		const { state, deps } = setup({
			config: async () => ({
				kind: "invalid",
				path: ".diffinitely.yml",
				errors: ["bad key"],
			}),
		});
		expect(await buildPage("o/a", deps)).toEqual({
			kind: "failed",
			reason: ".diffinitely.yml is invalid: bad key",
		});
		expect(state.runs).toEqual([]);
	});
});
