import { describe, expect, it } from "vitest";
import type { Job, Permission } from "../../src/events/index.ts";
import { createIntake } from "../../src/github/index.ts";
import { silent } from "./fakes.ts";

const BOT = "diffinitely[bot]";

function prEvent(user: { login: string; type: string }) {
	return {
		action: "opened",
		pull_request: {
			number: 5,
			draft: false,
			state: "open",
			user,
			head: { sha: "h".repeat(40), repo: { full_name: "o/a" } },
			base: { repo: { full_name: "o/a" } },
		},
		repository: { full_name: "o/a", default_branch: "main" },
		installation: { id: 1 },
		sender: user,
	};
}

function setup(opts: { permission?: Permission; trustedBots?: string[] } = {}) {
	const submitted: { job: Job; deliveryId: string }[] = [];
	const asked: string[] = [];
	const seen = new Set<string>();
	const intake = createIntake({
		botLogin: BOT,
		permissionOf: async (_repo, login) => {
			asked.push(`permission ${login}`);
			return opts.permission ?? "none";
		},
		trustedBotsOf: async () => {
			asked.push("trusted bots");
			return opts.trustedBots ?? [];
		},
		submit: (job, deliveryId) => {
			if (seen.has(deliveryId)) return undefined;
			seen.add(deliveryId);
			submitted.push({ job, deliveryId });
			return submitted.length;
		},
		log: silent,
	});
	return { intake, submitted, asked };
}

const person = { login: "dkomeza", type: "User" };
const spoke = { login: "cycleiq-spoke[bot]", type: "Bot" };

describe("createIntake", () => {
	it("queues a job for someone with write access, once per delivery", async () => {
		const { intake, submitted, asked } = setup({ permission: "write" });
		await intake({ id: "d1", name: "pull_request", payload: prEvent(person) });
		await intake({ id: "d1", name: "pull_request", payload: prEvent(person) });
		expect(asked).toEqual(["permission dkomeza", "permission dkomeza"]);
		expect(submitted).toHaveLength(1);
		expect(submitted[0]).toMatchObject({
			deliveryId: "d1",
			job: { kind: "review", pr: 5 },
		});
	});

	it("ignores people without write access", async () => {
		for (const permission of ["triage", "read", "none"] as const) {
			const { intake, submitted } = setup({ permission });
			await intake({
				id: "d1",
				name: "pull_request",
				payload: prEvent(person),
			});
			expect(submitted).toHaveLength(0);
		}
	});

	it("acts for a bot only when the repo trusts it, without asking its permission", async () => {
		const trusted = setup({ trustedBots: ["cycleiq-spoke"] });
		await trusted.intake({
			id: "d1",
			name: "pull_request",
			payload: prEvent(spoke),
		});
		expect(trusted.submitted).toHaveLength(1);
		expect(trusted.asked).toEqual(["trusted bots"]);

		const untrusted = setup({ permission: "admin" });
		await untrusted.intake({
			id: "d1",
			name: "pull_request",
			payload: prEvent(spoke),
		});
		expect(untrusted.submitted).toHaveLength(0);
	});

	it("skips events that route to nothing without any API call", async () => {
		const { intake, submitted, asked } = setup({ permission: "admin" });
		await intake({ id: "d1", name: "push", payload: {} });
		await intake({
			id: "d2",
			name: "pull_request",
			payload: { nonsense: true },
		});
		expect(submitted).toHaveLength(0);
		expect(asked).toEqual([]);
	});

	it("lets a failed permission lookup propagate, queueing nothing", async () => {
		const { submitted } = setup();
		const intake = createIntake({
			botLogin: BOT,
			permissionOf: async () => {
				throw new Error("rate limited");
			},
			trustedBotsOf: async () => [],
			submit: () => 1,
			log: silent,
		});
		await expect(
			intake({ id: "d1", name: "pull_request", payload: prEvent(person) }),
		).rejects.toThrow("rate limited");
		expect(submitted).toHaveLength(0);
	});
});
