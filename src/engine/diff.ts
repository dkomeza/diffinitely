/** New-side line number -> index of the hunk it is in, per file path. */
export type DiffLines = Map<string, Map<number, number>>;

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Lines of a unified diff (`git diff`) that GitHub accepts inline comments
 * on: added and context lines inside a hunk. With `addedOnly`, only added
 * lines, which is what a follow-up review counts as new code.
 */
export function commentableLines(
	diff: string,
	opts: { addedOnly?: boolean } = {},
): DiffLines {
	const result: DiffLines = new Map();
	let file: Map<number, number> | undefined;
	let line = 0;
	let hunk = -1;
	let inHunk = false;
	for (const raw of diff.split("\n")) {
		if (raw.startsWith("diff --git ")) {
			file = undefined;
			inHunk = false;
			continue;
		}
		if (!inHunk && raw.startsWith("--- ")) continue;
		if (raw.startsWith("+++ ") && !inHunk) {
			const target = raw.slice(4).trim();
			if (target === "/dev/null") {
				file = undefined;
			} else {
				const path = target.startsWith("b/") ? target.slice(2) : target;
				file = result.get(path) ?? new Map();
				result.set(path, file);
			}
			continue;
		}
		const m = HUNK.exec(raw);
		if (m?.[1] !== undefined) {
			line = Number(m[1]);
			hunk += 1;
			inHunk = true;
			continue;
		}
		if (!inHunk || file === undefined) continue;
		if (raw.startsWith("+") || raw.startsWith(" ")) {
			if (raw.startsWith("+") || !opts.addedOnly) file.set(line, hunk);
			line += 1;
		} else if (!raw.startsWith("-") && !raw.startsWith("\\")) {
			inHunk = false;
		}
	}
	return result;
}
