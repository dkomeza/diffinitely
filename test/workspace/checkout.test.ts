import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	createWorkspace,
	sweepWorkspaces,
	type Workspace,
} from "../../src/workspace/index.ts";

const TOKEN = "ghs_not_a_real_token_0123456789";
let tmp: string;
let source: string;
let first: string;
let second: string;

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", ["-C", cwd, ...args], {
		encoding: "utf8",
		env: {
			PATH: process.env.PATH ?? "",
			HOME: cwd,
			GIT_AUTHOR_NAME: "t",
			GIT_AUTHOR_EMAIL: "t@example.com",
			GIT_COMMITTER_NAME: "t",
			GIT_COMMITTER_EMAIL: "t@example.com",
		},
	}).trim();
}

beforeAll(() => {
	tmp = mkdtempSync(join(tmpdir(), "diffinitely-ws-"));
	source = join(tmp, "source");
	execFileSync("git", ["init", "--quiet", source]);
	writeFileSync(join(source, "a.txt"), "one\n");
	git(source, "add", "a.txt");
	git(source, "commit", "--quiet", "-m", "first");
	first = git(source, "rev-parse", "HEAD");
	writeFileSync(join(source, "a.txt"), "two\n");
	git(source, "commit", "--quiet", "-am", "second");
	second = git(source, "rev-parse", "HEAD");
});

afterAll(() => {
	rmSync(tmp, { recursive: true, force: true });
});

function options(over: Record<string, unknown> = {}) {
	return {
		root: join(tmp, "work"),
		jobId: 1,
		repo: "o/a",
		sha: first,
		token: TOKEN,
		signal: new AbortController().signal,
		remoteUrl: `file://${source}`,
		...over,
	};
}

describe("createWorkspace", () => {
	it("checks out the given commit, not the tip, with no token on disk", async () => {
		const ws = await createWorkspace(options());
		try {
			expect(readFileSync(join(ws.checkout, "a.txt"), "utf8")).toBe("one\n");
			expect(git(ws.checkout, "rev-parse", "HEAD")).toBe(first);
			expect(
				readFileSync(join(ws.checkout, ".git", "config"), "utf8"),
			).not.toContain(TOKEN);
		} finally {
			await ws.dispose();
		}
		expect(existsSync(ws.checkout)).toBe(false);
	});

	it("replaces a leftover workspace of the same job", async () => {
		const old = await createWorkspace(options({ jobId: 2 }));
		writeFileSync(join(old.checkout, "stale.txt"), "x");
		const ws = await createWorkspace(options({ jobId: 2, sha: second }));
		try {
			expect(existsSync(join(ws.checkout, "stale.txt"))).toBe(false);
			expect(readFileSync(join(ws.checkout, "a.txt"), "utf8")).toBe("two\n");
		} finally {
			await ws.dispose();
		}
	});

	it("writes context files beside the checkout and refuses odd names", async () => {
		const ws = await createWorkspace(options({ jobId: 3 }));
		try {
			await ws.writeContext({ "diff.patch": "+x\n", "repo/docs/a.md": "doc" });
			expect(readFileSync(join(ws.context, "diff.patch"), "utf8")).toBe("+x\n");
			expect(
				readFileSync(join(ws.context, "repo", "docs", "a.md"), "utf8"),
			).toBe("doc");
			await expect(ws.writeContext({ "../escape": "x" })).rejects.toThrow(
				"bad context file name",
			);
			await expect(ws.writeContext({ ".hidden": "x" })).rejects.toThrow(
				"bad context file name",
			);
		} finally {
			await ws.dispose();
		}
	});

	it("fails cleanly on a commit that doesn't exist, without the token in the error", async () => {
		const bad = "0".repeat(40);
		const failure = createWorkspace(options({ jobId: 4, sha: bad }));
		await expect(failure).rejects.toThrow(`checkout of o/a@${bad} failed`);
		await failure.catch((e: Error) => expect(e.message).not.toContain(TOKEN));
		expect(existsSync(join(tmp, "work", "job-4"))).toBe(false);
	});

	it("stops when the job is aborted", async () => {
		const job = new AbortController();
		job.abort();
		await expect(
			createWorkspace(options({ jobId: 5, signal: job.signal })),
		).rejects.toThrow();
		expect(existsSync(join(tmp, "work", "job-5"))).toBe(false);
	});
});

describe("reading the commit", () => {
	let ws: Workspace;
	beforeAll(async () => {
		writeFileSync(join(source, "b.c"), "int walk(void);\nint walker;\n");
		writeFileSync(join(source, "it's café.c"), "\twalk(); // a:1\n");
		symlinkSync("/etc/hostname", join(source, "link"));
		git(source, "add", ".");
		git(source, "commit", "--quiet", "-m", "third");
		ws = await createWorkspace(
			options({ jobId: 7, sha: git(source, "rev-parse", "HEAD") }),
		);
	});
	afterAll(() => ws.dispose());

	it("reads a file, and nothing for a path that isn't one", async () => {
		expect(await ws.read("b.c")).toBe("int walk(void);\nint walker;\n");
		expect(await ws.read("missing.c")).toBeUndefined();
		expect(await ws.read("../source/b.c")).toBeUndefined();
	});

	it("doesn't follow a symlink out of the checkout", async () => {
		expect(await ws.read("link")).toBe("/etc/hostname");
	});

	it("finds whole words only, in files with any name", async () => {
		expect(await ws.search(["walk"])).toEqual([
			{ path: "b.c", line: 1, text: "int walk(void);" },
			{ path: "it's café.c", line: 1, text: "\twalk(); // a:1" },
		]);
	});

	it("finds nothing for an unknown name or no names", async () => {
		expect(await ws.search(["run"])).toEqual([]);
		expect(await ws.search([])).toEqual([]);
	});

	it("takes a name that looks like an option as text", async () => {
		expect(await ws.search(["--open-files-in-pager=x"])).toEqual([]);
	});
});

describe("sweepWorkspaces", () => {
	it("empties the root", async () => {
		const ws = await createWorkspace(options({ jobId: 6 }));
		await sweepWorkspaces(join(tmp, "work"));
		expect(existsSync(ws.checkout)).toBe(false);
		expect(existsSync(join(tmp, "work"))).toBe(true);
	});
});
