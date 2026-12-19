import {
	type Job,
	mayAct,
	type Permission,
	type Repo,
	routeEvent,
} from "../events/index.ts";
import type { Logger } from "../log.ts";
import type { Delivery } from "./webhook.ts";

type Deps = {
	botLogin: string;
	permissionOf: (repo: Repo, login: string) => Promise<Permission>;
	/** The repo's `trusted_bots`; empty when its config is missing or invalid. */
	trustedBotsOf: (repo: Repo) => Promise<readonly string[]>;
	/** Undefined when this delivery was already queued. */
	submit: (job: Job, deliveryId: string) => number | undefined;
	log: Logger;
};

/**
 * Turns a verified delivery into a queued job: routes it, checks that whoever
 * caused it may start jobs, and queues it under the delivery id so that a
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
		const allowed = actor.isBot
			? mayAct(actor, "none", await deps.trustedBotsOf(job.repo))
			: mayAct(actor, await deps.permissionOf(job.repo, actor.login), []);
		if (!allowed) {
			log.info({ actor: actor.login }, "skipped: actor may not start jobs");
			return;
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
