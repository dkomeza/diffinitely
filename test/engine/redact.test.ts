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
