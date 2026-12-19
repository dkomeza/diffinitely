import { describe, expect, it } from "vitest";
import { redact } from "../../src/engine/index.ts";

describe("redact", () => {
	it("removes given secrets and token shapes", () => {
		const text = `a sk-ant-oat01-abcdefghijklmnop b ghs_${"a".repeat(36)} c github_pat_${"b".repeat(30)} d secretvalue123 e -----BEGIN RSA PRIVATE KEY-----`;
		const out = redact(text, ["secretvalue123"]);
		for (const leak of [
			"sk-ant",
			"ghs_",
			"github_pat_",
			"secretvalue123",
			"PRIVATE KEY",
		]) {
			expect(out).not.toContain(leak);
		}
		expect(out).toContain("a [redacted] b");
	});

	it("leaves short secrets and ordinary text alone", () => {
		expect(redact("the ghost token", ["the", ""])).toBe("the ghost token");
	});
});

describe("redact private keys", () => {
	it("removes the whole PEM block, not just its first line", () => {
		const pem =
			"-----BEGIN RSA PRIVATE KEY-----\nMIIEsecretmaterial\n-----END RSA PRIVATE KEY-----";
		const out = redact(`before\n${pem}\nafter`, []);
		expect(out).toBe("before\n[redacted]\nafter");
	});

	it("removes everything after a BEGIN line with no END", () => {
		expect(redact("a -----BEGIN PRIVATE KEY-----\nMIIEsecret\nmore", [])).toBe(
			"a [redacted]",
		);
	});
});
