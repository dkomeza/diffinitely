/** The PR reading page: a PR's diff and checked explanations of its names. Pure. */

export { type FileDiff, parseDiff } from "./diff.ts";
export {
	checkOutput,
	type Mention,
	type PageOutput,
	pageOutputSchema,
	placePaths,
} from "./explanations.ts";
