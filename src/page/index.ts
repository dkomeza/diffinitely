/** The PR reading page: a diff whose names open explanations. Pure. */

export { type FileDiff, parseDiff } from "./diff.ts";
export {
	checkOutput,
	type Mention,
	type PageOutput,
	pageOutputSchema,
	placePaths,
} from "./explanations.ts";
export { type PageInput, renderPage } from "./render.ts";
