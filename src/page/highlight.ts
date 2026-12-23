const KEYWORDS = new Set(
	(
		"abstract as async auto await bool boolean break case catch char class const constexpr continue " +
		"def default defer delete do double elif else enum except export extends extern false final " +
		"finally float fn for from func function go if implements import in inline int interface let " +
		"long match mut namespace new nil None null number override package private protected pub " +
		"public raise readonly return self short signed sizeof static string struct super switch " +
		"template this throw true True False try type typedef typeof undefined union unsigned use " +
		"var virtual void volatile while with yield"
	).split(" "),
);

const HASH_COMMENTS =
	/\.(py|toml|ya?ml|sh|rb|mk|cfg|conf)$|(^|\/)(Makefile|Dockerfile)$/;
const PROSE = /\.(md|txt|rst)$/;

// \x60 is a backtick.
const STRING = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60`;
const WORD = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const SLASH_TOKENS = new RegExp(
	String.raw`(?<comment>\/\/.*|\/\*.*?(?:\*\/|$)|^\s*\*(?=[\s/]|$).*)|(?<string>${STRING})|(?<word>${WORD})`,
	"gu",
);
const HASH_TOKENS = new RegExp(
	`(?<comment>#.*)|(?<string>${STRING})|(?<word>${WORD})`,
	"gu",
);

export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

/**
 * One line of code as HTML, coloured by simple rules that suit most
 * languages. `popupFor` gives the popup of a name, if it has one; names in
 * comments and strings are left alone.
 */
export function highlight(
	text: string,
	path: string,
	popupFor: (name: string) => number | undefined = () => undefined,
): string {
	if (PROSE.test(path)) return escapeHtml(text);
	const tokens = HASH_COMMENTS.test(path) ? HASH_TOKENS : SLASH_TOKENS;
	let html = "";
	let end = 0;
	for (const m of text.matchAll(tokens)) {
		html += escapeHtml(text.slice(end, m.index));
		end = m.index + m[0].length;
		const token = escapeHtml(m[0]);
		const popup =
			m.groups?.word === undefined ? undefined : popupFor(m.groups.word);
		if (m.groups?.comment !== undefined)
			html += `<span class="comment">${token}</span>`;
		else if (m.groups?.string !== undefined)
			html += `<span class="string">${token}</span>`;
		else if (popup !== undefined)
			html += `<button class="name" data-popup="${popup}">${token}</button>`;
		else if (KEYWORDS.has(m[0]))
			html += `<span class="keyword">${token}</span>`;
		else html += token;
	}
	return html + escapeHtml(text.slice(end));
}
