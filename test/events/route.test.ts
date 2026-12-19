import { describe, expect, it } from "vitest";
import {
	asksForReview,
	mayAct,
	type Route,
	routeEvent,
} from "../../src/events/index.ts";

const BOT = "diffinitely[bot]";
const repository = { full_name: "dkomeza/app", default_branch: "main" };
const installation = { id: 42 };
const dawid = { login: "dkomeza", type: "User" };
const repo = {
	fullName: "dkomeza/app",
	defaultBranch: "main",
	installationId: 42,
};

function pr(over: Record<string, unknown> = {}) {
	return {
		number: 5,
		draft: false,
		state: "open",
		user: dawid,
		head: { sha: "h".repeat(40), repo: { full_name: "dkomeza/app" } },
		base: { repo: { full_name: "dkomeza/app" } },
		...over,
	};
}

function prEvent(
	action: string,
	over: Record<string, unknown> = {},
	extra: Record<string, unknown> = {},
) {
	return {
		action,
		pull_request: pr(over),
		repository,
		installation,
		sender: dawid,
		...extra,
	};
}

function reason(r: Route): string {
	return r.kind === "skip" ? r.reason : "job";
}

describe("pull_request", () => {
	it("asks for a full review on open, reopen and ready, a follow-up on push", () => {
		for (const action of ["opened", "reopened", "ready_for_review"]) {
			expect(routeEvent("pull_request", prEvent(action), BOT)).toEqual({
				kind: "job",
				job: {
					kind: "review",
					repo,
					pr: 5,
					headSha: "h".repeat(40),
					scope: "full",
					trigger: action,
				},
				actor: { login: "dkomeza", isBot: false },
			});
		}
		const push = routeEvent("pull_request", prEvent("synchronize"), BOT);
		expect(
			push.kind === "job" && push.job.kind === "review" && push.job.scope,
		).toBe("follow-up");
	});

	it("passes a label on so the job can check whether a rule names it", () => {
		const r = routeEvent(
			"pull_request",
			prEvent("labeled", {}, { label: { name: "safety" } }),
			BOT,
		);
		expect(r.kind === "job" && r.job).toMatchObject({
			scope: "full",
			label: "safety",
		});
	});

	it("skips drafts, forks, closed and own PRs, and other actions", () => {
		expect(
			reason(
				routeEvent("pull_request", prEvent("opened", { draft: true }), BOT),
			),
		).toBe("draft");
		expect(
			reason(
				routeEvent(
					"pull_request",
					prEvent("opened", {
						head: { sha: "x", repo: { full_name: "x/app" } },
					}),
					BOT,
				),
			),
		).toBe("fork PR");
		expect(
			reason(
				routeEvent(
					"pull_request",
					prEvent("opened", { head: { sha: "x", repo: null } }),
					BOT,
				),
			),
		).toBe("fork PR");
		expect(
			reason(
				routeEvent(
					"pull_request",
					prEvent("synchronize", { state: "closed" }),
					BOT,
				),
			),
		).toBe("PR is closed");
		expect(
			reason(
				routeEvent(
					"pull_request",
					prEvent("opened", { user: { login: BOT, type: "Bot" } }),
					BOT,
				),
			),
		).toBe("own PR");
		expect(reason(routeEvent("pull_request", prEvent("closed"), BOT))).toBe(
			"action closed",
		);
		expect(reason(routeEvent("pull_request", prEvent("labeled"), BOT))).toBe(
			"label event without a label",
		);
	});

	it("names the PR author as the actor", () => {
		const r = routeEvent(
			"pull_request",
			prEvent("opened", { user: { login: "cycleiq-spoke[bot]", type: "Bot" } }),
			BOT,
		);
		expect(r.kind === "job" && r.actor).toEqual({
			login: "cycleiq-spoke[bot]",
			isBot: true,
		});
	});
});

describe("pull_request_review_comment", () => {
	function reply(
		over: Record<string, unknown> = {},
		prOver: Record<string, unknown> = {},
	) {
		return {
			action: "created",
			comment: {
				id: 100,
				body: "fixed",
				in_reply_to_id: 99,
				user: dawid,
				...over,
			},
			pull_request: pr(prOver),
			repository,
			installation,
		};
	}

	it("turns a reply in a thread into a reply job", () => {
		expect(routeEvent("pull_request_review_comment", reply(), BOT)).toEqual({
			kind: "job",
			job: { kind: "reply", repo, pr: 5, commentId: 100, threadRootId: 99 },
			actor: { login: "dkomeza", isBot: false },
		});
	});

	it("skips its own comments, new threads, edits, drafts and forks", () => {
		expect(
			reason(
				routeEvent(
					"pull_request_review_comment",
					reply({ user: { login: "diffinitely", type: "Bot" } }),
					BOT,
				),
			),
		).toBe("own comment");
		expect(
			reason(
				routeEvent(
					"pull_request_review_comment",
					reply({ in_reply_to_id: undefined }),
					BOT,
				),
			),
		).toBe("not a reply in a thread");
		expect(
			reason(
				routeEvent(
					"pull_request_review_comment",
					{ ...reply(), action: "edited" },
					BOT,
				),
			),
		).toBe("action edited");
		expect(
			reason(
				routeEvent(
					"pull_request_review_comment",
					reply({}, { draft: true }),
					BOT,
				),
			),
		).toBe("draft");
	});
});

