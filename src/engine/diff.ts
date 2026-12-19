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
			const target = unquotePath(raw.slice(4).trim());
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

const ESCAPES: Record<string, number> = {
	a: 7,
	b: 8,
	t: 9,
	n: 10,
	v: 11,
	f: 12,
	r: 13,
	'"': 34,
	"\\": 92,
};

/**
 * Git quotes a path with special or non-ASCII characters
 * (`"b/caf\303\251.ts"`): C escapes, with octal for each UTF-8 byte.
 */
export function unquotePath(path: string): string {
	if (!(path.startsWith('"') && path.endsWith('"') && path.length >= 2)) {
		return path;
	}
	const bytes: number[] = [];
	const encoder = new TextEncoder();
	const escapes = /\\([0-7]{3}|[\s\S])/g;
	const inner = path.slice(1, -1);
	let last = 0;
	for (const m of inner.matchAll(escapes)) {
		bytes.push(...encoder.encode(inner.slice(last, m.index)));
		const e = m[1] ?? "";
		bytes.push(
			e.length === 3 ? Number.parseInt(e, 8) : (ESCAPES[e] ?? e.charCodeAt(0)),
		);
		last = m.index + m[0].length;
	}
	bytes.push(...encoder.encode(inner.slice(last)));
	return new TextDecoder().decode(new Uint8Array(bytes));
}

/**
 * The diff without the files `keep` rejects. A file is kept if either of
 * its names is: a rename into an ignored path still shows where it came from.
 */
export function filterDiff(
	diff: string,
	keep: (path: string) => boolean,
): string {
	const sections = diff.split(/^(?=diff --git )/m);
	return sections
		.filter((section) => {
			if (!section.startsWith("diff --git ")) return true;
			const paths = sectionPaths(section);
			return paths.length === 0 || paths.some(keep);
		})
		.join("");
}

function sectionPaths(section: string): string[] {
	const paths: string[] = [];
	for (const line of section.split("\n")) {
		if (HUNK.test(line)) break;
		const m = /^(?:---|\+\+\+) (.*)$/.exec(line);
		if (m?.[1] === undefined) continue;
		const target = unquotePath(m[1].trim());
		if (target !== "/dev/null") paths.push(target.replace(/^[ab]\//, ""));
	}
	if (paths.length === 0) {
		// Binary and mode-only changes have no ---/+++ lines.
		const header = /^diff --git a\/.* b\/(.*)$/m.exec(section);
		if (header?.[1] !== undefined) paths.push(header[1]);
	}
	return paths;
}
