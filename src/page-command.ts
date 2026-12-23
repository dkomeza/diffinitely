/**
 * `pnpm page <PR link>`: writes the reading page of a PR to a local HTML
 * file. It only reads from GitHub, as the user who runs it.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Octokit } from "@octokit/rest";
import { createRunner } from "./claude/index.ts";
import { fetchRepoConfig, PrClient } from "./github/index.ts";
import { buildPage } from "./jobs/index.ts";
import { createLogger } from "./log.ts";
import { createWorkspace } from "./workspace/index.ts";

const PR_LINK =
	/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;

function fail(message: string): never {
	process.stderr.write(`${message}\n`);
	process.exit(1);
}

async function githubToken(): Promise<string> {
	const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
	if (token !== undefined && token !== "") return token;
	try {
		const { stdout } = await promisify(execFile)("gh", ["auth", "token"]);
		return stdout.trim();
	} catch {
		return fail("No GitHub login: run `gh auth login` or set GH_TOKEN.");
	}
}

const read = (path: string) =>
	readFile(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const [, owner, name, number] = PR_LINK.exec(process.argv[2] ?? "") ?? [];
if (owner === undefined || name === undefined || number === undefined)
	fail("Usage: pnpm page https://github.com/<owner>/<repo>/pull/<number>");

const repo = `${owner}/${name}`;
const token = await githubToken();
const quiet = () => {};
const octokit = new Octokit({
	auth: token,
	// It would print a missing `.diffinitely.yml` as an error.
	log: { debug: quiet, info: quiet, warn: quiet, error: quiet },
});
const stop = new AbortController();
process.once("SIGINT", () => stop.abort(new Error("stopped")));
const workRoot = await mkdtemp(join(tmpdir(), "diffinitely-page-"));

process.stderr.write(`Reading ${repo} #${number}. This takes a few minutes.\n`);
try {
	const { data } = await octokit.rest.repos.get({ owner, repo: name });
	const result = await buildPage(repo, {
		pr: new PrClient(octokit, { fullName: repo }, Number(number), [token]),
		config: () =>
			fetchRepoConfig(octokit, {
				fullName: repo,
				defaultBranch: data.default_branch,
			}),
		workspace: (sha) =>
			createWorkspace({
				root: workRoot,
				jobId: 1,
				repo,
				sha,
				token,
				signal: stop.signal,
			}),
		run: createRunner({
			oauthToken: process.env.CLAUDE_CODE_OAUTH_TOKEN || undefined,
			log: createLogger("warn"),
		}),
		prompt: await read("../prompts/explain.md"),
		assets: {
			css: await read("./page/assets/page.css"),
			js: await read("./page/assets/popup.js"),
		},
		signal: stop.signal,
	});
	if (result.kind === "failed") {
		process.stderr.write(`No page: ${result.reason}\n`);
		process.exitCode = 1;
	} else {
		const dir = resolve(process.env.DATA_DIR ?? "data", "pages");
		await mkdir(dir, { recursive: true });
		const path = join(dir, `${owner}-${name}-${number}.html`);
		await writeFile(path, result.html);
		process.stderr.write(`Claude cost: $${result.costUsd.toFixed(2)}\n`);
		process.stdout.write(`${path}\n`);
	}
} finally {
	await rm(workRoot, { recursive: true, force: true });
}
