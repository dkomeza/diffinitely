import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/env.ts";

const valid = {
	GITHUB_APP_ID: "123456",
	GITHUB_PRIVATE_KEY:
		"-----BEGIN RSA PRIVATE KEY-----\\nabc\\n-----END RSA PRIVATE KEY-----",
	GITHUB_WEBHOOK_SECRET: "a-webhook-secret-of-some-length",
	CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-secret",
};

function errorsOf(source: Record<string, string | undefined>): string[] {
	const r = parseEnv(source);
	if (r.ok) throw new Error("expected errors");
	return r.errors;
}

describe("parseEnv", () => {
	it("applies defaults", () => {
		const r = parseEnv(valid);
		expect(r).toMatchObject({
			ok: true,
			env: {
				github: { appId: 123456 },
				host: "0.0.0.0",
				port: 3000,
				dataDir: "./data",
				logLevel: "info",
			},
		});
	});

	it("turns escaped newlines in an inline key into real ones", () => {
		const r = parseEnv(valid);
		expect(r.ok && r.env.github.privateKey).toEqual({
			pem: "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
		});
	});

	it("takes the key from a file instead", () => {
		const r = parseEnv({
			...valid,
			GITHUB_PRIVATE_KEY: undefined,
			GITHUB_PRIVATE_KEY_FILE: "/run/secrets/key.pem",
		});
		expect(r.ok && r.env.github.privateKey).toEqual({
			file: "/run/secrets/key.pem",
		});
	});

	it("rejects both key forms, and neither", () => {
		expect(errorsOf({ ...valid, GITHUB_PRIVATE_KEY_FILE: "/k.pem" })).toEqual([
			"GITHUB_PRIVATE_KEY: set exactly one of GITHUB_PRIVATE_KEY and GITHUB_PRIVATE_KEY_FILE",
		]);
		expect(errorsOf({ ...valid, GITHUB_PRIVATE_KEY: undefined })).toHaveLength(
			1,
		);
	});

	it("lists every missing variable", () => {
		const errors = errorsOf({});
		for (const name of [
			"GITHUB_APP_ID",
			"GITHUB_WEBHOOK_SECRET",
			"CLAUDE_CODE_OAUTH_TOKEN",
			"GITHUB_PRIVATE_KEY",
		]) {
			expect(errors.some((e) => e.startsWith(`${name}:`))).toBe(true);
		}
	});

	it("rejects bad values", () => {
		expect(errorsOf({ ...valid, GITHUB_APP_ID: "abc" })[0]).toMatch(
			/^GITHUB_APP_ID:/,
		);
		expect(errorsOf({ ...valid, PORT: "70000" })[0]).toMatch(/^PORT:/);
		expect(errorsOf({ ...valid, LOG_LEVEL: "loud" })[0]).toMatch(/^LOG_LEVEL:/);
		expect(errorsOf({ ...valid, GITHUB_WEBHOOK_SECRET: "short" })[0]).toMatch(
			/^GITHUB_WEBHOOK_SECRET:/,
		);
		expect(errorsOf({ ...valid, CLAUDE_CODE_OAUTH_TOKEN: "  " })[0]).toMatch(
			/^CLAUDE_CODE_OAUTH_TOKEN:/,
		);
	});

	it("never puts a value in an error message", () => {
		const secret = "sk-ant-oat01-do-not-print-me";
		const errors = errorsOf({
			...valid,
			GITHUB_APP_ID: secret,
			GITHUB_WEBHOOK_SECRET: secret.slice(0, 5),
		});
		expect(errors.join("\n")).not.toContain(secret.slice(0, 5));
	});
});
