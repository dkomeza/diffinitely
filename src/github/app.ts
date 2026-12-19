import { readFile } from "node:fs/promises";
import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import type { Env } from "../env.ts";
import type { Logger } from "../log.ts";

export type { Octokit };

export type GitHubApp = {
	slug: string;
	/** The login the app posts as, `<slug>[bot]`. */
	botLogin: string;
	/** A client for one installation; it fetches and renews its own token. */
	installation(installationId: number): Octokit;
};

type Options = {
	log: Logger;
	/** Replaces `fetch`; tests use it so that nothing touches the network. */
	fetch?: typeof fetch;
};

/** Authenticates as the app and looks up its own slug. */
export async function createGitHubApp(
	settings: Env["github"],
	opts: Options,
): Promise<GitHubApp> {
	const privateKey =
		"pem" in settings.privateKey
			? settings.privateKey.pem
			: await readFile(settings.privateKey.file, "utf8");
	const base = {
		authStrategy: createAppAuth,
		log: octokitLog(opts.log),
		...(opts.fetch === undefined ? {} : { request: { fetch: opts.fetch } }),
	};
	const asApp = new Octokit({
		...base,
		auth: { appId: settings.appId, privateKey },
	});
	const { data } = await asApp.rest.apps.getAuthenticated();
	const slug = data?.slug;
	if (slug === undefined) throw new Error("GitHub returned no app slug");

	const clients = new Map<number, Octokit>();
	return {
		slug,
		botLogin: `${slug}[bot]`,
		installation(installationId) {
			let client = clients.get(installationId);
			if (client === undefined) {
				client = new Octokit({
					...base,
					auth: { appId: settings.appId, privateKey, installationId },
				});
				clients.set(installationId, client);
			}
			return client;
		},
	};
}

/** Octokit logs to the console by default; route it to pino instead. */
function octokitLog(log: Logger) {
	const child = log.child({ component: "octokit" });
	return {
		debug: (msg: string) => child.debug(msg),
		info: (msg: string) => child.debug(msg),
		warn: (msg: string) => child.warn(msg),
		error: (msg: string) => child.error(msg),
	};
}
