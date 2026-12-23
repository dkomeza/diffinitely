import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export type Workspace = {
	/** The PR head, checked out detached; what Claude's tools see. */
	checkout: string;
	/** Context files for the session, outside the checkout. */
	context: string;
	writeContext(files: Record<string, string>): Promise<void>;
	/** A file's text in the commit, or undefined if there is none. */
	read(path: string): Promise<string | undefined>;
	/** Every line in the commit that contains one of the names as a whole word. */
	search(names: readonly string[]): Promise<FoundLine[]>;
	dispose(): Promise<void>;
};

export type FoundLine = { path: string; line: number; text: string };

type Options = {
	/** Where workspaces live, such as `<DATA_DIR>/work`. */
	root: string;
	jobId: number;
	/** `owner/name`. */
	repo: string;
	sha: string;
	/** A GitHub token; it is passed to git in the environment only. */
	token: string;
	signal: AbortSignal;
	/** Tests point this at a local repository. */
	remoteUrl?: string;
};

const CONTEXT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * A shallow checkout of one commit plus a context directory, in a directory
 * of its own per job. A leftover from a crashed run of the same job is
 * removed first. The token goes to git through `GIT_CONFIG_*` variables,
 * so it is in neither `.git/config` nor the process arguments.
 */
export async function createWorkspace(opts: Options): Promise<Workspace> {
	const dir = join(opts.root, `job-${opts.jobId}`);
	const checkout = join(dir, "checkout");
	const context = join(dir, "context");
	await rm(dir, { recursive: true, force: true });
	await mkdir(checkout, { recursive: true });
	await mkdir(context);
	const url = opts.remoteUrl ?? `https://github.com/${opts.repo}.git`;
	const basic = Buffer.from(`x-access-token:${opts.token}`).toString("base64");
	const env = {
		PATH: process.env.PATH ?? "",
		HOME: dir,
		GIT_TERMINAL_PROMPT: "0",
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_COUNT: "1",
		GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
		GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
	};
	const git = (...args: string[]) =>
		run("git", ["-C", checkout, ...args], {
			env,
			signal: opts.signal,
			maxBuffer: 64 * 1024 * 1024,
		});
	try {
		await git("init", "--quiet");
		await git("fetch", "--quiet", "--depth=1", "--no-tags", url, opts.sha);
		await git(
			"-c",
			"advice.detachedHead=false",
			"checkout",
			"--quiet",
			"FETCH_HEAD",
		);
	} catch (e) {
		await rm(dir, { recursive: true, force: true });
		throw new Error(
			`checkout of ${opts.repo}@${opts.sha} failed: ${gitError(e, opts.token)}`,
		);
	}
	return {
		checkout,
		context,
		async writeContext(files) {
			for (const [name, text] of Object.entries(files)) {
				const parts = name.split("/");
				if (!parts.every((p) => CONTEXT_NAME.test(p)))
					throw new Error(`bad context file name: ${name}`);
				const path = join(context, ...parts);
				await mkdir(dirname(path), { recursive: true });
				await writeFile(path, text);
			}
		},
		// From the commit, not the files on disk: a symlink in the PR could
		// point outside the checkout.
		async read(path) {
			try {
				return (await git("cat-file", "blob", `HEAD:${path}`)).stdout;
			} catch (e) {
				opts.signal.throwIfAborted();
				if (exitCode(e) === 128) return undefined;
				throw e;
			}
		},
		async search(names) {
			if (names.length === 0) return [];
			const patterns = names.flatMap((name) => ["-e", name]);
			try {
				const { stdout } = await git(
					...["grep", "-I", "-n", "-z", "--word-regexp", "--fixed-strings"],
					...patterns,
					"HEAD",
				);
				return stdout.split("\n").flatMap(parseFoundLine);
			} catch (e) {
				// git grep exits with 1 when nothing matches.
				if (exitCode(e) === 1) return [];
				throw e;
			}
		},
		async dispose() {
			await rm(dir, { recursive: true, force: true });
		},
	};
}

/** Removes every workspace, for start-up after a crash. */
export async function sweepWorkspaces(root: string): Promise<void> {
	await rm(root, { recursive: true, force: true });
	await mkdir(root, { recursive: true });
}

/** `HEAD:<path>\0<line>\0<text>`, as `git grep -n -z` prints it. */
function parseFoundLine(raw: string): FoundLine[] {
	const [file, line, ...text] = raw.split("\0");
	if (file === undefined || line === undefined || text.length === 0) return [];
	return [
		{
			path: file.slice("HEAD:".length),
			line: Number(line),
			text: text.join("\0"),
		},
	];
}

function exitCode(e: unknown): unknown {
	return typeof e === "object" && e !== null && "code" in e
		? e.code
		: undefined;
}

function gitError(e: unknown, token: string): string {
	const text =
		typeof e === "object" &&
		e !== null &&
		"stderr" in e &&
		typeof e.stderr === "string" &&
		e.stderr !== ""
			? e.stderr
			: e instanceof Error
				? e.message
				: String(e);
	return text.replaceAll(token, "[redacted]").trim().slice(0, 500);
}
