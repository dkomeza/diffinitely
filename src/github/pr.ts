import { z } from "zod";
import {
	type InlineComment,
	type PriorReview,
	type RawThread,
	type ReviewEvent,
	redact,
} from "../engine/index.ts";
import type { Repo } from "../events/index.ts";
import type { Octokit } from "./app.ts";

export const CHECK_NAME = "diffinitely";
/** GitHub's limit on a check run summary. */
const MAX_SUMMARY_CHARS = 65_535;

export type PullInfo = {
	number: number;
	title: string;
	body: string;
	state: "open" | "closed";
	draft: boolean;
	author: { login: string; isBot: boolean };
	headSha: string;
	baseSha: string;
	baseRef: string;
	labels: string[];
};

export type ReviewRecord = PriorReview & { id: number; author: string | null };

export type CheckConclusion = "success" | "failure" | "neutral" | "cancelled";

const pageInfo = z.object({
	hasNextPage: z.boolean(),
	endCursor: z.string().nullable(),
});

const commentsPage = z.object({
	pageInfo,
	nodes: z.array(
		z.object({
			databaseId: z.number(),
			author: z.object({ login: z.string() }).nullable(),
			body: z.string(),
		}),
	),
});

const moreCommentsResponse = z.object({
	node: z.object({ comments: commentsPage }),
});

const threadsResponse = z.object({
	repository: z.object({
		pullRequest: z.object({
			reviewThreads: z.object({
				pageInfo,
				nodes: z.array(
					z.object({
						id: z.string(),
						isResolved: z.boolean(),
						isOutdated: z.boolean(),
						path: z.string(),
						line: z.number().nullable(),
						resolvedBy: z.object({ login: z.string() }).nullable(),
						comments: commentsPage,
					}),
				),
			}),
		}),
	}),
});

type ThreadsPage = z.infer<
	typeof threadsResponse
>["repository"]["pullRequest"]["reviewThreads"];

const COMMENTS =
	"pageInfo { hasNextPage endCursor } nodes { databaseId author { login } body }";

const MORE_COMMENTS_QUERY = `query($id: ID!, $after: String) {
  node(id: $id) {
    ... on PullRequestReviewThread { comments(first: 100, after: $after) { ${COMMENTS} } }
  }
}`;

const THREADS_QUERY = `query($owner: String!, $name: String!, $pr: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line
          resolvedBy { login }
          comments(first: 100) { ${COMMENTS} }
        }
      }
    }
  }
}`;

/**
 * The calls a job makes on one PR. Every write passes its text through
 * `redact` here, so nothing reaches GitHub unredacted whatever the caller
 * forgot.
 */
export class PrClient {
	readonly #octokit: Octokit;
	readonly #owner: string;
	readonly #name: string;
	readonly #pr: number;
	readonly #secrets: readonly string[];

	constructor(
		octokit: Octokit,
		repo: Pick<Repo, "fullName">,
		pr: number,
		secrets: readonly string[],
	) {
		const [owner = "", name = ""] = repo.fullName.split("/");
		this.#octokit = octokit;
		this.#owner = owner;
		this.#name = name;
		this.#pr = pr;
		this.#secrets = secrets;
	}

	get #repo() {
		return { owner: this.#owner, repo: this.#name };
	}

	#clean(text: string): string {
		return redact(text, this.#secrets);
	}

