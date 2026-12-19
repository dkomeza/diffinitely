import { z } from "zod";

/**
 * What Claude returns, validated before anything is posted. The JSON schema
 * for the SDK's structured output is generated from these.
 */

export const SEVERITIES = ["blocking", "should-fix", "nit"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const CATEGORIES = ["bug", "safety", "quality", "perf"] as const;
export type Category = (typeof CATEGORIES)[number];

/** The lowest severity that blocks approval, set per repo or rule. */
export type BlockOn = Exclude<Severity, "nit">;

export const findingSchema = z.object({
	path: z.string().min(1),
	/** Line in the new file (the `+` side of the diff). */
	line: z.int().min(1),
	/** Only for a multi-line range; must be before `line` in the same hunk. */
	startLine: z.int().min(1).optional(),
	category: z.enum(CATEGORIES),
	severity: z.enum(SEVERITIES),
	confidence: z.enum(["high", "uncertain"]),
	title: z.string().min(1),
	body: z.string(),
});
export type Finding = z.infer<typeof findingSchema>;

export const reviewOutputSchema = z.object({
	summary: z.string(),
	agentNotes: z.string(),
	findings: z.array(findingSchema),
	resolvedThreads: z.array(
		z.object({ threadId: z.string().min(1), reason: z.string() }),
	),
	verdict: z.enum(["approve", "request_changes"]),
	verdictReason: z.string(),
	generalConcern: z.boolean(),
});
export type ReviewOutput = z.infer<typeof reviewOutputSchema>;

export const replyOutputSchema = z.object({
	reply: z.string().min(1),
	/** Only meaningful in an inline thread. */
	resolve: z.boolean(),
});
export type ReplyOutput = z.infer<typeof replyOutputSchema>;