describe("issue_comment", () => {
	function comment(body: string, onPr = true, login = "dkomeza") {
		return {
			action: "created",
			comment: { id: 7, body, user: { login, type: "User" } },
			issue: { number: 5, ...(onPr ? { pull_request: {} } : {}) },
			repository,
			installation,
		};
	}

	it("starts a full review on @diffinitely review", () => {
		const r = routeEvent(
			"issue_comment",
			comment("@diffinitely review please"),
			BOT,
		);
		expect(r.kind === "job" && r.job).toMatchObject({
			kind: "review",
			pr: 5,
			scope: "full",
			headSha: null,
		});
	});

	it("skips other comments", () => {
		expect(
			reason(routeEvent("issue_comment", comment("please review"), BOT)),
		).toBe("no review request");
		expect(
			reason(
				routeEvent("issue_comment", comment("@diffinitely what is this?"), BOT),
			),
		).toBe("no review request");
		expect(
			reason(
				routeEvent("issue_comment", comment("@diffinitely review", false), BOT),
			),
		).toBe("comment on an issue");
		expect(
			reason(
				routeEvent(
					"issue_comment",
					comment("@diffinitely review", true, BOT),
					BOT,
				),
			),
		).toBe("own comment");
	});
});

describe("check_run", () => {
	function rerun(slug: string | null = "diffinitely", prs = [{ number: 5 }]) {
		return {
			action: "rerequested",
			check_run: {
				name: "diffinitely",
				head_sha: "c".repeat(40),
				app: slug === null ? null : { slug },
				pull_requests: prs,
			},
			repository,
			installation,
			sender: dawid,
		};
	}

	it("re-runs a full review from the Re-run button", () => {
		const r = routeEvent("check_run", rerun(), BOT);
		expect(r.kind === "job" && r.job).toMatchObject({
			kind: "review",
			pr: 5,
			headSha: "c".repeat(40),
			scope: "full",
		});
	});

	it("ignores other apps' checks and runs with no PR", () => {
		expect(reason(routeEvent("check_run", rerun("ci"), BOT))).toBe(
			"another app's check",
		);
		expect(reason(routeEvent("check_run", rerun(null), BOT))).toBe(
			"another app's check",
		);
		expect(reason(routeEvent("check_run", rerun("diffinitely", []), BOT))).toBe(
			"check run without a PR",
		);
		expect(
			reason(routeEvent("check_run", { ...rerun(), action: "completed" }, BOT)),
		).toBe("action completed");
	});
});

describe("unknown input", () => {
	it("skips other events and malformed payloads", () => {
		expect(reason(routeEvent("push", {}, BOT))).toBe("event push");
		expect(reason(routeEvent("pull_request", { action: "opened" }, BOT))).toBe(
			"unexpected pull_request payload",
		);
		expect(reason(routeEvent("issue_comment", null, BOT))).toBe(
			"unexpected issue_comment payload",
		);
	});
});

describe("asksForReview", () => {
	it("needs the mention followed by review", () => {
		expect(asksForReview("@diffinitely review", BOT)).toBe(true);
		expect(asksForReview("LGTM\n\n@Diffinitely Review again", BOT)).toBe(true);
		expect(asksForReview("@diffinitely reviewed this?", BOT)).toBe(false);
		expect(asksForReview("@diffinitely-dev review", BOT)).toBe(false);
		expect(asksForReview("email@diffinitely review", BOT)).toBe(false);
		expect(asksForReview("review @diffinitely", BOT)).toBe(false);
	});
});

describe("mayAct", () => {
	it("trusts people with write access and listed bots only", () => {
		const person = { login: "dkomeza", isBot: false };
		const spoke = { login: "cycleiq-spoke[bot]", isBot: true };
		for (const p of ["admin", "maintain", "write"] as const)
			expect(mayAct(person, p, [])).toBe(true);
		for (const p of ["triage", "read", "none"] as const)
			expect(mayAct(person, p, [])).toBe(false);
		expect(mayAct(spoke, "write", [])).toBe(false);
		expect(mayAct(spoke, "none", ["cycleiq-spoke"])).toBe(true);
	});
});