	async pull(): Promise<PullInfo> {
		const { data } = await this.#octokit.rest.pulls.get({
			...this.#repo,
			pull_number: this.#pr,
		});
		return {
			number: data.number,
			title: data.title,
			body: data.body ?? "",
			state: data.state === "open" ? "open" : "closed",
			draft: data.draft ?? false,
			author: {
				login: data.user.login,
				isBot: data.user.type === "Bot",
			},
			headSha: data.head.sha,
			baseSha: data.base.sha,
			baseRef: data.base.ref,
			labels: data.labels.map((l) => l.name),
		};
	}

	/** The PR's whole diff, or from `since` to `head` for a follow-up. */
	async diff(range?: { since: string; head: string }): Promise<string> {
		const { data } =
			range === undefined
				? await this.#octokit.rest.pulls.get({
						...this.#repo,
						pull_number: this.#pr,
						mediaType: { format: "diff" },
					})
				: await this.#octokit.rest.repos.compareCommitsWithBasehead({
						...this.#repo,
						basehead: `${range.since}...${range.head}`,
						mediaType: { format: "diff" },
					});
		// The diff media type returns text, which the typings don't know.
		return data as unknown as string;
	}

	/** Paths the PR changes, for rules that match on paths. */
	async files(): Promise<string[]> {
		const files = await this.#octokit.paginate(
			this.#octokit.rest.pulls.listFiles,
			{ ...this.#repo, pull_number: this.#pr, per_page: 100 },
		);
		return files.map((f) => f.filename);
	}

	async reviews(): Promise<ReviewRecord[]> {
		const reviews = await this.#octokit.paginate(
			this.#octokit.rest.pulls.listReviews,
			{ ...this.#repo, pull_number: this.#pr, per_page: 100 },
		);
		return reviews.map((r) => ({
			id: r.id,
			author: r.user?.login ?? null,
			state: r.state as PriorReview["state"],
			commitId: r.commit_id ?? null,
			body: r.body ?? "",
		}));
	}

	/** Review threads come only from GraphQL, which also resolves them. */
	async threads(): Promise<RawThread[]> {
		const out: RawThread[] = [];
		let after: string | null = null;
		do {
			const raw: unknown = await this.#octokit.graphql(THREADS_QUERY, {
				owner: this.#owner,
				name: this.#name,
				pr: this.#pr,
				after,
			});
			const page: ThreadsPage =
				threadsResponse.parse(raw).repository.pullRequest.reviewThreads;
			for (const t of page.nodes) {
				const comments = [...t.comments.nodes];
				let more = t.comments.pageInfo;
				while (more.hasNextPage) {
					const next: unknown = await this.#octokit.graphql(
						MORE_COMMENTS_QUERY,
						{ id: t.id, after: more.endCursor },
					);
					const c = moreCommentsResponse.parse(next).node.comments;
					comments.push(...c.nodes);
					more = c.pageInfo;
				}
				out.push({ ...t, comments });
			}
			after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
		} while (after !== null);
		return out;
	}

	async createReview(review: {
		commitId: string;
		event: ReviewEvent | "COMMENT";
		body: string;
		comments: InlineComment[];
	}): Promise<number> {
		const { data } = await this.#octokit.rest.pulls.createReview({
			...this.#repo,
			pull_number: this.#pr,
			commit_id: review.commitId,
			event: review.event,
			body: this.#clean(review.body),
			comments: review.comments.map((c) => ({
				path: c.path,
				line: c.line,
				side: "RIGHT" as const,
				...(c.startLine === undefined
					? {}
					: { start_line: c.startLine, start_side: "RIGHT" as const }),
				body: this.#clean(c.body),
			})),
		});
		return data.id;
	}

	async dismissReview(reviewId: number, message: string): Promise<void> {
		await this.#octokit.rest.pulls.dismissReview({
			...this.#repo,
			pull_number: this.#pr,
			review_id: reviewId,
			message: this.#clean(message),
		});
	}

	async replyInThread(commentId: number, body: string): Promise<void> {
		await this.#octokit.rest.pulls.createReplyForReviewComment({
			...this.#repo,
			pull_number: this.#pr,
			comment_id: commentId,
			body: this.#clean(body),
		});
	}

	async setThreadResolved(threadId: string, resolved: boolean): Promise<void> {
		const mutation = resolved ? "resolveReviewThread" : "unresolveReviewThread";
		await this.#octokit.graphql(
			`mutation($id: ID!) { ${mutation}(input: { threadId: $id }) { thread { id } } }`,
			{ id: threadId },
		);
	}

	/** A plain PR comment, for what has no review to go in (a config error). */
	async comment(body: string): Promise<void> {
		await this.#octokit.rest.issues.createComment({
			...this.#repo,
			issue_number: this.#pr,
			body: this.#clean(body),
		});
	}

	async startCheck(headSha: string): Promise<number> {
		const { data } = await this.#octokit.rest.checks.create({
			...this.#repo,
			name: CHECK_NAME,
			head_sha: headSha,
			status: "in_progress",
		});
		return data.id;
	}

	async finishCheck(
		checkRunId: number,
		result: { conclusion: CheckConclusion; title: string; summary: string },
	): Promise<void> {
		const summary = this.#clean(result.summary);
		await this.#octokit.rest.checks.update({
			...this.#repo,
			check_run_id: checkRunId,
			status: "completed",
			conclusion: result.conclusion,
			output: {
				title: this.#clean(result.title),
				summary:
					summary.length > MAX_SUMMARY_CHARS
						? `${summary.slice(0, MAX_SUMMARY_CHARS - 1)}…`
						: summary,
			},
		});
	}
}
