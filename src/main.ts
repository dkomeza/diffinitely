import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner } from "./claude/index.ts";
import { parseEnv } from "./env.ts";
import {
	createGitHubApp,
	createIntake,
	createWebhookServer,
	fetchPermission,
	fetchRepoConfig,
	fetchText,
	PrClient,
} from "./github/index.ts";
import { createJobHandler, type JobDeps, loadPrompts } from "./jobs/index.ts";
import { createLogger } from "./log.ts";
import { JobStore, Scheduler } from "./queue/index.ts";
import { createWorkspace, sweepWorkspaces } from "./workspace/index.ts";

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

const app = await createGitHubApp(env.github, { log }).catch((err: unknown) => {
	log.fatal(
		{ err },
		"could not authenticate as the GitHub App; check GITHUB_APP_ID and the private key",
	);
	process.exit(1);
});
const prompts = await loadPrompts(
	fileURLToPath(new URL("../prompts", import.meta.url)),
);
await mkdir(env.dataDir, { recursive: true });
const store = new JobStore(join(env.dataDir, "jobs.db"));
const workRoot = join(env.dataDir, "work");
await sweepWorkspaces(workRoot);

// Redacted from everything posted, on top of the token and key patterns.
const secrets = [
	env.github.webhookSecret,
	env.claudeOAuthToken,
	...("pem" in env.github.privateKey ? [env.github.privateKey.pem] : []),
];

const client = (installationId: number) => app.installation(installationId);
const deps: JobDeps = {
	slug: app.slug,
	botLogin: app.botLogin,
	github: {
		pr: (repo, pr) =>
			new PrClient(client(repo.installationId), repo, pr, secrets),
		config: (repo) => fetchRepoConfig(client(repo.installationId), repo),
		text: (repo, path, ref) =>
			fetchText(client(repo.installationId), repo, path, ref),
		token: async (installationId) => {
			const auth = (await client(installationId).auth({
				type: "installation",
			})) as {
				token: string;
			};
			return auth.token;
		},
	},
	run: createRunner({ oauthToken: env.claudeOAuthToken, log }),
	workspace: (opts) => createWorkspace({ ...opts, root: workRoot }),
	prompts,
	log,
};

const scheduler = new Scheduler(store, createJobHandler(deps), { log });
scheduler.start();

const intake = createIntake({
	botLogin: app.botLogin,
	permissionOf: (repo, login) =>
		fetchPermission(client(repo.installationId), repo, login),
	trustedBotsOf: async (repo) => {
		const lookup = await fetchRepoConfig(client(repo.installationId), repo);
		return lookup.kind === "ok" ? (lookup.config.trusted_bots ?? []) : [];
	},
	submit: (job, deliveryId) => scheduler.submit(job, deliveryId),
	log,
});
const server = createWebhookServer({
	secret: env.github.webhookSecret,
	log,
	onDelivery: intake,
});
server.listen(env.port, env.host, () => {
	log.info({ app: app.slug, port: env.port }, "listening");
});

const DAY_MS = 24 * 60 * 60 * 1000;
const pruner = setInterval(() => {
	const removed = store.prune(Date.now() - 30 * DAY_MS);
	if (removed > 0) log.info({ removed }, "pruned finished jobs");
}, DAY_MS);
pruner.unref();

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => {
		if (stopping) return;
		stopping = true;
		log.info({ signal }, "stopping");
		clearInterval(pruner);
		server.close();
		// Running jobs are aborted and stay queued for the next start.
		scheduler
			.stop()
			.then(() => {
				store.close();
				process.exit(0);
			})
			.catch((err: unknown) => {
				log.error({ err }, "unclean stop");
				process.exit(1);
			});
	});
}
