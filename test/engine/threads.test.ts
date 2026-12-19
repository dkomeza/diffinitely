import { describe, expect, it } from "vitest";
import { ownThreads, sameLogin } from "../../src/engine/index.ts";
import { BOT, rawThread } from "./fixtures.ts";

describe("ownThreads", () => {
	it("keeps only threads the reviewer started, with their marks", () => {
		const threads = ownThreads(
			[
				rawThread("T1", 11),
				rawThread("T2", 12, { blocks: false }),
				rawThread("T3", 13, { author: "dkomeza" }),
			],
			BOT,
		);
		expect(threads.map((t) => [t.id, t.rootCommentId, t.blocks])).toEqual([
			["T1", 11, true],
			["T2", 12, false],
		]);
		expect(threads[0]?.comments[0]?.byUs).toBe(true);
	});

	it("counts a thread as settled only if the reviewer resolved it", () => {
		const threads = ownThreads(
			[
				rawThread("T1", 11, { resolved: true }),
				rawThread("T2", 12, { resolved: true, resolvedBy: "cycleiq-spoke" }),
			],
			BOT,
		);
		expect(threads.map((t) => [t.id, t.resolved, t.resolvedByOther])).toEqual([
			["T1", true, false],
			["T2", false, true],
		]);
	});

	it("skips threads whose author was deleted", () => {
		const t = rawThread("T1", 11);
		const ghost = {
			...t,
			comments: t.comments.map((c) => ({ ...c, author: null })),
		};
		expect(ownThreads([ghost, { ...t, comments: [] }], BOT)).toEqual([]);
	});

	it("treats a root comment without a mark as not blocking", () => {
		const t = rawThread("T1", 11);
		const plain = {
			...t,
			comments: t.comments.map((c) => ({ ...c, body: "plain" })),
		};
		expect(ownThreads([plain], BOT)[0]?.blocks).toBe(false);
	});
});

describe("sameLogin", () => {
	it("ignores the [bot] suffix", () => {
		expect(sameLogin("diffinitely[bot]", "diffinitely")).toBe(true);
		expect(sameLogin("diffinitely", "diffinitely-dev")).toBe(false);
	});
});
