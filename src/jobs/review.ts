import {
	type BlockOn,
	earlierNotes,
	filterDiff,
	incompleteBody,
	lastReviewedHead,
	ownThreads,
	planReview,
	type ReviewPlan,
	readReviewMark,
	reviewOutputSchema,
	sameLogin,
	threadsToResolve,
} from "../engine/index.ts";
import type { Job, Repo } from "../events/index.ts";
import type { ReviewRecord } from "../github/index.ts";
import type { Logger } from "../log.ts";
import {
	DEFAULTS,
	type Instructions,
	ignoredMatcher,
	type RepoConfig,
	resolveSettings,
} from "../repo-config/index.ts";
import type { Workspace } from "../workspace/index.ts";
import type { JobContext, JobDeps, PrApi } from "./deps.ts";
import { fill } from "./prompts.ts";

type ReviewJob = Extract<Job, { kind: "review" }>;

/**
 * One review of a PR's head: config, scope, a Claude session on a fresh
 * checkout, then the review, thread resolutions and the check run. Anything
 * short of a clean run posts an incomplete review, never an approval.
 */
export async function runReview(
	job: ReviewJob,
	ctx: JobContext,
	deps: JobDeps,
): Promise<void> {
	const log = deps.log.child({
		jobId: ctx.jobId,
		repo: job.repo.fullName,
		pr: job.pr,
	});
	ctx.signal.throwIfAborted();
	const api = deps.github.pr(job.repo, job.pr);
	const info = await api.pull();
	if (info.state !== "open" || info.draft)
		return skip(log, "PR is closed or a draft");
	if (job.headSha !== null && job.headSha !== info.headSha)
		return skip(log, "a newer commit was pushed");
	const head = info.headSha;
	const ours = (await api.reviews()).filter(
		(r) => r.author !== null && sameLogin(r.author, deps.botLogin),
	);
	const incomplete = (blockOn: BlockOn, reason: string) => {
		ctx.signal.throwIfAborted();
		return api.createReview({
			commitId: head,
			event: "COMMENT",
			body: incompleteBody({ head, blockOn, reason, slug: deps.slug }),
			comments: [],
		});
	};

	const lookup = await deps.github.config(job.repo);
	if (lookup.kind === "invalid") {
		if (reviewedAt(ours, head, DEFAULTS.blockOn))
			return skip(log, "config error already reported");
		await incomplete(
			DEFAULTS.blockOn,
			`stopped because \`${lookup.path}\` is invalid (${lookup.errors.join("; ")})`,
		);
		return;
	}
	const config: RepoConfig = lookup.kind === "ok" ? lookup.config : {};
	const files = await api.files();
	const settings = resolveSettings(config, {
		labels: info.labels,
		changedPaths: files,
	});
	if (!settings.enabled) return skip(log, "reviews are off for this repo");
	if (
		job.label !== undefined &&
		!labelNamesRule(config, settings.matchedRules, job.label)
	)
		return skip(log, `no rule names the label ${job.label}`);
	const explicit =
		job.trigger === "review requested" || job.trigger === "re-run";
	if (!explicit && reviewedAt(ours, head, settings.blockOn))
		return skip(log, "this commit was already reviewed");

	const since =
		job.scope === "follow-up"
			? lastReviewedHead(ours, settings.blockOn)
			: undefined;
	if (since === head) return skip(log, "nothing new since the last review");
	ctx.signal.throwIfAborted();
	const ignored = ignoredMatcher(settings.ignore);
	const keep = (path: string) => !ignored(path);
	const diff = filterDiff(await api.diff(), keep);
	const sinceDiff =
		since === undefined
			? undefined
			: filterDiff(await api.diff({ since, head }), keep);
	const threads = ownThreads(await api.threads(), deps.botLogin);

	const instructions = await loadInstructions(
		settings.instructions,
		job.repo,
		deps,
	);
	if (typeof instructions !== "string") {
		await incomplete(settings.blockOn, instructions.error);
		return;
	}

	ctx.signal.throwIfAborted();
	const check = await api.startCheck(head);
	let ws: Workspace | undefined;
	try {
		ctx.signal.throwIfAborted();
		const token = await deps.github.token(job.repo.installationId);
		ws = await deps.workspace({
			jobId: ctx.jobId,
			repo: job.repo.fullName,
			sha: head,
			token,
			signal: ctx.signal,
		});
		const context: Record<string, string> = {
			"pr.json": JSON.stringify(info, null, 2),
			"diff.patch": diff,
			"files.txt": `${files.filter(keep).join("\n")}\n`,
			"threads.json": JSON.stringify(threads, null, 2),
		};
		if (sinceDiff !== undefined && since !== undefined) {
			context["since.patch"] = sinceDiff;
			context["previous_notes.md"] = earlierNotes(ours, () => true);
		}
		for (const path of settings.context) {
			const text = await deps.github.text(
				job.repo,
				path,
				job.repo.defaultBranch,
			);
			if (text !== undefined) context[`repo/${path}`] = text;
		}
		await ws.writeContext(context);

		const result = await deps.run({
			prompt: fill(deps.prompts.review, {
				REPO: job.repo.fullName,
				CONTEXT_DIR: ws.context,
				MODE: modeText(settings.blockOn),
				SCOPE: scopeText(since),
				GUIDE: deps.prompts.guide,
				INSTRUCTIONS: instructions,
			}),
			cwd: ws.checkout,
			contextDir: ws.context,
			model: settings.model,
			effort: settings.effort,
			caps: settings.caps,
			schema: reviewOutputSchema,
			signal: ctx.signal,
		});
		if (result.kind !== "ok") {
			const reason =
				result.kind === "capped"
					? `hit ${result.reason}`
					: `failed: ${result.reason}`;
			await incomplete(settings.blockOn, reason);
			await api.finishCheck(check, {
				conclusion: "failure",
				title: "Review incomplete",
				summary: `The review ${reason}. Nothing was approved.`,
			});
			log.warn({ reason }, "review incomplete");
			return;
		}

		ctx.signal.throwIfAborted();
		const resolvedIds = new Set<string>();
		for (const { thread, reason } of threadsToResolve(result.output, threads)) {
			await api.replyInThread(thread.rootCommentId, `Resolved: ${reason}`);
			await api.setThreadResolved(thread.id, true);
			resolvedIds.add(thread.id);
		}
		const plan = planReview({
			output: result.output,
			diff,
			sinceDiff,
			threads,
			resolvedIds,
			blockOn: settings.blockOn,
			headSha: head,
			slug: deps.slug,
		});
		await postReview(api, head, plan, log);
		await api.finishCheck(check, {
			conclusion: "success",
			title: plan.event === "APPROVE" ? "Approved" : "Changes requested",
			summary: `${result.output.summary}\n\n${result.output.verdictReason}`,
		});
		log.info(
			{
				event: plan.event,
				turns: result.turns,
				costUsd: result.costUsd,
				dropped: plan.dropped.length,
			},
			"review posted",
		);
	} catch (e) {
		await api
			.finishCheck(check, {
				conclusion: ctx.signal.aborted ? "cancelled" : "failure",
				title: ctx.signal.aborted ? "Review cancelled" : "Review failed",
				summary: ctx.signal.aborted
					? "A newer commit or a restart stopped this review."
					: "The review failed before it finished. Nothing was approved.",
			})
			.catch((err: unknown) =>
				log.warn({ err }, "could not close the check run"),
			);
		throw e;
	} finally {
		await ws?.dispose();
	}
}

