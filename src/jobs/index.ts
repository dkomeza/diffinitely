/** Review and reply jobs: the only module that uses all the others. */

import type { StoredJob } from "../queue/index.ts";
import type { JobDeps } from "./deps.ts";
import { runReply } from "./reply.ts";
import { runReview } from "./review.ts";

export type { JobDeps, PrApi } from "./deps.ts";
export { buildPage, type PageDeps } from "./page.ts";
export { fill, loadPrompts, type Prompts } from "./prompts.ts";
export { MAX_REPLIES } from "./reply.ts";

/** The scheduler's handler: runs a stored job of either kind. */
export function createJobHandler(deps: JobDeps) {
	return async (stored: StoredJob, signal: AbortSignal): Promise<void> => {
		const ctx = { jobId: stored.id, signal };
		const { job } = stored;
		if (job.kind === "review") await runReview(job, ctx, deps);
		else await runReply(job, ctx, deps);
	};
}
