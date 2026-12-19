import { afterEach, describe, expect, it } from "vitest";
import { JobStore, Scheduler, type StoredJob } from "../../src/queue/index.ts";
import { reply, review, silent } from "./fixtures.ts";

/** A handler whose jobs finish only when the test says so. */
function controllable() {
	const pending = new Map<
		number,
		{ resolve: () => void; reject: (e: Error) => void; signal: AbortSignal }
	>();
	const started: number[] = [];
	const handler = (job: StoredJob, signal: AbortSignal) =>
		new Promise<void>((resolve, reject) => {
			started.push(job.id);
			pending.set(job.id, { resolve, reject, signal });
			signal.addEventListener("abort", () => reject(signal.reason as Error));
		});
	return { handler, pending, started };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

let store: JobStore;
afterEach(() => store?.close());

describe("Scheduler", () => {
	it("runs jobs within the limits and starts the next when one ends", async () => {
		store = new JobStore(":memory:");
		const h = controllable();
		const s = new Scheduler(store, h.handler, {
			log: silent,
			limits: { total: 2, perRepo: 1 },
		});
		s.start();
		const a = s.submit(review("o/a", 1)) ?? 0;
		const b = s.submit(review("o/a", 2)) ?? 0;
		const c = s.submit(review("o/b", 1)) ?? 0;
		expect(h.started).toEqual([a, c]);
		h.pending.get(a)?.resolve();
		await tick();
		expect(h.started).toEqual([a, c, b]);
		expect(store.get(a)?.state).toBe("done");
		h.pending.get(b)?.reject(new Error("API down"));
		h.pending.get(c)?.resolve();
		await s.idle();
		expect(store.get(b)).toMatchObject({ state: "failed", error: "API down" });
	});

	it("aborts the running review of an older commit and records it as superseded", async () => {
		store = new JobStore(":memory:");
		const h = controllable();
		const s = new Scheduler(store, h.handler, { log: silent });
		s.start();
		const first = s.submit(review()) ?? 0;
		const replyId = s.submit(reply()) ?? 0;
		const second = s.submit(review()) ?? 0;
		expect(h.pending.get(first)?.signal.aborted).toBe(true);
		expect(h.pending.get(replyId)?.signal.aborted).toBe(false);
		await tick();
		expect(store.get(first)?.state).toBe("superseded");
		expect(h.started).toContain(second);
		h.pending.get(replyId)?.resolve();
		h.pending.get(second)?.resolve();
		await s.idle();
	});

	it("keeps a superseded review's slot until it has stopped", async () => {
		store = new JobStore(":memory:");
		const started: number[] = [];
		let release = () => {};
		const s = new Scheduler(
			store,
			(job) => {
				started.push(job.id);
				// Ignores the abort for a while, like a slow Claude process.
				return job.id === 1
					? new Promise((r) => (release = r))
					: Promise.resolve();
			},
			{ log: silent, limits: { total: 1, perRepo: 1 } },
		);
		s.start();
		s.submit(review());
		s.submit(review());
		await tick();
		expect(started).toEqual([1]);
		release();
		await tick();
		expect(started).toEqual([1, 2]);
		await s.idle();
	});

	it("ignores a redelivered webhook", () => {
		store = new JobStore(":memory:");
		const h = controllable();
		const s = new Scheduler(store, h.handler, { log: silent });
		expect(s.submit(reply(), "d1")).toBeDefined();
		expect(s.submit(reply(), "d1")).toBeUndefined();
	});

	it("leaves jobs running on stop so the next start runs them again", async () => {
		store = new JobStore(":memory:");
		const h = controllable();
		const s = new Scheduler(store, h.handler, { log: silent });
		s.start();
		const id = s.submit(review()) ?? 0;
		await s.stop();
		expect(h.pending.get(id)?.signal.aborted).toBe(true);
		expect(store.get(id)?.state).toBe("running");
		expect(() => s.submit(review())).toThrow("stopping");

		const again = controllable();
		new Scheduler(store, again.handler, { log: silent }).start();
		expect(again.started).toEqual([id]);
	});

	it("does not run a superseded review again after a restart", async () => {
		store = new JobStore(":memory:");
		const h = controllable();
		const one = { total: 1, perRepo: 1 };
		const s = new Scheduler(store, h.handler, { log: silent, limits: one });
		s.start();
		const old = s.submit(review("o/a", 1)) ?? 0;
		const newer = s.submit(review("o/a", 1)) ?? 0;
		await s.stop();
		expect(store.get(old)?.state).toBe("running");

		const again = controllable();
		new Scheduler(store, again.handler, { log: silent, limits: one }).start();
		expect(again.started).toEqual([newer]);
		expect(store.get(old)?.state).toBe("superseded");
	});
});
