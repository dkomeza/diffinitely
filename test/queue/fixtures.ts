import { pino } from "pino";
import type { Job } from "../../src/events/index.ts";

export const silent = pino({ level: "silent" });

export function review(repo = "o/a", pr = 1): Job {
	return {
		kind: "review",
		repo: { fullName: repo, defaultBranch: "main", installationId: 1 },
		pr,
		headSha: "h",
		scope: "full",
		trigger: "opened",
	};
}

export function reply(repo = "o/a", pr = 1): Job {
	return {
		kind: "reply",
		repo: { fullName: repo, defaultBranch: "main", installationId: 1 },
		pr,
		commentId: 2,
		threadRootId: 1,
	};
}
