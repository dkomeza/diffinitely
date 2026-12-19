import type { DiffLines } from "./diff.ts";
import type { BlockOn, Finding, Severity } from "./output.ts";

/** A full review posts only this many nits; a follow-up posts none. */
export const MAX_NITS = 3;

export function blocks(severity: Severity, blockOn: BlockOn): boolean {
	return (
		severity === "blocking" ||
		(blockOn === "should-fix" && severity === "should-fix")
	);
}

/**
 * The scope rules that make reviews converge. A full review (`since`
 * undefined) keeps everything but the nits past MAX_NITS. A follow-up keeps
 * `blocking` findings anywhere, `should-fix` only on lines added since the
 * last review, and no nits.
 */
export function scopeFindings(
	findings: readonly Finding[],
	since: DiffLines | undefined,
): { kept: Finding[]; dropped: Finding[] } {
	const kept: Finding[] = [];
	const dropped: Finding[] = [];
	let nits = 0;
	for (const f of findings) {
		let ok: boolean;
		if (since === undefined) {
			ok = f.severity !== "nit" || nits < MAX_NITS;
			if (f.severity === "nit") nits += 1;
		} else if (f.severity === "blocking") {
			ok = true;
		} else if (f.severity === "should-fix") {
			ok = since.get(f.path)?.has(f.line) ?? false;
		} else {
			ok = false;
		}
		(ok ? kept : dropped).push(f);
	}
	return { kept, dropped };
}

/**
 * Splits findings into those GitHub takes as inline comments and those that
 * go into the review body. A range that leaves its hunk keeps only its last
 * line rather than moving to the body.
 */
export function placeFindings(
	findings: readonly Finding[],
	lines: DiffLines,
): { inline: Finding[]; outside: Finding[] } {
	const inline: Finding[] = [];
	const outside: Finding[] = [];
	for (const f of findings) {
		const hunks = lines.get(f.path);
		const hunk = hunks?.get(f.line);
		if (hunks === undefined || hunk === undefined) {
			outside.push(f);
			continue;
		}
		const { startLine, ...single } = f;
		const rangeOk =
			startLine === undefined ||
			(startLine < f.line && hunks.get(startLine) === hunk);
		inline.push(rangeOk ? f : single);
	}
	return { inline, outside };
}

export function countBySeverity(
	findings: readonly Finding[],
): Record<Severity, number> {
	const counts: Record<Severity, number> = {
		blocking: 0,
		"should-fix": 0,
		nit: 0,
	};
	for (const f of findings) counts[f.severity] += 1;
	return counts;
}
