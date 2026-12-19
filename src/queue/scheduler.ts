import type { Job } from "../events/index.ts";
import type { Logger } from "../log.ts";
import type { JobStore, Limits, StoredJob } from "./store.ts";

/** Runs one job. It should stop soon after `signal` aborts. */
export type JobHandler = (job: StoredJob, signal: AbortSignal) => Promise<void>;

export const DEFAULT_LIMITS: Limits = { total: 4, perRepo: 2 };

type Running = { controller: AbortController; done: Promise<void> };

/**
 * Starts queued jobs as slots free up, within the limits. A new review of
 * a PR aborts the running review of its older commit.
 */
export class Scheduler {
	readonly #store: JobStore;
	readonly #handler: JobHandler;
	readonly #limits: Limits;
	readonly #now: () => number;
	readonly #log: Logger;
	readonly #running = new Map<number, Running>();
	readonly #superseded = new Set<number>();
	#stopping = false;

	constructor(
		store: JobStore,
		handler: JobHandler,
		opts: { log: Logger; limits?: Limits; now?: () => number },
	) {
		this.#store = store;
		this.#handler = handler;
		this.#log = opts.log;
		this.#limits = opts.limits ?? DEFAULT_LIMITS;
		this.#now = opts.now ?? Date.now;
	}

	/**
	 * Re-queues jobs a previous process left running, minus superseded
	 * reviews, then starts work.
	 */
	start(): void {
		const requeued = this.#store.requeueRunning(this.#now());
		if (requeued > 0)
			this.#log.info({ requeued }, "re-queued jobs left running");
		this.#pump();
	}

	/** Queues a job; undefined if this webhook delivery was already queued. */
	submit(job: Job, deliveryId?: string): number | undefined {
		if (this.#stopping) throw new Error("scheduler is stopping");
		const result = this.#store.enqueue(job, {
			now: this.#now(),
			...(deliveryId === undefined ? {} : { deliveryId }),
		});
		if (result === undefined) return undefined;
		for (const id of result.supersededRunning) {
			this.#log.info(
				{ jobId: id, by: result.id },
				"aborting superseded review",
			);
			const running = this.#running.get(id);
			if (running === undefined) continue;
			this.#superseded.add(id);
			running.controller.abort(new Error("superseded"));
		}
		this.#pump();
		return result.id;
	}

	/**
	 * Stops starting jobs and aborts the running ones. They stay `running`
	 * in the store, so the next start runs them again.
	 */
	async stop(): Promise<void> {
		this.#stopping = true;
		for (const r of this.#running.values())
			r.controller.abort(new Error("shutting down"));
		await this.idle();
	}

	/** Resolves once no job is running. */
	async idle(): Promise<void> {
		while (this.#running.size > 0) {
			await Promise.all([...this.#running.values()].map((r) => r.done));
		}
	}

	get runningCount(): number {
		return this.#running.size;
	}

	#pump(): void {
		while (!this.#stopping) {
			const job = this.#store.claimNext(this.#limits, this.#now());
			if (job === undefined) return;
			this.#start(job);
		}
	}

	#start(job: StoredJob): void {
		const controller = new AbortController();
		const log = this.#log.child({
			jobId: job.id,
			kind: job.job.kind,
			repo: job.job.repo.fullName,
			pr: job.job.pr,
		});
		log.info("job started");
		const done = this.#runHandler(job, controller.signal).then((error) => {
			this.#running.delete(job.id);
			if (this.#stopping) return;
			const now = this.#now();
			if (this.#superseded.delete(job.id)) {
				this.#store.finish(job.id, { state: "superseded" }, now);
				log.info("job superseded");
			} else if (error === undefined) {
				this.#store.finish(job.id, { state: "done" }, now);
				log.info({ ms: now - (job.startedAt ?? now) }, "job done");
			} else {
				this.#store.finish(job.id, { state: "failed", error }, now);
				log.error({ err: error }, "job failed");
			}
			this.#pump();
		});
		this.#running.set(job.id, { controller, done });
	}

	/** The handler's error message, or undefined on success; never rejects. */
	async #runHandler(
		job: StoredJob,
		signal: AbortSignal,
	): Promise<string | undefined> {
		try {
			await this.#handler(job, signal);
			return undefined;
		} catch (e) {
			return e instanceof Error ? e.message : String(e);
		}
	}
}
