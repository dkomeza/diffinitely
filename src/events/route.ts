import type { z } from "zod";
import { sameLogin } from "../engine/index.ts";
import {
	checkRunEvent,
	issueCommentEvent,
	pullRequestEvent,
	reviewCommentEvent,
} from "./payloads.ts";

export type Repo = {
	fullName: string;
	defaultBranch: string;
	installationId: number;
};

/** Someone whose say-so starts a job; the caller checks their access. */
export type Actor = { login: string; isBot: boolean };

export type Job =
	| {
			kind: "review";
			repo: Repo;
			pr: number;
			/** Null when the event doesn't carry it; the job reads the PR. */
			headSha: string | null;
			/** A push asks for a follow-up; everything else for a full review. */
			scope: "full" | "follow-up";
			/** Set for a label event: the job runs only if a rule names this label. */
			label?: string;
			trigger: string;
	  }
	| {
			kind: "reply";
			repo: Repo;
			pr: number;
			commentId: number;
			/** The first comment of the review thread the reply is in. */
			threadRootId: number;
	  };

export type Route =
	{ kind: "skip"; reason: string } | { kind: "job"; job: Job; actor: Actor };

const REVIEW_ACTIONS = new Set([
	"opened",
	"reopened",
	"synchronize",
	"ready_for_review",
	"labeled",
]);

function skip(reason: string): Route {
	return { kind: "skip", reason };
}

function actorOf(user: { login: string; type: string }): Actor {
	return { login: user.login, isBot: user.type === "Bot" };
}

function repoOf(p: {
	repository: { full_name: string; default_branch: string };
	installation: { id: number };
}): Repo {
	return {
		fullName: p.repository.full_name,
		defaultBranch: p.repository.default_branch,
		installationId: p.installation.id,
	};
}

type Pr = z.infer<typeof pullRequestEvent>["pull_request"];

/** Why a PR is never reviewed, whatever the event. */
function prSkipReason(pr: Pr, botLogin: string): string | undefined {
	if (pr.state !== "open") return "PR is closed";
	if (pr.draft) return "draft";
	if (pr.head.repo?.full_name !== pr.base.repo.full_name) return "fork PR";
	if (sameLogin(pr.user.login, botLogin)) return "own PR";
	return undefined;
}

/** `@slug review` anywhere in a comment, as its own words. */
export function asksForReview(body: string, slug: string): boolean {
	const name = slug
		.replace(/\[bot\]$/, "")
		.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(^|\\s)@${name}\\s+review\\b`, "i").test(body);
}

/**
 * Decides from a webhook alone what to do: a job, or a skip with the reason
 * for the log. Makes no API calls; the caller checks that the actor may
 * start the job (write access, or a bot in `trusted_bots`).
 */
export function routeEvent(
	name: string,
	payload: unknown,
	botLogin: string,
): Route {
	switch (name) {
		case "pull_request": {
			const parsed = pullRequestEvent.safeParse(payload);
			if (!parsed.success) return skip("unexpected pull_request payload");
			const e = parsed.data;
			if (!REVIEW_ACTIONS.has(e.action)) return skip(`action ${e.action}`);
			const why = prSkipReason(e.pull_request, botLogin);
			if (why !== undefined) return skip(why);
			if (e.action === "labeled" && e.label === undefined)
				return skip("label event without a label");
			return {
				kind: "job",
				job: {
					kind: "review",
					repo: repoOf(e),
					pr: e.pull_request.number,
					headSha: e.pull_request.head.sha,
					scope: e.action === "synchronize" ? "follow-up" : "full",
					...(e.action === "labeled" && e.label ? { label: e.label.name } : {}),
					trigger: e.action,
				},
				actor: actorOf(e.pull_request.user),
			};
		}
		case "pull_request_review_comment": {
			const parsed = reviewCommentEvent.safeParse(payload);
			if (!parsed.success)
				return skip("unexpected pull_request_review_comment payload");
			const e = parsed.data;
			if (e.action !== "created") return skip(`action ${e.action}`);
			if (sameLogin(e.comment.user.login, botLogin)) return skip("own comment");
			if (e.comment.in_reply_to_id === undefined)
				return skip("not a reply in a thread");
			const why = prSkipReason(e.pull_request, botLogin);
			if (why !== undefined) return skip(why);
			return {
				kind: "job",
				job: {
					kind: "reply",
					repo: repoOf(e),
					pr: e.pull_request.number,
					commentId: e.comment.id,
					threadRootId: e.comment.in_reply_to_id,
				},
				actor: actorOf(e.comment.user),
			};
		}
		case "issue_comment": {
			const parsed = issueCommentEvent.safeParse(payload);
			if (!parsed.success) return skip("unexpected issue_comment payload");
			const e = parsed.data;
			if (e.action !== "created") return skip(`action ${e.action}`);
			if (e.issue.pull_request === undefined)
				return skip("comment on an issue");
			if (sameLogin(e.comment.user.login, botLogin)) return skip("own comment");
			if (!asksForReview(e.comment.body, botLogin))
				return skip("no review request");
			return {
				kind: "job",
				job: {
					kind: "review",
					repo: repoOf(e),
					pr: e.issue.number,
					headSha: null,
					scope: "full",
					trigger: "review requested",
				},
				actor: actorOf(e.comment.user),
			};
		}
		case "check_run": {
			const parsed = checkRunEvent.safeParse(payload);
			if (!parsed.success) return skip("unexpected check_run payload");
			const e = parsed.data;
			if (e.action !== "rerequested") return skip(`action ${e.action}`);
			if (
				e.check_run.app === null ||
				!sameLogin(e.check_run.app.slug, botLogin)
			) {
				return skip("another app's check");
			}
			const pr = e.check_run.pull_requests[0];
			if (pr === undefined) return skip("check run without a PR");
			return {
				kind: "job",
				job: {
					kind: "review",
					repo: repoOf(e),
					pr: pr.number,
					headSha: e.check_run.head_sha,
					scope: "full",
					trigger: "re-run",
				},
				actor: actorOf(e.sender),
			};
		}
		default:
			return skip(`event ${name}`);
	}
}

/** Permission levels GitHub reports for a collaborator. */
export type Permission =
	"admin" | "maintain" | "write" | "triage" | "read" | "none";

/**
 * Who the reviewer acts for: people with write access, and bots the repo
 * lists in `trusted_bots`. Any other bot is ignored, so two bots can't
 * start each other off.
 */
export function mayAct(
	actor: Actor,
	permission: Permission,
	trustedBots: readonly string[],
): boolean {
	if (actor.isBot) return trustedBots.some((b) => sameLogin(b, actor.login));
	return (
		permission === "admin" ||
		permission === "maintain" ||
		permission === "write"
	);
}
