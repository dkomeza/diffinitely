import { unquotePath } from "../engine/index.ts";

export type DiffLine = {
	kind: "added" | "removed" | "context";
	/** On the old side for a removed line, otherwise on the new side. */
	number: number;
	text: string;
};

/** `heading` is the enclosing function or section that git prints after `@@`. */
export type Hunk = { heading: string; lines: DiffLine[] };

/** `hunks` is empty for a binary file, a pure rename or a mode change. */
export type FileDiff = { path: string; hunks: Hunk[] };

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** The files of a unified diff (`git diff`), in order. */
export function parseDiff(diff: string): FileDiff[] {
	return diff
		.split(/^(?=diff --git )/m)
		.filter((section) => section.startsWith("diff --git "))
		.map(parseFile);
}

function parseFile(section: string): FileDiff {
	const lines = section.split("\n");
	const hunks: Hunk[] = [];
	const firstHunk = lines.findIndex((l) => HUNK.test(l));
	const header = firstHunk === -1 ? lines : lines.slice(0, firstHunk);
	// The counts in the hunk header say where it ends, so a removed line that
	// starts with "-- " can't be mistaken for a file header.
	let oldLeft = 0;
	let newLeft = 0;
	let oldNumber = 0;
	let newNumber = 0;
	for (const raw of firstHunk === -1 ? [] : lines.slice(firstHunk)) {
		const m = oldLeft + newLeft === 0 ? HUNK.exec(raw) : null;
		if (m !== null) {
			oldNumber = Number(m[1]);
			oldLeft = Number(m[2] ?? 1);
			newNumber = Number(m[3]);
			newLeft = Number(m[4] ?? 1);
			hunks.push({ heading: m[5] ?? "", lines: [] });
			continue;
		}
		const hunk = hunks.at(-1);
		if (hunk === undefined || oldLeft + newLeft === 0) continue;
		const text = raw.slice(1);
		if (raw.startsWith("+")) {
			hunk.lines.push({ kind: "added", number: newNumber++, text });
			newLeft--;
		} else if (raw.startsWith("-")) {
			hunk.lines.push({ kind: "removed", number: oldNumber++, text });
			oldLeft--;
		} else if (!raw.startsWith("\\")) {
			hunk.lines.push({ kind: "context", number: newNumber++, text });
			oldNumber++;
			oldLeft--;
			newLeft--;
		}
	}
	return { path: pathOf(header), hunks };
}

/** The new path, or the old one for a deleted file. */
function pathOf(header: readonly string[]): string {
	const after = (prefix: string) => {
		const line = header.find((l) => l.startsWith(prefix));
		if (line === undefined) return undefined;
		const path = unquotePath(line.slice(prefix.length).trim());
		return path === "/dev/null" ? undefined : path;
	};
	const side = after("+++ ") ?? after("--- ");
	if (side !== undefined) return side.replace(/^[ab]\//, "");
	const renamed = after("rename to ");
	if (renamed !== undefined) return renamed;
	// Binary and mode-only changes name the file only here, twice.
	const both = (header[0] ?? "").slice("diff --git ".length);
	const quoted = /^"(?:\\.|[^"\\])*"/.exec(both)?.[0];
	const first = quoted ?? both.slice(0, (both.length - 1) / 2);
	return unquotePath(first).replace(/^a\//, "");
}
