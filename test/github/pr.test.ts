import { Octokit } from "@octokit/rest";
import { describe, expect, it } from "vitest";
import { PrClient } from "../../src/github/index.ts";
import { fakeFetch, type Reply } from "./fakes.ts";

const repo = { fullName: "o/a", defaultBranch: "main", installationId: 1 };
const SECRET = "very-secret-value";
const TOKEN = `ghs_${"a".repeat(36)}`;

function client(routes: Record<string, Reply | Reply[]>) {
	const f = fakeFetch(routes);
	const octokit = new Octokit({ request: { fetch: f.fetch } });
	return { pr: new PrClient(octokit, repo, 5, [SECRET]), calls: f.calls };
}

const pullJson = {
	number: 5,
	title: "Add a thing",
	body: null,
	state: "open",
	draft: false,
	user: { login: "cycleiq-spoke[bot]", type: "Bot" },
	head: { sha: "h1", ref: "feature" },
	base: { sha: "b1", ref: "main" },
	labels: [{ name: "safety" }],
};

function thread(
	id: string,
	comments: { id: number; body: string }[],
	next: string | null = null,
) {
	return {
		id,
		isResolved: false,
		isOutdated: false,
		path: "src/a.ts",
		line: 3,
		resolvedBy: null,
		comments: {
			pageInfo: { hasNextPage: next !== null, endCursor: next },
			nodes: comments.map((c) => ({
				databaseId: c.id,
				author: { login: "diffinitely" },
				body: c.body,
			})),
		},
	};
}

function threadsPage(nodes: unknown[], next: string | null) {
	return {
		status: 200,
		json: {
			data: {
				repository: {
					pullRequest: {
						reviewThreads: {
							pageInfo: { hasNextPage: next !== null, endCursor: next },
							nodes,
						},
					},
				},
			},
		},
	};
}

describe("PrClient reads", () => {
	it("reads the PR", async () => {
		const { pr } = client({
			"GET /repos/o/a/pulls/5": { status: 200, json: pullJson },
		});
		expect(await pr.pull()).toEqual({
			number: 5,
			title: "Add a thing",
			body: "",
			state: "open",
			draft: false,
			author: { login: "cycleiq-spoke[bot]", isBot: true },
			headSha: "h1",
			baseSha: "b1",
			baseRef: "main",
			labels: ["safety"],
		});
	});

	it("reads the whole diff, or the diff since a reviewed commit", async () => {
		const { pr, calls } = client({
			"GET /repos/o/a/pulls/5": { status: 200, text: "diff --git a/x b/x\n" },
			"GET /repos/o/a/compare/old...new": {
				status: 200,
				text: "diff --git a/y b/y\n",
			},
		});
		expect(await pr.diff()).toBe("diff --git a/x b/x\n");
		expect(await pr.diff({ since: "old", head: "new" })).toBe(
			"diff --git a/y b/y\n",
		);
		expect(calls.map((c) => c.accept)).toEqual([
			"application/vnd.github.v3.diff",
			"application/vnd.github.v3.diff",
		]);
	});

	it("pages through the changed files", async () => {
		const next =
			'<https://api.github.com/repos/o/a/pulls/5/files?per_page=100&page=2>; rel="next"';
		const { pr, calls } = client({
			"GET /repos/o/a/pulls/5/files": [
				{ status: 200, json: [{ filename: "a" }], headers: { link: next } },
				{ status: 200, json: [{ filename: "b" }] },
			],
		});
		expect(await pr.files()).toEqual(["a", "b"]);
		expect(calls[1]?.search).toContain("page=2");
	});

	it("maps reviews", async () => {
		const { pr } = client({
			"GET /repos/o/a/pulls/5/reviews": {
				status: 200,
				json: [
					{
						id: 9,
						user: { login: "diffinitely[bot]" },
						state: "APPROVED",
						commit_id: "h1",
						body: "ok",
					},
					{ id: 10, user: null, state: "PENDING", commit_id: null, body: null },
				],
			},
		});
		expect(await pr.reviews()).toEqual([
			{
				id: 9,
				author: "diffinitely[bot]",
				state: "APPROVED",
				commitId: "h1",
				body: "ok",
			},
			{ id: 10, author: null, state: "PENDING", commitId: null, body: "" },
		]);
	});

	it("pages through review threads", async () => {
		const { pr, calls } = client({
			"POST /graphql": [
				threadsPage([thread("T1", [{ id: 1, body: "first" }])], "c1"),
				threadsPage([thread("T2", [{ id: 2, body: "second" }])], null),
			],
		});
		const threads = await pr.threads();
		expect(threads.map((t) => t.id)).toEqual(["T1", "T2"]);
		expect(threads[0]?.comments).toEqual([
			{ databaseId: 1, author: { login: "diffinitely" }, body: "first" },
		]);
		const vars = calls.map(
			(c) =>
				(c.body as { variables: { after: string | null } }).variables.after,
		);
		expect(vars).toEqual([null, "c1"]);
	});

	it("pages through the comments of a long thread", async () => {
		const long = thread("T1", [{ id: 1, body: "first" }], "k1");
		const more = (id: number, next: string | null) => ({
			status: 200,
			json: {
				data: {
					node: {
						comments: {
							pageInfo: { hasNextPage: next !== null, endCursor: next },
							nodes: [{ databaseId: id, author: null, body: `c${id}` }],
						},
					},
				},
			},
		});
		const { pr, calls } = client({
			"POST /graphql": [
				threadsPage([long], null),
				more(2, "k2"),
				more(3, null),
			],
		});
		const [t] = await pr.threads();
		expect(t?.comments.map((c) => c.databaseId)).toEqual([1, 2, 3]);
		const vars = calls.map(
			(c) => (c.body as { variables: Record<string, unknown> }).variables,
		);
		expect(vars.slice(1)).toEqual([
			{ id: "T1", after: "k1" },
			{ id: "T1", after: "k2" },
		]);
	});

	it("rejects a thread response of the wrong shape", async () => {
		const { pr } = client({
			"POST /graphql": { status: 200, json: { data: { repository: null } } },
		});
		await expect(pr.threads()).rejects.toThrow();
	});
});

