import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type Prompts = { review: string; reply: string; guide: string };

/** Reads the templates once at start, so a broken install fails early. */
export async function loadPrompts(dir: string): Promise<Prompts> {
	const read = (name: string) => readFile(join(dir, name), "utf8");
	const [review, reply, guide] = await Promise.all([
		read("review.md"),
		read("reply.md"),
		read("guide.md"),
	]);
	return { review, reply, guide };
}

/** Replaces each `{{KEY}}`; a key the template lacks is an error, to catch typos. */
export function fill(template: string, values: Record<string, string>): string {
	let out = template;
	for (const [key, value] of Object.entries(values)) {
		const token = `{{${key}}}`;
		if (!out.includes(token)) throw new Error(`template has no ${token}`);
		// A function replacement, so "$&" in the values stays literal.
		out = out.replaceAll(token, () => value);
	}
	return out;
}
