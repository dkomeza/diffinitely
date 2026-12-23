import type { PageOutput } from "../../src/page/index.ts";

type Explanation = PageOutput["explanations"][number];

export function place(over: Partial<Explanation["usedAt"][number]> = {}) {
	return {
		path: "app.c",
		line: 2,
		code: "walk();",
		note: "each tick",
		before: 1,
		after: 1,
		...over,
	};
}

export function explanation(over: Partial<Explanation> = {}): Explanation {
	return {
		name: "walk",
		onlyInFile: null,
		kind: "function",
		status: "new",
		does: "Walks.",
		changed: null,
		why: null,
		check: null,
		usedAt: [],
		related: [],
		...over,
	};
}
