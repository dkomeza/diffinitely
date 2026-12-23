import type { DiffLine, FileDiff } from "./diff.ts";
import {
	type CheckedPage,
	type Popup,
	popupFinder,
	type Snippet,
} from "./explanations.ts";
import { escapeHtml, highlight } from "./highlight.ts";

export type PageInput = {
	pr: { repo: string; number: number; title: string; headSha: string };
	summary: string;
	files: readonly FileDiff[];
	/** Changed files the repo's config ignores; the page only names them. */
	ignoredPaths: readonly string[];
	checked: CheckedPage;
	assets: { css: string; js: string };
};

/** Read last if at all, so they start folded. */
const FOLDED =
	/(^|\/)(tests?|__tests__|docs?)\/|[._](test|spec)\.\w+$|\.(md|txt|lock)$|-lock\.\w+$/;
const MAX_MENTIONS = 40;
const LINE_CLASS = { added: "added", removed: "removed", context: "" } as const;

/**
 * The whole page as one HTML file that loads nothing. All text comes from
 * the PR or from Claude, so everything is escaped here.
 */
export function renderPage(page: PageInput): string {
	const { pr, checked } = page;
	const title = escapeHtml(pr.title);
	const url = `https://github.com/${escapeHtml(pr.repo)}/pull/${pr.number}`;
	const popupFor = popupFinder(checked.popups);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${title}</title>
<style>${page.assets.css}</style>
</head>
<body>
<h1>${title}</h1>
<p>${prose(page.summary)}</p>
<p><a href="${url}">${escapeHtml(pr.repo)} #${pr.number}</a> at <code>${escapeHtml(pr.headSha.slice(0, 8))}</code></p>
<p><strong>Point at a dotted name to see what it does and who uses it.</strong> Click to keep the popup open. Esc closes it.</p>
<p class="quiet">Claude wrote the explanations, so they can be wrong. The code in them comes from the repository.${droppedNote(checked)}</p>
<main>
${page.files.map((f) => renderFile(f, (name) => popupFor(name, f.path))).join("\n")}
</main>
${page.ignoredPaths.length === 0 ? "" : `<p class="quiet">Not shown, because the repository's config ignores them: ${page.ignoredPaths.map(escapeHtml).join(", ")}</p>`}
<div id="popup" role="dialog" aria-label="Explanation" hidden></div>
${checked.popups.map((p, i) => `<template id="popup-${i}">${renderPopup(p)}</template>`).join("\n")}
<script>${page.assets.js}</script>
</body>
</html>
`;
}

function droppedNote({ droppedPlaces, droppedReasons }: CheckedPage): string {
	const parts = [
		...(droppedPlaces > 0
			? [`${droppedPlaces} code reference(s) that don't match the code`]
			: []),
		...(droppedReasons > 0
			? [`${droppedReasons} reason(s) without a real quote`]
			: []),
	];
	return parts.length === 0 ? "" : ` Left out: ${parts.join(" and ")}.`;
}

function renderFile(
	file: FileDiff,
	popupFor: (name: string) => number | undefined,
): string {
	const lines = file.hunks.flatMap((h) => h.lines);
	const count = (kind: DiffLine["kind"]) =>
		lines.filter((l) => l.kind === kind).length;
	const row = (kind: string, number: number | "", text: string) =>
		`<div class="line ${kind}"><span class="number">${number}</span><code>${highlight(text, file.path, popupFor)}</code></div>`;
	const body = file.hunks
		.map(
			(h) =>
				row("heading", "", h.heading) +
				h.lines.map((l) => row(LINE_CLASS[l.kind], l.number, l.text)).join(""),
		)
		.join("");
	return `<details class="file"${FOLDED.test(file.path) ? "" : " open"}><summary><span>${escapeHtml(file.path)}</span><span class="plus">+${count("added")}</span><span class="minus">−${count("removed")}</span></summary>${body === "" ? '<p class="quiet">No text changes.</p>' : body}</details>`;
}

/** Text with `code` in backticks, as Claude and PR authors write it. */
function prose(text: string): string {
	return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
}

/** A quote from a comment that spans lines carries their `//` or `*`. */
function withoutCommentMarks(quote: string): string {
	return quote.replace(
		/^\s*(\/\/|\/?\*+|#+)\s*|\s*\n\s*(\/\/|\*+|#+)?\s*/g,
		" ",
	);
}

const STATUS = {
	new: "New",
	changed: "Changed",
	removed: "Removed",
	existing: "Existing",
} as const;

function renderPopup(p: Popup): string {
	const noReason = p.status === "existing" ? null : "Not stated in the PR.";
	const why =
		p.why === null
			? noReason && escapeHtml(noReason)
			: `${prose(p.why.text)} <q>${prose(withoutCommentMarks(p.why.quote))}</q>`;
	const field = (label: string, html: string | null, kind = "") =>
		html === null || html === ""
			? ""
			: `<section class="${kind}"><h3>${label}</h3>${html}</section>`;
	const text = (value: string | null) => value && prose(value);
	return [
		`<header><h2>${escapeHtml(p.name)}</h2><span class="quiet">${STATUS[p.status]} ${escapeHtml(p.kind)}</span></header>`,
		field("What it does", text(p.does)),
		field("What changed", text(p.changed)),
		field("Why", why),
		field("Worth checking", text(p.check), "check"),
		field(
			"Where it's used",
			p.usedAt.map((s, i) => renderSnippet(s, i === 0)).join(""),
		),
		field(
			"Related code",
			p.related
				.map((s, i) => renderSnippet(s, i === 0 && p.usedAt.length === 0))
				.join(""),
		),
		renderMentions(p),
	].join("");
}

function renderSnippet(s: Snippet, open: boolean): string {
	const indentOf = (text: string) => text.length - text.trimStart().length;
	// Preprocessor lines start at the margin whatever surrounds them.
	const indent = Math.min(
		...s.lines
			.filter((l) => l.text.trim() !== "" && !l.text.startsWith("#"))
			.map((l) => indentOf(l.text)),
	);
	return `<details${open ? " open" : ""}><summary><span>${escapeHtml(s.note || "This line")}</span><span class="place">${escapeHtml(s.path)}:${s.line}</span></summary><div class="snippet">${s.lines
		.map(
			(l) =>
				`<div class="line${l.number === s.line ? " cited" : ""}"><span class="number">${l.number}</span><code>${highlight(l.text.slice(Math.min(indent, indentOf(l.text))), s.path)}</code></div>`,
		)
		.join("")}</div></details>`;
}

/** Found by searching for the name, so these may be something else with the same name. */
function renderMentions({ otherMentions: all }: Popup): string {
	if (all.length === 0) return "";
	const more = all.length - MAX_MENTIONS;
	return `<details class="mentions"><summary><span>Other lines with this name (${all.length})</span></summary>${all
		.slice(0, MAX_MENTIONS)
		.map(
			(m) =>
				`<div class="mention"><span class="place">${escapeHtml(m.path)}:${m.line}</span><code>${highlight(m.text.trim(), m.path)}</code></div>`,
		)
		.join(
			"",
		)}${more > 0 ? `<p class="quiet">And ${more} more.</p>` : ""}</details>`;
}