describe("PrClient writes", () => {
	it("redacts the review body and every inline comment", async () => {
		const { pr, calls } = client({
			"POST /repos/o/a/pulls/5/reviews": { status: 200, json: { id: 77 } },
		});
		const id = await pr.createReview({
			commitId: "h1",
			event: "REQUEST_CHANGES",
			body: `found ${SECRET}`,
			comments: [
				{ path: "a.ts", line: 3, body: `token ${TOKEN}` },
				{ path: "b.ts", line: 9, startLine: 7, body: "fine" },
			],
		});
		expect(id).toBe(77);
		expect(calls[0]?.body).toEqual({
			commit_id: "h1",
			event: "REQUEST_CHANGES",
			body: "found [redacted]",
			comments: [
				{ path: "a.ts", line: 3, side: "RIGHT", body: "token [redacted]" },
				{
					path: "b.ts",
					line: 9,
					side: "RIGHT",
					start_line: 7,
					start_side: "RIGHT",
					body: "fine",
				},
			],
		});
	});

	it("redacts replies, comments and dismissal messages", async () => {
		const { pr, calls } = client({
			"POST /repos/o/a/pulls/5/comments/3/replies": { status: 201, json: {} },
			"POST /repos/o/a/issues/5/comments": { status: 201, json: {} },
			"PUT /repos/o/a/pulls/5/reviews/9/dismissals": { status: 200, json: {} },
		});
		await pr.replyInThread(3, SECRET);
		await pr.comment(SECRET);
		await pr.dismissReview(9, SECRET);
		expect(calls.map((c) => c.body)).toEqual([
			{ body: "[redacted]" },
			{ body: "[redacted]" },
			{ message: "[redacted]" },
		]);
	});

	it("resolves and unresolves threads", async () => {
		const { pr, calls } = client({
			"POST /graphql": { status: 200, json: { data: {} } },
		});
		await pr.setThreadResolved("T1", true);
		await pr.setThreadResolved("T1", false);
		const queries = calls.map(
			(c) => c.body as { query: string; variables: unknown },
		);
		expect(queries[0]?.query).toContain("resolveReviewThread(");
		expect(queries[1]?.query).toContain("unresolveReviewThread(");
		expect(queries[0]?.variables).toEqual({ id: "T1" });
	});

	it("starts and finishes the check run, redacting and capping the summary", async () => {
		const { pr, calls } = client({
			"POST /repos/o/a/check-runs": { status: 201, json: { id: 4 } },
			"PATCH /repos/o/a/check-runs/4": { status: 200, json: {} },
		});
		expect(await pr.startCheck("h1")).toBe(4);
		await pr.finishCheck(4, {
			conclusion: "failure",
			title: `Changes requested ${SECRET}`,
			summary: "x".repeat(70_000),
		});
		expect(calls[0]?.body).toEqual({
			name: "diffinitely",
			head_sha: "h1",
			status: "in_progress",
		});
		const update = calls[1]?.body as {
			conclusion: string;
			output: { title: string; summary: string };
		};
		expect(update.conclusion).toBe("failure");
		expect(update.output.title).toBe("Changes requested [redacted]");
		expect(update.output.summary).toHaveLength(65_535);
	});

	it("lets API errors through", async () => {
		const { pr } = client({
			"POST /repos/o/a/pulls/5/reviews": {
				status: 422,
				json: { message: "Line could not be resolved" },
			},
		});
		await expect(
			pr.createReview({
				commitId: "h1",
				event: "APPROVE",
				body: "",
				comments: [],
			}),
		).rejects.toMatchObject({ status: 422 });
	});
});
