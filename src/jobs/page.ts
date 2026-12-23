import type { Runner } from "../claude/index.ts";
import { filterDiff } from "../engine/index.ts";
import {
	checkOutput,
	type PageInput,
	pageOutputSchema,
	parseDiff,
	placePaths,
	renderPage,
} from "../page/index.ts";
import { ignoredMatcher, resolveSettings } from "../repo-config/index.ts";
import type { FoundLine, Workspace } from "../workspace/index.ts";
import type { JobDeps, PrApi } from "./deps.ts";
import { fill } from "./prompts.ts";

export type PageDeps = {
	pr: Pick<PrApi, "pull" | "files" | "diff" | "threads">;
	config(): ReturnType<JobDeps["github"]["config"]>;
	workspace(sha: string): Promise<Workspace>;
	run: Runner;
	/** The text of `prompts/explain.md`. */
	prompt: string;
	assets: PageInput["assets"];
	signal: AbortSignal;
};

export type PageResult =
	| { kind: "ok"; html: string; costUsd: number }
	| { kind: "failed"; reason: string };

/**
 * The reading page of a PR, at its current head. Claude explains the names
 * in the diff; the code in its explanations is read from the commit, so what
 * Claude got wrong is left out instead of shown.
 */
export async function buildPage(
	repo: string,
	deps: PageDeps,
): Promise<PageResult> {
	const lookup = await deps.config();
	if (lookup.kind === "invalid")
		return {
			kind: "failed",
			reason: `${lookup.path} is invalid: ${lookup.errors.join("; ")}`,
		};
	const [info, paths, fullDiff, threads] = await Promise.all([
		deps.pr.pull(),
		deps.pr.files(),
		deps.pr.diff(),
		deps.pr.threads(),
	]);
	const settings = resolveSettings(lookup.kind === "ok" ? lookup.config : {}, {
		labels: info.labels,
		changedPaths: paths,
	});
	const ignored = ignoredMatcher(settings.ignore);
	const diff = filterDiff(fullDiff, (path) => !ignored(path));

	const ws = await deps.workspace(info.headSha);
	try {
		await ws.writeContext({
			"pr.json": JSON.stringify(info, null, 2),
			"diff.patch": diff,
			"threads.json": JSON.stringify(threads, null, 2),
		});
		const result = await deps.run({
			prompt: fill(deps.prompt, { REPO: repo, CONTEXT_DIR: ws.context }),
			cwd: ws.checkout,
			contextDir: ws.context,
			model: settings.model,
			effort: settings.effort,
			caps: settings.caps,
			schema: pageOutputSchema,
			signal: deps.signal,
		});
		if (result.kind !== "ok")
			return {
				kind: "failed",
				reason:
					result.kind === "capped"
						? `Claude hit ${result.reason}`
						: result.reason,
			};
		const { output } = result;
		const names = output.explanations.map((e) => e.name);
		const [found, files] = await Promise.all([
			ws.search([...new Set(names)]),
			readAll(ws, placePaths(output)),
		]);
		const checked = checkOutput(output, {
			fileLines: (path) => files.get(path),
			mentions: (name) => mentionsOf(name, found),
			quotable: [
				info.title,
				info.body,
				diff,
				...threads.flatMap((t) => t.comments.map((c) => c.body)),
			],
		});
		return {
			kind: "ok",
			costUsd: result.costUsd,
			html: renderPage({
				pr: {
					repo,
					number: info.number,
					title: info.title,
					headSha: info.headSha,
				},
				summary: output.summary,
				files: parseDiff(diff),
				ignoredPaths: paths.filter(ignored),
				checked,
				assets: deps.assets,
			}),
		};
	} finally {
		await ws.dispose();
	}
}

async function readAll(
	ws: Workspace,
	paths: readonly string[],
): Promise<Map<string, string[]>> {
	const files = new Map<string, string[]>();
	for (const path of paths) {
		const text = await ws.read(path);
		if (text !== undefined) files.set(path, text.split("\n"));
	}
	return files;
}

/** The search is for all names at once; this picks one name's lines. */
function mentionsOf(name: string, found: readonly FoundLine[]): FoundLine[] {
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const word = new RegExp(`(?<!\\w)${escaped}(?!\\w)`);
	return found.filter((l) => word.test(l.text));
}
