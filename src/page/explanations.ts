import { z } from "zod";

/** A line of code Claude points to. `code` proves the line is the one it means. */
const placeSchema = z.object({
	path: z.string().min(1),
	line: z.int().min(1),
	/** The code on that line, copied exactly. */
	code: z.string().min(1),
	/** What happens there, in a few words. */
	note: z.string(),
	/** Lines to show around it. */
	before: z.int().min(0),
	after: z.int().min(0),
});
type Place = z.infer<typeof placeSchema>;

const explanationSchema = z.object({
	name: z.string().min(1),
	/** Set when the name means this only inside one file, such as a local helper. */
	onlyInFile: z.string().nullable(),
	/** Such as "function", "type", "constant" or "setting". */
	kind: z.string().min(1),
	status: z.enum(["new", "changed", "removed", "existing"]),
	does: z.string().min(1),
	/** Before and after, for changed names. */
	changed: z.string().nullable(),
	/** Null when neither the PR nor the code gives a reason. */
	why: z
		.object({ text: z.string().min(1), quote: z.string().min(1) })
		.nullable(),
	check: z.string().nullable(),
	usedAt: z.array(placeSchema),
	related: z.array(placeSchema),
});

export const pageOutputSchema = z.object({
	summary: z.string().min(1),
	explanations: z.array(explanationSchema),
});
export type PageOutput = z.infer<typeof pageOutputSchema>;
type Explanation = PageOutput["explanations"][number];

export type Snippet = {
	path: string;
	note: string;
	/** The line it is about, one of `lines`. */
	line: number;
	lines: { number: number; text: string }[];
};

export type Mention = { path: string; line: number; text: string };

/** An explanation whose code comes from the repository, not from Claude. */
export type Popup = Omit<Explanation, "usedAt" | "related"> & {
	usedAt: Snippet[];
	related: Snippet[];
	/** Every other line with this name, so a use Claude missed still shows. */
	otherMentions: Mention[];
};

export type Evidence = {
	/** The lines of a file at the PR's head, or undefined if there is none. */
	fileLines: (path: string) => readonly string[] | undefined;
	/** Every line in the repository that contains the name. */
	mentions: (name: string) => readonly Mention[];
	/** Texts a reason may quote: the PR, its review comments and the diff. */
	quotable: readonly string[];
};

export type CheckedPage = {
	popups: Popup[];
	/** Places Claude gave that aren't in the code. */
	droppedPlaces: number;
	/** Reasons whose quote wasn't found. */
	droppedReasons: number;
};

/** Fewer words than this could be found in any PR. */
const MIN_QUOTE_WORDS = 3;
const MAX_BEFORE = 6;
const MAX_AFTER = 14;

/** Every path Claude points to, for reading them before `checkOutput`. */
export function placePaths(output: PageOutput): string[] {
	const places = output.explanations.flatMap((e) => [
		...e.usedAt,
		...e.related,
	]);
	return [...new Set(places.map((p) => p.path))];
}

/**
 * Keeps only what the evidence supports: a place must exist in the code and a
 * reason must be a real quote. A name keeps its popup without them.
 */
export function checkOutput(
	output: PageOutput,
	evidence: Evidence,
): CheckedPage {
	let droppedPlaces = 0;
	let droppedReasons = 0;
	const code = placePaths(output).map(
		(path) => evidence.fileLines(path)?.join("\n") ?? "",
	);
	const quotable = [...evidence.quotable, ...code].map(plainWords);
	const snippets = (places: readonly Place[]) =>
		places.flatMap((place) => {
			const snippet = findSnippet(place, evidence.fileLines(place.path));
			if (snippet === undefined) droppedPlaces++;
			return snippet ?? [];
		});
	const popups = output.explanations.map((e): Popup => {
		const usedAt = snippets(e.usedAt);
		const related = snippets(e.related);
		const quote = plainWords(e.why?.quote ?? "");
		const quoted =
			quote.split(" ").length >= MIN_QUOTE_WORDS &&
			quotable.some((t) => t.includes(quote));
		if (e.why !== null && !quoted) droppedReasons++;
		const shown = [...usedAt, ...related];
		return {
			...e,
			why: quoted ? e.why : null,
			usedAt,
			related,
			otherMentions: evidence
				.mentions(e.name)
				.filter(
					(m) =>
						(e.onlyInFile === null || m.path === e.onlyInFile) &&
						!shown.some(
							(s) =>
								s.path === m.path && s.lines.some((l) => l.number === m.line),
						),
				),
		};
	});
	return { popups, droppedPlaces, droppedReasons };
}

/** The cited line, or the nearest one with the same code: line numbers slip, code doesn't. */
function findSnippet(
	place: Place,
	fileLines: readonly string[] | undefined,
): Snippet | undefined {
	const wanted = squash(place.code.trim().split("\n")[0] ?? "");
	if (fileLines === undefined || wanted === "") return undefined;
	let line: number | undefined;
	fileLines.forEach((text, i) => {
		if (!squash(text).includes(wanted)) return;
		const distance = Math.abs(i + 1 - place.line);
		if (line === undefined || distance < Math.abs(line - place.line))
			line = i + 1;
	});
	if (line === undefined) return undefined;
	const first = Math.max(1, line - Math.min(place.before, MAX_BEFORE));
	const last = line + Math.min(place.after, MAX_AFTER);
	return {
		path: place.path,
		note: place.note,
		line,
		lines: fileLines
			.slice(first - 1, last)
			.map((text, i) => ({ number: first + i, text })),
	};
}

function squash(text: string): string {
	return text.replace(/\s+/g, "");
}

/** Text without comment and diff markers, punctuation and case, for finding a quote. */
function plainWords(text: string): string {
	return (text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).join(" ");
}

/** The popup for a name in a file; one made for that file wins. */
export function popupFinder(
	popups: readonly Popup[],
): (name: string, path: string) => number | undefined {
	const inFile = new Map<string, number>();
	const anywhere = new Map<string, number>();
	popups.forEach((p, i) => {
		if (p.onlyInFile !== null) inFile.set(`${p.onlyInFile}\n${p.name}`, i);
		else if (!anywhere.has(p.name)) anywhere.set(p.name, i);
	});
	return (name, path) => inFile.get(`${path}\n${name}`) ?? anywhere.get(name);
}
