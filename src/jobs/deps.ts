import type { Runner } from "../claude/index.ts";
import type { Repo } from "../events/index.ts";
import type { ConfigLookup, PrClient } from "../github/index.ts";
import type { Logger } from "../log.ts";
import type { Workspace } from "../workspace/index.ts";
import type { Prompts } from "./prompts.ts";

/** What a job may call on one PR: `PrClient`'s methods, so tests can fake them. */
export type PrApi = { [K in keyof PrClient]: PrClient[K] };

/** Everything the jobs touch outside themselves; `main.ts` wires the real ones. */
export type JobDeps = {
	slug: string;
	botLogin: string;
	github: {
		pr(repo: Repo, pr: number): PrApi;
		config(repo: Repo): Promise<ConfigLookup>;
		text(repo: Repo, path: string, ref: string): Promise<string | undefined>;
		/** An installation token, for git only. */
		token(installationId: number): Promise<string>;
	};
	run: Runner;
	workspace(opts: {
		jobId: number;
		repo: string;
		sha: string;
		token: string;
		signal: AbortSignal;
	}): Promise<Workspace>;
	prompts: Prompts;
	log: Logger;
};

export type JobContext = { jobId: number; signal: AbortSignal };
