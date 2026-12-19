import { parseEnv } from "./env.ts";
import { createLogger } from "./log.ts";

const parsed = parseEnv(process.env);
if (!parsed.ok) {
	process.stderr.write(
		`diffinitely: invalid configuration\n  ${parsed.errors.join("\n  ")}\n`,
	);
	process.exit(1);
}
const { env } = parsed;
const log = createLogger(env.logLevel);

log.info({ host: env.host, port: env.port, dataDir: env.dataDir }, "starting");

// The webhook server and the scheduler are wired in here as they land.

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => {
		log.info({ signal }, "stopping");
		process.exit(0);
	});
}
