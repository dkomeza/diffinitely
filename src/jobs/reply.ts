import {
	approvalAfterDiscussion,
	approvedAfterDiscussionBody,
	ownThreads,
	replyOutputSchema,
	sameLogin,
} from "../engine/index.ts";
import type { Job } from "../events/index.ts";
import { resolveSettings } from "../repo-config/index.ts";
import type { JobContext, JobDeps } from "./deps.ts";
import { fill } from "./prompts.ts";
import { loadInstructions } from "./review.ts";

type ReplyJob = Extract<Job, { kind: "reply" }>;

/** Replies per thread, so two parties can't argue forever. */
export const MAX_REPLIES = 6;

/**
 * Answers a reply in one of the reviewer's threads: re-checks the point on
 * the current head, replies, resolves the thread when the reply is right,
 * and approves once no blocking thread on the reviewed commit is left open.
 */
export async function runReply(
	job: ReplyJob,
	ctx: JobContext,
	deps: JobDeps,
): Promise<void> {
	const log = deps.log.child({
		jobId: ctx.jobId,
		repo: job.repo.fullName,
		pr: job.pr,
		comment: job.commentId,
	});
	const skip = (reason: string) => log.info({ reason }, "reply skipped");
	const api = deps.github.pr(job.repo, job.pr);
	const info = await api.pull();
	if (info.state !== "open") return skip("PR is closed");
	const lookup = await deps.github.config(job.repo);
	// A broken config is reported by the review job; replies just wait for a fix.
	if (lookup.kind === "invalid") return skip("config is invalid");
	const config = lookup.kind === "ok" ? lookup.config : {};
	const settings = resolveSettings(config, {
		labels: info.labels,
		changedPaths: [],
	});
	if (!settings.enabled) return skip("reviews are off for this repo");

	const raw = await api.threads();
	const rawThread = raw.find((t) =>
		t.comments.some((c) => c.databaseId === job.commentId),
	);
	const thread = ownThreads(raw, deps.botLogin).find(
		(t) => t.id === rawThread?.id,
	);
	if (rawThread === undefined || thread === undefined)
		return skip("not one of our threads");
	const at = rawThread.comments.findIndex(
		(c) => c.databaseId === job.commentId,
	);
	const byUs = (c: { author: { login: string } | null }) =>
		c.author !== null && sameLogin(c.author.login, deps.botLogin);
	if (rawThread.comments.slice(at + 1).some(byUs))
		return skip("already answered");
	if (rawThread.comments.slice(1).filter(byUs).length >= MAX_REPLIES)
		return skip("reply cap reached");

	const instructions = await loadInstructions(
		settings.instructions,
		job.repo,
		deps,
	);
	if (typeof instructions !== "string") return skip(instructions.error);

	const token = await deps.github.token(job.repo.installationId);
	const ws = await deps.workspace({
		jobId: ctx.jobId,
		repo: job.repo.fullName,
		sha: info.headSha,
		token,
		signal: ctx.signal,
	});
	try {
		await ws.writeContext({
			"pr.json": JSON.stringify(info, null, 2),
			"diff.patch": await api.diff(),
			"thread.json": JSON.stringify(
				{
					path: thread.path,
					line: thread.line,
					resolved: thread.resolved,
					blocks: thread.blocks,
					comments: thread.comments.map((c) => ({
						author: c.author,
						body: c.body,
						byYou: c.byUs,
					})),
				},
				null,
				2,
			),
		});
		const result = await deps.run({
			prompt: fill(deps.prompts.reply, {
				REPO: job.repo.fullName,
				CONTEXT_DIR: ws.context,
				GUIDE: deps.prompts.guide,
				INSTRUCTIONS:
					settings.instructions
						.map((i) =>
							"text" in i ? i.text : `See \`${i.file}\` in the checkout.`,
						)
						.join("\n\n") || "None.",
			}),
			cwd: ws.checkout,
			contextDir: ws.context,
			model: settings.model,
			effort: settings.effort,
			caps: settings.caps,
			schema: replyOutputSchema,
			signal: ctx.signal,
		});
		if (result.kind !== "ok") {
			await api.replyInThread(
				thread.rootCommentId,
				`I couldn't re-check this: the run ${result.kind === "capped" ? `hit ${result.reason}` : "failed"}. Reply again or comment \`@${deps.slug} review\` to retry.`,
			);
			log.warn({ reason: result.reason }, "reply incomplete");
			return;
		}
		await api.replyInThread(thread.rootCommentId, result.output.reply);
		if (!result.output.resolve) return;
		if (!thread.resolved) await api.setThreadResolved(thread.id, true);

		const threads = ownThreads(raw, deps.botLogin).map((t) =>
			t.id === thread.id ? { ...t, resolved: true, resolvedByOther: false } : t,
		);
		const ours = (await api.reviews()).filter(
			(r) => r.author !== null && sameLogin(r.author, deps.botLogin),
		);
		const mark = approvalAfterDiscussion(ours, threads, info.headSha);
		if (mark === undefined) return;
		await api.createReview({
			commitId: info.headSha,
			event: "APPROVE",
			body: approvedAfterDiscussionBody(mark),
			comments: [],
		});
		const check = await api.startCheck(info.headSha);
		await api.finishCheck(check, {
			conclusion: "success",
			title: "Approved",
			summary: "All blocking findings were resolved in discussion.",
		});
		log.info("approved after discussion");
	} finally {
		await ws.dispose();
	}
}
