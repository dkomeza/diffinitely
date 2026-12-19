import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGitHubApp } from "../../src/github/index.ts";
import { fakeFetch, silent } from "./fakes.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function routes() {
	return {
		"GET /app": { status: 200, json: { slug: "diffinitely" } },
		"POST /app/installations/7/access_tokens": {
			status: 201,
			json: {
				token: "ghs_installation",
				expires_at: new Date(Date.now() + 3_600_000).toISOString(),
			},
		},
		"GET /repos/o/a": { status: 200, json: { full_name: "o/a" } },
	};
}

describe("createGitHubApp", () => {
	it("looks up its slug and authenticates installations with their own token", async () => {
		const f = fakeFetch(routes());
		const app = await createGitHubApp(
			{ appId: 1, privateKey: { pem }, webhookSecret: "x".repeat(16) },
			{ log: silent, fetch: f.fetch },
		);
		expect(app.slug).toBe("diffinitely");
		expect(app.botLogin).toBe("diffinitely[bot]");
		expect(f.calls[0]?.auth).toMatch(/^bearer /);

		const client = app.installation(7);
		expect(app.installation(7)).toBe(client);
		await client.request("GET /repos/{owner}/{repo}", {
			owner: "o",
			repo: "a",
		});
		await client.request("GET /repos/{owner}/{repo}", {
			owner: "o",
			repo: "a",
		});
		const repoCalls = f.calls.filter((c) => c.path === "/repos/o/a");
		expect(repoCalls.map((c) => c.auth)).toEqual([
			"token ghs_installation",
			"token ghs_installation",
		]);
		// The token is cached between requests.
		expect(
			f.calls.filter((c) => c.path.endsWith("/access_tokens")),
		).toHaveLength(1);
	});

	it("reads the private key from a file", async () => {
		const dir = mkdtempSync(join(tmpdir(), "diffinitely-"));
		try {
			const file = join(dir, "key.pem");
			writeFileSync(file, pem);
			const app = await createGitHubApp(
				{ appId: 1, privateKey: { file }, webhookSecret: "x".repeat(16) },
				{ log: silent, fetch: fakeFetch(routes()).fetch },
			);
			expect(app.slug).toBe("diffinitely");
		} finally {
			rmSync(dir, { recursive: true });
		}
	});

	it("fails when GitHub rejects the app", async () => {
		const f = fakeFetch({
			"GET /app": { status: 401, json: { message: "Bad credentials" } },
		});
		await expect(
			createGitHubApp(
				{ appId: 1, privateKey: { pem }, webhookSecret: "x".repeat(16) },
				{ log: silent, fetch: f.fetch },
			),
		).rejects.toMatchObject({ status: 401 });
	});
});
