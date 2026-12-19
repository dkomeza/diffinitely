import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JobStore } from "../../src/queue/index.ts";
import { reply, review } from "./fixtures.ts";

const limits = { total: 4, perRepo: 2 };
let store: JobStore;

afterEach(() => store?.close());

describe("JobStore", () => {
	it("hands out jobs oldest first and records how they end", () => {
		store = new JobStore(":memory:");
		const a = store.enqueue(review("o/a", 1), { now: 1 })?.id ?? 0;
		const b = store.enqueue(reply("o/b", 2), { now: 2 })?.id ?? 0;
		expect(store.claimNext(limits, 10)).toMatchObject({
			id: a,
			state: "running",
			startedAt: 10,
			job: review("o/a", 1),
		});
		expect(store.claimNext(limits, 11)?.id).toBe(b);
		expect(store.claimNext(limits, 12)).toBeUndefined();
		store.finish(a, { state: "done" }, 20);
		store.finish(b, { state: "failed", error: "boom" }, 21);
		expect(store.get(a)).toMatchObject({
			state: "done",
			finishedAt: 20,
			error: null,
		});
		expect(store.get(b)).toMatchObject({ state: "failed", error: "boom" });
	});

	it("keeps to 4 running jobs and 2 per repo", () => {
		store = new JobStore(":memory:");
		for (let pr = 1; pr <= 3; pr++)
			store.enqueue(review("o/a", pr), { now: pr });
		for (let pr = 1; pr <= 3; pr++)
			store.enqueue(review("o/b", pr), { now: 10 + pr });
		store.enqueue(review("o/c", 1), { now: 20 });
		const started = [];
		for (
			let job = store.claimNext(limits, 30);
			job;
			job = store.claimNext(limits, 30)
		) {
			started.push(`${job.job.repo.fullName}#${job.job.pr}`);
		}
		expect(started).toEqual(["o/a#1", "o/a#2", "o/b#1", "o/b#2"]);
		store.finish(1, { state: "done" }, 40);
		// o/a#3 is older than o/c#1 and its repo has a free slot again.
		expect(store.claimNext(limits, 41)?.job).toMatchObject({
			repo: { fullName: "o/a" },
			pr: 3,
		});
	});

	it("lets a new review supersede the PR's queued review and report the running one", () => {
		store = new JobStore(":memory:");
		const first = store.enqueue(review(), { now: 1 })?.id ?? 0;
		store.claimNext(limits, 2);
		const second = store.enqueue(review(), { now: 3 })?.id ?? 0;
		expect(store.enqueue(review(), { now: 4 })).toEqual({
			id: second + 1,
			supersededRunning: [first],
		});
		expect(store.get(second)?.state).toBe("superseded");
		expect(store.get(first)?.state).toBe("running");
	});

	it("never supersedes on a reply or across PRs", () => {
		store = new JobStore(":memory:");
		const a = store.enqueue(review("o/a", 1), { now: 1 })?.id ?? 0;
		expect(
			store.enqueue(reply("o/a", 1), { now: 2 })?.supersededRunning,
		).toEqual([]);
		store.enqueue(review("o/a", 2), { now: 3 });
		expect(store.get(a)?.state).toBe("queued");
	});

	it("adds a redelivered webhook once", () => {
		store = new JobStore(":memory:");
		expect(store.enqueue(review(), { deliveryId: "d1", now: 1 })).toBeDefined();
		expect(
			store.enqueue(review(), { deliveryId: "d1", now: 2 }),
		).toBeUndefined();
		expect(store.enqueue(review(), { now: 3 })).toBeDefined();
	});

	it("re-queues running jobs after a restart, keeping the file", () => {
		const dir = mkdtempSync(join(tmpdir(), "diffinitely-"));
		try {
			const path = join(dir, "jobs.db");
			store = new JobStore(path);
			const id = store.enqueue(review(), { now: 1 })?.id ?? 0;
			store.claimNext(limits, 2);
			store.close();
			store = new JobStore(path);
			expect(store.requeueRunning(3)).toBe(1);
			expect(store.get(id)).toMatchObject({ state: "queued", startedAt: null });
			expect(store.claimNext(limits, 3)?.id).toBe(id);
		} finally {
			store.close();
			rmSync(dir, { recursive: true });
			store = new JobStore(":memory:");
		}
	});

	it("does not re-queue a running review a newer review superseded", () => {
		// The process stopped after the newer review was queued but before
		// the older one's abort was recorded.
		store = new JobStore(":memory:");
		const old = store.enqueue(review("o/a", 1), { now: 1 })?.id ?? 0;
		store.claimNext(limits, 2);
		const answer = store.enqueue(reply("o/a", 1), { now: 3 })?.id ?? 0;
		store.claimNext(limits, 4);
		const newer = store.enqueue(review("o/a", 1), { now: 5 });
		expect(newer?.supersededRunning).toEqual([old]);
		expect(store.requeueRunning(6)).toBe(1);
		expect(store.get(old)).toMatchObject({
			state: "superseded",
			finishedAt: 6,
		});
		expect(store.get(answer)?.state).toBe("queued");
		expect(store.get(newer?.id ?? 0)?.state).toBe("queued");
	});

	it("prunes old finished jobs only", () => {
		store = new JobStore(":memory:");
		const old = store.enqueue(review("o/a", 1), { now: 1 })?.id ?? 0;
		const queued = store.enqueue(review("o/a", 2), { now: 1 })?.id ?? 0;
		store.claimNext(limits, 2);
		store.finish(old, { state: "done" }, 3);
		expect(store.prune(100)).toBe(1);
		expect(store.get(old)).toBeUndefined();
		expect(store.get(queued)).toBeDefined();
	});

	it("only finishes running jobs", () => {
		store = new JobStore(":memory:");
		const id = store.enqueue(review(), { now: 1 })?.id ?? 0;
		store.finish(id, { state: "done" }, 2);
		expect(store.get(id)?.state).toBe("queued");
	});
});
