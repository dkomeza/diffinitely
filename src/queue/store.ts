import { DatabaseSync } from "node:sqlite";
import type { Job } from "../events/index.ts";

export type JobState = "queued" | "running" | "done" | "failed" | "superseded";

export type StoredJob = {
	id: number;
	job: Job;
	state: JobState;
	createdAt: number;
	startedAt: number | null;
	finishedAt: number | null;
	error: string | null;
};

export type Limits = { total: number; perRepo: number };

/** Each entry moves the schema one version on; never edit a shipped one. */
const MIGRATIONS = [
	`CREATE TABLE jobs (
		id INTEGER PRIMARY KEY,
		kind TEXT NOT NULL,
		repo TEXT NOT NULL,
		pr INTEGER NOT NULL,
		job TEXT NOT NULL,
		delivery_id TEXT UNIQUE,
		state TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		started_at INTEGER,
		finished_at INTEGER,
		error TEXT
	);
	CREATE INDEX jobs_state ON jobs (state, id);
	CREATE INDEX jobs_pr ON jobs (repo, pr, kind, state);`,
];

type Row = {
	id: number;
	job: string;
	state: JobState;
	created_at: number;
	started_at: number | null;
	finished_at: number | null;
	error: string | null;
};

function toStored(row: Row): StoredJob {
	return {
		id: row.id,
		job: JSON.parse(row.job) as Job,
		state: row.state,
		createdAt: row.created_at,
		startedAt: row.started_at,
		finishedAt: row.finished_at,
		error: row.error,
	};
}

/**
 * The job queue in SQLite. All methods are synchronous and each runs in
 * one transaction, so the scheduler never sees a half-applied change.
 */
export class JobStore {
	readonly #db: DatabaseSync;

	/** `path` is a file, or ":memory:" for tests. */
	constructor(path: string) {
		this.#db = new DatabaseSync(path);
		this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
		this.#migrate();
	}

	close(): void {
		this.#db.close();
	}

	#migrate(): void {
		const { user_version: version } = this.#db
			.prepare("PRAGMA user_version")
			.get() as {
			user_version: number;
		};
		for (let v = version; v < MIGRATIONS.length; v++) {
			this.#tx(() => {
				this.#db.exec(MIGRATIONS[v] ?? "");
				this.#db.exec(`PRAGMA user_version = ${v + 1}`);
			});
		}
	}

	#tx<T>(fn: () => T): T {
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			const result = fn();
			this.#db.exec("COMMIT");
			return result;
		} catch (e) {
			this.#db.exec("ROLLBACK");
			throw e;
		}
	}

	/**
	 * Adds a job. A webhook GitHub delivers twice (same `deliveryId`) is
	 * added once. A new review supersedes the PR's older reviews: queued ones
	 * are dropped here; the ids of running ones are returned for the caller
	 * to abort and then finish as superseded. Replies never supersede anything.
	 */
	enqueue(
		job: Job,
		opts: { deliveryId?: string; now: number },
	): { id: number; supersededRunning: number[] } | undefined {
		return this.#tx(() => {
			const inserted = this.#db
				.prepare(
					`INSERT INTO jobs (kind, repo, pr, job, delivery_id, state, created_at)
					 VALUES (?, ?, ?, ?, ?, 'queued', ?)
					 ON CONFLICT (delivery_id) DO NOTHING
					 RETURNING id`,
				)
				.get(
					job.kind,
					job.repo.fullName,
					job.pr,
					JSON.stringify(job),
					opts.deliveryId ?? null,
					opts.now,
				) as { id: number } | undefined;
			if (inserted === undefined) return undefined;
			if (job.kind !== "review")
				return { id: inserted.id, supersededRunning: [] };
			const args = [job.repo.fullName, job.pr, inserted.id] as const;
			this.#db
				.prepare(
					`UPDATE jobs SET state = 'superseded', finished_at = ?
					 WHERE kind = 'review' AND repo = ? AND pr = ? AND id < ? AND state = 'queued'`,
				)
				.run(opts.now, ...args);
			// Running ones keep their slot until they have actually stopped.
			const running = this.#db
				.prepare(
					`SELECT id FROM jobs
					 WHERE kind = 'review' AND repo = ? AND pr = ? AND id < ? AND state = 'running'`,
				)
				.all(...args) as { id: number }[];
			return { id: inserted.id, supersededRunning: running.map((r) => r.id) };
		});
	}

	/**
	 * Marks the oldest queued job that fits the limits as running and returns
	 * it; undefined when nothing fits.
	 */
	claimNext(limits: Limits, now: number): StoredJob | undefined {
		return this.#tx(() => {
			const row = this.#db
				.prepare(
					`SELECT j.* FROM jobs j
					 WHERE j.state = 'queued'
					   AND (SELECT count(*) FROM jobs WHERE state = 'running') < ?
					   AND (SELECT count(*) FROM jobs r WHERE r.state = 'running' AND r.repo = j.repo) < ?
					 ORDER BY j.id LIMIT 1`,
				)
				.get(limits.total, limits.perRepo) as Row | undefined;
			if (row === undefined) return undefined;
			this.#db
				.prepare(
					"UPDATE jobs SET state = 'running', started_at = ? WHERE id = ?",
				)
				.run(now, row.id);
			return toStored({ ...row, state: "running", started_at: now });
		});
	}

	/** Records how a running job ended. */
	finish(
		id: number,
		outcome: { state: "done" | "failed" | "superseded"; error?: string },
		now: number,
	): void {
		this.#db
			.prepare(
				"UPDATE jobs SET state = ?, error = ?, finished_at = ? WHERE id = ? AND state = 'running'",
			)
			.run(outcome.state, outcome.error ?? null, now, id);
	}

	/**
	 * On start: jobs that were running when the process stopped run again,
	 * except reviews a newer review of the same PR has superseded.
	 */
	requeueRunning(now: number): number {
		return this.#tx(() => {
			this.#db
				.prepare(
					`UPDATE jobs SET state = 'superseded', finished_at = ?
					WHERE state = 'running' AND kind = 'review' AND EXISTS (
						SELECT 1 FROM jobs AS newer
						WHERE newer.kind = 'review' AND newer.repo = jobs.repo
							AND newer.pr = jobs.pr AND newer.id > jobs.id
					)`,
				)
				.run(now);
			const result = this.#db
				.prepare(
					"UPDATE jobs SET state = 'queued', started_at = NULL WHERE state = 'running'",
				)
				.run();
			return Number(result.changes);
		});
	}

	get(id: number): StoredJob | undefined {
		const row = this.#db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as
			| Row
			| undefined;
		return row === undefined ? undefined : toStored(row);
	}

	/** Deletes finished jobs older than `before`, to keep the file small. */
	prune(before: number): number {
		const result = this.#db
			.prepare(
				"DELETE FROM jobs WHERE state IN ('done', 'failed', 'superseded') AND finished_at < ?",
			)
			.run(before);
		return Number(result.changes);
	}
}
