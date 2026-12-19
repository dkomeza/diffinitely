import { readFindingMark } from "./markers.ts";

/** A review thread as GitHub returns it, reduced to what the engine reads. */
export type RawThread = {
	id: string;
	isResolved: boolean;
	isOutdated: boolean;
	path: string;
	line: number | null;
	resolvedBy: { login: string } | null;
	comments: {
		databaseId: number;
		author: { login: string } | null;
		body: string;
	}[];
};

/** A thread the reviewer started. */
export type Thread = {
	id: string;
	rootCommentId: number;
	path: string;
	line: number | null;
	outdated: boolean;
	/** Settled: resolved by the reviewer itself. */
	resolved: boolean;
	/** Resolved by someone else, which still counts as open. */
	resolvedByOther: boolean;
	blocks: boolean;
	comments: { author: string | null; body: string; byUs: boolean }[];
};

/** `name[bot]` (REST) and `name` (GraphQL) are the same account. */
export function sameLogin(a: string, b: string): boolean {
	return a.replace(/\[bot\]$/, "") === b.replace(/\[bot\]$/, "");
}

/**
 * The reviewer's own threads. Only a thread the reviewer resolved counts as
 * settled, so a finding can't be waved away by resolving it by hand.
 */
export function ownThreads(
	raw: readonly RawThread[],
	botLogin: string,
): Thread[] {
	const out: Thread[] = [];
	for (const t of raw) {
		const root = t.comments[0];
		if (root?.author == null || !sameLogin(root.author.login, botLogin)) {
			continue;
		}
		const byUs =
			t.resolvedBy !== null && sameLogin(t.resolvedBy.login, botLogin);
		out.push({
			id: t.id,
			rootCommentId: root.databaseId,
			path: t.path,
			line: t.line,
			outdated: t.isOutdated,
			resolved: t.isResolved && byUs,
			resolvedByOther: t.isResolved && !byUs,
			blocks: readFindingMark(root.body)?.blocks ?? false,
			comments: t.comments.map((c) => ({
				author: c.author?.login ?? null,
				body: c.body,
				byUs: c.author !== null && sameLogin(c.author.login, botLogin),
			})),
		});
	}
	return out;
}