/** Inline comments GitHub rejects (a line it can't place) fall back to the body. */
async function postReview(
	api: PrApi,
	head: string,
	plan: ReviewPlan,
	log: Logger,
) {
	try {
		await api.createReview({
			commitId: head,
			event: plan.event,
			body: plan.body,
			comments: plan.comments,
		});
	} catch (e) {
		if (
			!(
				typeof e === "object" &&
				e !== null &&
				"status" in e &&
				e.status === 422
			)
		)
			throw e;
		log.warn("inline comments rejected; posting the findings in the body");
		await api.createReview({
			commitId: head,
			event: plan.event,
			body: plan.fallbackBody,
			comments: [],
		});
	}
}

function reviewedAt(
	ours: readonly ReviewRecord[],
	head: string,
	blockOn: BlockOn,
): boolean {
	return ours.some((r) => {
		if (r.state === "PENDING") return false;
		const mark = readReviewMark(r.body);
		return mark?.head === head && mark.blockOn === blockOn;
	});
}

function labelNamesRule(
	config: RepoConfig,
	matched: readonly number[],
	label: string,
): boolean {
	return matched.some((i) => config.rules?.[i]?.when.label === label);
}

/** The instructions text, files read from the default branch so a PR can't change its own. */
export async function loadInstructions(
	list: readonly Instructions[],
	repo: Repo,
	deps: JobDeps,
): Promise<string | { error: string }> {
	const parts: string[] = [];
	for (const item of list) {
		if ("text" in item) {
			parts.push(item.text);
			continue;
		}
		const text = await deps.github.text(repo, item.file, repo.defaultBranch);
		if (text === undefined)
			return {
				error: `stopped because the instructions file \`${item.file}\` is missing on ${repo.defaultBranch}`,
			};
		parts.push(text);
	}
	return parts.length === 0 ? "None." : parts.join("\n\n");
}

function modeText(blockOn: BlockOn): string {
	return blockOn === "should-fix"
		? "Review mode: strict. `should-fix` findings block approval, as well as `blocking` ones."
		: "Review mode: normal. Only `blocking` findings block approval.";
}

function scopeText(since: string | undefined): string {
	return since === undefined
		? "Scope: a full review of the whole PR."
		: `Scope: a follow-up. Your last review covered ${since}. Review what \`since.patch\` changes; new findings must be on lines it adds. For earlier threads, check whether the new commits fixed them.`;
}

function skip(log: Logger, reason: string): void {
	log.info({ reason }, "review skipped");
}
