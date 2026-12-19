import { z } from "zod";

/** Service settings, read once at start from environment variables. */
export type Env = {
	github: {
		appId: number;
		/** Inline PEM text, or a path to read it from; exactly one is set. */
		privateKey: { pem: string } | { file: string };
		webhookSecret: string;
	};
	claudeOAuthToken: string;
	host: string;
	port: number;
	dataDir: string;
	logLevel: LogLevel;
};

export const LOG_LEVELS = [
	"fatal",
	"error",
	"warn",
	"info",
	"debug",
	"trace",
] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type EnvResult =
	{ ok: true; env: Env } | { ok: false; errors: string[] };

const nonEmpty = z.string().trim().min(1, "must not be empty");

const schema = z.object({
	GITHUB_APP_ID: z.coerce.number().int().positive(),
	GITHUB_PRIVATE_KEY: nonEmpty.optional(),
	GITHUB_PRIVATE_KEY_FILE: nonEmpty.optional(),
	GITHUB_WEBHOOK_SECRET: z.string().min(16, "must be at least 16 characters"),
	CLAUDE_CODE_OAUTH_TOKEN: nonEmpty,
	HOST: nonEmpty.default("0.0.0.0"),
	PORT: z.coerce.number().int().min(1).max(65535).default(3000),
	DATA_DIR: nonEmpty.default("./data"),
	LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
});

/**
 * Parses the settings from `source` (normally `process.env`). Error messages
 * name the variable and the problem, never the value, since most are secrets.
 */
export function parseEnv(
	source: Record<string, string | undefined>,
): EnvResult {
	const parsed = schema.safeParse(source, { reportInput: false });
	const errors = parsed.success
		? []
		: parsed.error.issues.map(
				(i) => `${i.path.join(".") || "env"}: ${i.message}`,
			);
	const keyForms = [
		source.GITHUB_PRIVATE_KEY,
		source.GITHUB_PRIVATE_KEY_FILE,
	].filter((v) => v !== undefined);
	if (keyForms.length !== 1) {
		errors.push(
			"GITHUB_PRIVATE_KEY: set exactly one of GITHUB_PRIVATE_KEY and GITHUB_PRIVATE_KEY_FILE",
		);
	}
	if (!parsed.success || errors.length > 0) {
		return { ok: false, errors };
	}
	const v = parsed.data;
	return {
		ok: true,
		env: {
			github: {
				appId: v.GITHUB_APP_ID,
				privateKey:
					v.GITHUB_PRIVATE_KEY !== undefined
						? { pem: v.GITHUB_PRIVATE_KEY.replaceAll("\\n", "\n") }
						: { file: v.GITHUB_PRIVATE_KEY_FILE ?? "" },
				webhookSecret: v.GITHUB_WEBHOOK_SECRET,
			},
			claudeOAuthToken: v.CLAUDE_CODE_OAUTH_TOKEN,
			host: v.HOST,
			port: v.PORT,
			dataDir: v.DATA_DIR,
			logLevel: v.LOG_LEVEL,
		},
	};
}
