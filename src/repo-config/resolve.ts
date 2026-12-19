import picomatch from "picomatch";
import type { BlockOn } from "../engine/index.ts";
import type { Effort, RepoConfig, Rule } from "./schema.ts";

export const DEFAULTS = {
	model: "opus",
	effort: "medium",
	blockOn: "blocking",
	caps: { turns: 80, minutes: 30 },
} as const satisfies {
	model: string;
	effort: Effort;
	blockOn: BlockOn;
	caps: Caps;
};

export type Caps = { turns: number; minutes: number };

/** Instructions are a repo file when they look like one path, else inline text. */
export type Instructions = { file: string } | { text: string };

/** What one review of one PR runs with. */
export type ReviewSettings = {
	enabled: boolean;
	/** Top level first, then matching rules in file order. */
	instructions: Instructions[];
	blockOn: BlockOn;
	model: string;
	effort: Effort;
	caps: Caps;
	context: string[];
	ignore: string[];
	trustedBots: string[];
	/** Indexes of the rules that matched, for the log. */
	matchedRules: number[];
};

const EFFORT_ORDER: readonly Effort[] = [
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

export function toInstructions(value: string): Instructions {
	const v = value.trim();
	return /^[^\s]+\.(md|txt)$/.test(v)
		? { file: v.replace(/^\.\//, "") }
		: { text: v };
}

function matches(
	rule: Rule,
	labels: readonly string[],
	changedPaths: readonly string[],
): boolean {
	const { label, paths } = rule.when;
	if (label !== undefined && !labels.includes(label)) return false;
	if (paths !== undefined) {
		const isMatch = picomatch(paths, { dot: true });
		if (!changedPaths.some((p) => isMatch(p))) return false;
	}
	return true;
}

/**
 * Settings for a PR with these labels and changed paths. Matching rules add
 * their instructions; for the rest the strictest wins: `should-fix` over
 * `blocking`, the higher effort, the larger cap. The model comes from the
 * last matching rule that sets one.
 */
export function resolveSettings(
	config: RepoConfig,
	pr: { labels: readonly string[]; changedPaths: readonly string[] },
): ReviewSettings {
	const settings: ReviewSettings = {
		enabled: config.enabled ?? true,
		instructions:
			config.instructions === undefined
				? []
				: [toInstructions(config.instructions)],
		blockOn: config.block_on ?? DEFAULTS.blockOn,
		model: config.model ?? DEFAULTS.model,
		effort: config.effort ?? DEFAULTS.effort,
		caps: {
			turns: config.caps?.turns ?? DEFAULTS.caps.turns,
			minutes: config.caps?.minutes ?? DEFAULTS.caps.minutes,
		},
		context: config.context ?? [],
		ignore: config.ignore ?? [],
		trustedBots: config.trusted_bots ?? [],
		matchedRules: [],
	};
	(config.rules ?? []).forEach((rule, i) => {
		if (!matches(rule, pr.labels, pr.changedPaths)) return;
		settings.matchedRules.push(i);
		if (rule.instructions !== undefined)
			settings.instructions.push(toInstructions(rule.instructions));
		if (rule.block_on === "should-fix") settings.blockOn = "should-fix";
		if (rule.model !== undefined) settings.model = rule.model;
		if (
			rule.effort !== undefined &&
			EFFORT_ORDER.indexOf(rule.effort) > EFFORT_ORDER.indexOf(settings.effort)
		) {
			settings.effort = rule.effort;
		}
		settings.caps = {
			turns: Math.max(settings.caps.turns, rule.caps?.turns ?? 0),
			minutes: Math.max(settings.caps.minutes, rule.caps?.minutes ?? 0),
		};
	});
	return settings;
}

/** Whether a changed path is left out of the reviewed diff. */
export function ignoredMatcher(
	ignore: readonly string[],
): (path: string) => boolean {
	if (ignore.length === 0) return () => false;
	return picomatch([...ignore], { dot: true });
}

/**
 * Whether adding `label` matches a rule in `config`:
 * - `"no"`: reviews are off, or no rule names this label.
 * - `"yes"`: a rule matches this label (without needing paths, or with `changedPaths`).
 * - `"paths"`: only rules that also filter on `paths` name this label; call
 *   again with the PR's changed paths to decide.
 */
export function labelTrigger(
	config: RepoConfig,
	label: string,
	changedPaths?: readonly string[],
): "yes" | "no" | "paths" {
	if (config.enabled === false) return "no";
	const rules = (config.rules ?? []).filter((r) => r.when.label === label);
	if (rules.length === 0) return "no";
	if (rules.some((r) => r.when.paths === undefined)) return "yes";
	if (changedPaths === undefined) return "paths";
	return rules.some((r) => matches(r, [label], changedPaths)) ? "yes" : "no";
}
