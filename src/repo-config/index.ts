/**
 * Per-repo configuration: `.diffinitely.yml` on the default branch. Pure:
 * the caller fetches the file and the instruction files it names.
 */

export { CONFIG_PATHS, type ParseResult, parseRepoConfig } from "./parse.ts";
export {
	type Caps,
	DEFAULTS,
	type Instructions,
	ignoredMatcher,
	labelTrigger,
	type ReviewSettings,
	resolveSettings,
	toInstructions,
} from "./resolve.ts";
export {
	EFFORTS,
	type Effort,
	type RepoConfig,
	type Rule,
	repoConfigSchema,
} from "./schema.ts";
