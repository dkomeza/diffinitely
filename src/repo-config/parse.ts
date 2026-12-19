import { isMap, LineCounter, parseDocument } from "yaml";
import { type RepoConfig, repoConfigSchema } from "./schema.ts";

/** Where the config is looked for on the default branch, in order. */
export const CONFIG_PATHS = [
	".diffinitely.yml",
	".github/diffinitely.yml",
] as const;

export type ParseResult =
	{ ok: true; config: RepoConfig } | { ok: false; errors: string[] };

/**
 * Parses a `.diffinitely.yml`. Errors carry the line and the setting, for
 * the comment that tells the PR why it wasn't reviewed. An empty file means
 * all defaults.
 */
export function parseRepoConfig(text: string): ParseResult {
	const lines = new LineCounter();
	const doc = parseDocument(text, {
		lineCounter: lines,
		prettyErrors: false,
		uniqueKeys: true,
	});
	if (doc.errors.length > 0) {
		return {
			ok: false,
			errors: doc.errors.map((e) => {
				const at =
					e.pos[0] === undefined
						? ""
						: `line ${lines.linePos(e.pos[0]).line}: `;
				return `${at}${e.message.split("\n")[0] ?? "invalid YAML"}`;
			}),
		};
	}
	if (doc.contents !== null && !isMap(doc.contents)) {
		return { ok: false, errors: ["the file must be a mapping of settings"] };
	}
	let value: unknown;
	try {
		// Aliases are resolved here, so an unknown or runaway alias throws.
		value = doc.toJS({ maxAliasCount: 100 }) ?? {};
	} catch (e) {
		return {
			ok: false,
			errors: [`invalid YAML: ${e instanceof Error ? e.message : String(e)}`],
		};
	}
	const parsed = repoConfigSchema.safeParse(value, { reportInput: false });
	if (parsed.success) return { ok: true, config: parsed.data };
	return {
		ok: false,
		errors: parsed.error.issues
			.map((issue) => {
				// An unknown key is reported on its parent; name the key itself.
				const keys =
					issue.code === "unrecognized_keys" ? issue.keys : [undefined];
				return keys
					.map((key) => {
						const path = key === undefined ? issue.path : [...issue.path, key];
						const node = doc.getIn(path, true) as
							| { range?: [number, number, number] }
							| undefined;
						const line = node?.range
							? `line ${lines.linePos(node.range[0]).line}: `
							: "";
						const name = path.length > 0 ? path.join(".") : "file";
						const message =
							key === undefined ? issue.message : "unknown setting";
						return `${line}${name}: ${message}`;
					})
					.join("\n");
			})
			.flatMap((s) => s.split("\n")),
	};
}
