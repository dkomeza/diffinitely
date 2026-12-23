import type { Permission, Repo } from "../events/index.ts";
import {
	CONFIG_PATHS,
	parseRepoConfig,
	type RepoConfig,
} from "../repo-config/index.ts";
import type { Octokit } from "./app.ts";

export type ConfigLookup =
	| { kind: "none" }
	| { kind: "ok"; path: string; config: RepoConfig }
	| { kind: "invalid"; path: string; errors: string[] };

function ownerAndName(repo: Pick<Repo, "fullName">): {
	owner: string;
	repo: string;
} {
	const [owner = "", name = ""] = repo.fullName.split("/");
	return { owner, repo: name };
}

function isNotFound(e: unknown): boolean {
	return (
		typeof e === "object" && e !== null && "status" in e && e.status === 404
	);
}

/** A file's text at `ref`, or undefined if there is no such file. */
export async function fetchText(
	octokit: Octokit,
	repo: Pick<Repo, "fullName">,
	path: string,
	ref: string,
): Promise<string | undefined> {
	try {
		const { data } = await octokit.rest.repos.getContent({
			...ownerAndName(repo),
			path,
			ref,
			mediaType: { format: "raw" },
		});
		// A directory comes back as a listing, not text.
		return typeof data === "string" ? data : undefined;
	} catch (e) {
		if (isNotFound(e)) return undefined;
		throw e;
	}
}

/** The repo's `.diffinitely.yml` from its default branch, first path that exists. */
export async function fetchRepoConfig(
	octokit: Octokit,
	repo: Pick<Repo, "fullName" | "defaultBranch">,
): Promise<ConfigLookup> {
	for (const path of CONFIG_PATHS) {
		const text = await fetchText(octokit, repo, path, repo.defaultBranch);
		if (text === undefined) continue;
		const parsed = parseRepoConfig(text);
		return parsed.ok
			? { kind: "ok", path, config: parsed.config }
			: { kind: "invalid", path, errors: parsed.errors };
	}
	return { kind: "none" };
}

/** What a user may do in the repo; "none" if they aren't a collaborator. */
export async function fetchPermission(
	octokit: Octokit,
	repo: Repo,
	login: string,
): Promise<Permission> {
	try {
		const { data } = await octokit.rest.repos.getCollaboratorPermissionLevel({
			...ownerAndName(repo),
			username: login,
		});
		return toPermission(data);
	} catch (e) {
		if (isNotFound(e)) return "none";
		throw e;
	}
}

type PermissionData = {
	permission: string;
	user: {
		permissions?: {
			admin: boolean;
			maintain?: boolean;
			push: boolean;
			triage?: boolean;
			pull: boolean;
		};
	} | null;
};

/**
 * The `permission` field folds maintain into write and triage into read,
 * so the flags decide when they are there.
 */
export function toPermission(data: PermissionData): Permission {
	const p = data.user?.permissions;
	if (p !== undefined) {
		if (p.admin) return "admin";
		if (p.maintain) return "maintain";
		if (p.push) return "write";
		if (p.triage) return "triage";
		if (p.pull) return "read";
		return "none";
	}
	switch (data.permission) {
		case "admin":
		case "write":
		case "read":
			return data.permission;
		default:
			return "none";
	}
}
