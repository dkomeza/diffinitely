import { pino } from "pino";
import type { LogLevel } from "./env.ts";

export type Logger = pino.Logger;

/**
 * JSON lines on stdout: one line per event and per job, never request bodies.
 * The redact paths are a second line of defence; secrets should not reach
 * the logger at all.
 */
export function createLogger(level: LogLevel): Logger {
	return pino({
		level,
		base: { service: "diffinitely" },
		redact: {
			paths: [
				"token",
				"*.token",
				"privateKey",
				"*.privateKey",
				"headers.authorization",
			],
			censor: "[redacted]",
		},
	});
}
