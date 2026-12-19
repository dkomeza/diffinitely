import {
	type Job,
	mayAct,
	type Permission,
	type Repo,
	routeEvent,
} from "../events/index.ts";
import type { Logger } from "../log.ts";
import { labelTrigger } from "../repo-config/index.ts";
import type { ConfigLookup } from "./repo.ts";
import type { Delivery } from "./webhook.ts";

type Deps = {
	botLogin: string;
	permissionOf: (repo: Repo, login: string) => Promise<Permission>;
	/** The repo's `.diffinitely.yml`; used for `trusted_bots` and label rules. */
	configOf: (repo: Repo) => Promise<ConfigLookup>;
	/** Changed paths on a PR; fetched only when a label rule also filters on paths. */
	filesOf: (repo: Repo, pr: number) => Promise<readonly string[]>;
	/** Undefined when this delivery was already queued. */
	submit: (job: Job, deliveryId: string) => number | undefined;
	log: Logger;
};

/**
 * Turns a verified delivery into a queued job: routes it, checks that whoever
 * caused it may start jobs, drops label events that match no rule before they
 * can supersede an active review, and queues under the delivery id so that a
 * redelivery queues nothing.
 */
export function createIntake(deps: Deps): (d: Delivery) => Promise<void> {
	return async ({ id, name, payload }) => {
		const log = deps.log.child({ delivery: id, event: name });
		const route = routeEvent(name, payload, deps.botLogin);
		if (route.kind === "skip") {
			log.debug({ reason: route.reason }, "skipped");
			return;
		}
		const { job, actor } = route;
		let cachedConfig: ConfigLookup | undefined;
		const getConfig = async (): Promise<ConfigLookup> => {
			if (cachedConfig === undefined)
				cachedConfig = await deps.configOf(job.repo);
			return cachedConfig;
		};

		let allowed: boolean;
		if (actor.isBot) {
			const lookup = await getConfig();
			const trustedBots =
				lookup.kind === "ok" ? (lookup.config.trusted_bots ?? []) : [];
			allowed = mayAct(actor, "none", trustedBots);
		} else {
			allowed = mayAct(
				actor,
				await deps.permissionOf(job.repo, actor.login),
				[],
			);
		}
		if (!allowed) {
			log.info({ actor: actor.login }, "skipped: actor may not start jobs");
			return;
		}
		if (job.kind === "review" && job.label !== undefined) {
			const lookup = await getConfig();
			if (lookup.kind !== "ok") {
				log.info({ label: job.label }, "skipped: no rule names this label");
				return;
			}
			let match = labelTrigger(lookup.config, job.label);
			if (match === "paths") {
				match = labelTrigger(
					lookup.config,
					job.label,
					await deps.filesOf(job.repo, job.pr),
				);
			}
			if (match !== "yes") {
				log.info({ label: job.label }, "skipped: no rule names this label");
				return;
			}
		}
		const jobId = deps.submit(job, id);
		if (jobId === undefined) log.info("skipped: delivery already queued");
		else
			log.info(
				{ jobId, kind: job.kind, repo: job.repo.fullName, pr: job.pr },
				"queued",
			);
	};
}
