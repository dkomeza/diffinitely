import { Octokit } from "@octokit/rest";
import { describe, expect, it } from "vitest";
import {
	fetchPermission,
	fetchRepoConfig,
	fetchText,
	toPermission,
} from "../../src/github/index.ts";
import { fakeFetch, type Reply } from "./fakes.ts";

const repo = { fullName: "o/a", defaultBranch: "trunk", installationId: 1 };
const ROOT = "GET /repos/o/a/contents/.diffinitely.yml";
const NESTED = "GET /repos/o/a/contents/.github/diffinitely.yml";

function client(routes: Record<string, Reply>) {
	const f = fakeFetch(routes);
	return {
		octokit: new Octokit({ request: { fetch: f.fetch } }),
		calls: f.calls,
	};
}

describe("fetchRepoConfig", () => {
	it("is none when neither path exists", async () => {
		const { octokit, calls } = client({});
		expect(await fetchRepoConfig(octokit, repo)).toEqual({ kind: "none" });
		expect(calls.map((c) => c.path)).toEqual([
			"/repos/o/a/contents/.diffinitely.yml",
			"/repos/o/a/contents/.github/diffinitely.yml",
		]);
	});

	it("prefers the root file and reads it from the default branch", async () => {
		const f = fakeFetch({
			[ROOT]: { status: 200, text: "model: sonnet\n" },
			[NESTED]: { status: 200, text: "model: haiku\n" },
		});
		const urls: string[] = [];
		const octokit = new Octokit({
			request: {
				fetch: (input: string | URL | Request, init?: RequestInit) => {
					urls.push(new Request(input, init).url);
					return f.fetch(input, init);
				},
			},
		});
		expect(await fetchRepoConfig(octokit, repo)).toEqual({
			kind: "ok",
			path: ".diffinitely.yml",
			config: { model: "sonnet" },
		});
		expect(urls[0]).toContain("ref=trunk");
	});

	it("falls back to .github/diffinitely.yml", async () => {
		const { octokit } = client({
			[NESTED]: { status: 200, text: "enabled: false\n" },
		});
		expect(await fetchRepoConfig(octokit, repo)).toMatchObject({
			kind: "ok",
			path: ".github/diffinitely.yml",
			config: { enabled: false },
		});
	});

	it("reports an invalid file with its errors", async () => {
		const { octokit } = client({
			[ROOT]: { status: 200, text: "colour: red\n" },
		});
		const lookup = await fetchRepoConfig(octokit, repo);
		expect(lookup).toMatchObject({ kind: "invalid", path: ".diffinitely.yml" });
		expect(lookup.kind === "invalid" && lookup.errors[0]).toMatch(/colour/);
	});

	it("throws on a server error rather than treating it as no config", async () => {
		const { octokit } = client({
			[ROOT]: { status: 500, json: { message: "boom" } },
		});
		await expect(fetchRepoConfig(octokit, repo)).rejects.toMatchObject({
			status: 500,
		});
	});
});

describe("fetchText", () => {
	it("is undefined for a directory", async () => {
		const { octokit } = client({
			"GET /repos/o/a/contents/docs": { status: 200, json: [{ name: "a.md" }] },
		});
		expect(await fetchText(octokit, repo, "docs", "main")).toBeUndefined();
	});
});

describe("fetchPermission", () => {
	const PATH = "GET /repos/o/a/collaborators/someone/permission";

	it("reads the permission flags", async () => {
		const { octokit } = client({
			[PATH]: {
				status: 200,
				json: {
					permission: "write",
					role_name: "maintain",
					user: {
						permissions: {
							admin: false,
							maintain: true,
							push: true,
							triage: true,
							pull: true,
						},
					},
				},
			},
		});
		expect(await fetchPermission(octokit, repo, "someone")).toBe("maintain");
	});

	it("is none for someone who isn't a collaborator", async () => {
		const { octokit } = client({});
		expect(await fetchPermission(octokit, repo, "someone")).toBe("none");
	});

	it("throws on other errors", async () => {
		const { octokit } = client({
			[PATH]: { status: 403, json: { message: "no" } },
		});
		await expect(
			fetchPermission(octokit, repo, "someone"),
		).rejects.toMatchObject({
			status: 403,
		});
	});
});

describe("toPermission", () => {
	const flags = {
		admin: false,
		maintain: false,
		push: false,
		triage: false,
		pull: false,
	};

	it("takes the highest flag that is set", () => {
		expect(
			toPermission({
				permission: "admin",
				user: { permissions: { ...flags, admin: true } },
			}),
		).toBe("admin");
		expect(
			toPermission({
				permission: "write",
				user: { permissions: { ...flags, push: true, pull: true } },
			}),
		).toBe("write");
		expect(
			toPermission({
				permission: "read",
				user: { permissions: { ...flags, triage: true, pull: true } },
			}),
		).toBe("triage");
		expect(
			toPermission({
				permission: "read",
				user: { permissions: { ...flags, pull: true } },
			}),
		).toBe("read");
		expect(
			toPermission({ permission: "none", user: { permissions: flags } }),
		).toBe("none");
	});

	it("falls back to the permission field without flags", () => {
		expect(toPermission({ permission: "write", user: null })).toBe("write");
		expect(toPermission({ permission: "read", user: {} })).toBe("read");
		expect(toPermission({ permission: "weird", user: null })).toBe("none");
	});
});
