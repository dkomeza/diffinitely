import { z } from "zod";

/**
 * `.diffinitely.yml`. Strict: an unknown key is an error, so a typo can't
 * silently drop a setting.
 */

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/** A model alias (`opus`, `sonnet`, `haiku`) or a full model id. */
const model = z
	.string()
	.regex(
		/^(opus|sonnet|haiku|claude-[a-z0-9.-]+)$/,
		"must be opus, sonnet, haiku or a claude-... model id",
	);

const caps = z.strictObject({
	turns: z.int().min(1).max(500).optional(),
	minutes: z.int().min(1).max(120).optional(),
});

const nonEmpty = z.string().trim().min(1, "must not be empty");

/** Settings a rule may change. */
const ruleSettings = {
	instructions: nonEmpty.optional(),
	block_on: z.enum(["blocking", "should-fix"]).optional(),
	model: model.optional(),
	effort: z.enum(EFFORTS).optional(),
	caps: caps.optional(),
};

const when = z
	.strictObject({
		label: nonEmpty.optional(),
		paths: z.array(nonEmpty).min(1).optional(),
	})
	.refine((w) => w.label !== undefined || w.paths !== undefined, {
		message: "needs a label or paths",
	});

export const repoConfigSchema = z.strictObject({
	enabled: z.boolean().optional(),
	...ruleSettings,
	context: z.array(nonEmpty).optional(),
	ignore: z.array(nonEmpty).optional(),
	trusted_bots: z.array(nonEmpty).optional(),
	rules: z.array(z.strictObject({ when, ...ruleSettings })).optional(),
});

export type RepoConfig = z.infer<typeof repoConfigSchema>;
export type Rule = NonNullable<RepoConfig["rules"]>[number];
