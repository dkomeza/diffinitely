import { describe, expect, it } from "vitest";
import type { Job, Permission } from "../../src/events/index.ts";
import { type ConfigLookup, createIntake } from "../../src/github/index.ts";
import { silent } from "./fakes.ts";

const BOT = "diffinitely[bot]";

function prEvent(
	user: { login: string; type: string },
	extra: { action?: string; label?: { name: string } } = {},
) {
	return {
		action: extra.action ?? "opened",
		...(extra.label === undefined ? {} : { label: extra.label }),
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

function setup(
	opts: {
		permission?: Permission;
		config?: ConfigLookup;
		files?: string[];
	} = {},
) {
	const submitted: { job: Job; deliveryId: string }[] = [];
	const asked: string[] = [];
	const seen = new Set<string>();
	const intake = createIntake({
		botLogin: BOT,
		permissionOf: async (_repo, login) => {
			asked.push(`permission ${login}`);
			return opts.permission ?? "none";
		},
		configOf: async () => {
			asked.push("config");
			return opts.config ?? { kind: "none" };
		},
		filesOf: async () => {
			asked.push("files");
			return opts.files ?? [];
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
		const trusted = setup({
			config: {
				kind: "ok",
				path: ".diffinitely.yml",
				config: { trusted_bots: ["cycleiq-spoke"] },
			},
		});
		await trusted.intake({
			id: "d1",
			name: "pull_request",
			payload: prEvent(spoke),
		});
		expect(trusted.submitted).toHaveLength(1);
		expect(trusted.asked).toEqual(["config"]);

		const untrusted = setup({ permission: "admin" });
		await untrusted.intake({
			id: "d1",
			name: "pull_request",
			payload: prEvent(spoke),
		});
		expect(untrusted.submitted).toHaveLength(0);
	});

	it("skips labeled events that match no rule without queueing or superseding", async () => {
		const config: ConfigLookup = {
			kind: "ok",
			path: ".diffinitely.yml",
			config: {
				trusted_bots: ["cycleiq-spoke"],
				rules: [{ when: { label: "safety" }, effort: "max" }],
			},
		};
		const botRun = setup({ config });
		await botRun.intake({
			id: "d1",
			name: "pull_request",
			payload: prEvent(spoke, {
				action: "labeled",
				label: { name: "esc-app" },
			}),
		});
		expect(botRun.submitted).toHaveLength(0);
		// Reuses the config lookup from the trusted_bots check.
		expect(botRun.asked).toEqual(["config"]);

		await botRun.intake({
			id: "d2",
			name: "pull_request",
			payload: prEvent(spoke, {
				action: "labeled",
				label: { name: "safety" },
			}),
		});
		expect(botRun.submitted).toHaveLength(1);
		expect(botRun.asked).toEqual(["config", "config"]);

		const unavailable: ConfigLookup[] = [
			{ kind: "none" },
			{ kind: "invalid", path: ".diffinitely.yml", errors: ["bad"] },
		];
		for (const bad of unavailable) {
			const human = setup({ permission: "write", config: bad });
			await human.intake({
				id: "d3",
				name: "pull_request",
				payload: prEvent(person, {
					action: "labeled",
					label: { name: "safety" },
				}),
			});
			expect(human.submitted).toHaveLength(0);
		}
	});

	it("checks PR files for labeled events only when the label rule also filters on paths", async () => {
		const config: ConfigLookup = {
			kind: "ok",
			path: ".diffinitely.yml",
			config: {
				rules: [
					{ when: { label: "safety", paths: ["motor/**"] }, effort: "max" },
				],
			},
		};
		const miss = setup({
			permission: "write",
			config,
			files: ["docs/readme.md"],
		});
		await miss.intake({
			id: "d1",
			name: "pull_request",
			payload: prEvent(person, {
				action: "labeled",
				label: { name: "safety" },
			}),
		});
		expect(miss.submitted).toHaveLength(0);
		expect(miss.asked).toEqual(["permission dkomeza", "config", "files"]);

		const hit = setup({
			permission: "write",
			config,
			files: ["motor/foc.c"],
		});
		await hit.intake({
			id: "d2",
			name: "pull_request",
			payload: prEvent(person, {
				action: "labeled",
				label: { name: "safety" },
			}),
		});
		expect(hit.submitted).toHaveLength(1);
		expect(hit.asked).toEqual(["permission dkomeza", "config", "files"]);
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
			configOf: async () => ({ kind: "none" }),
			filesOf: async () => [],
			submit: () => 1,
			log: silent,
		});
		await expect(
			intake({ id: "d1", name: "pull_request", payload: prEvent(person) }),
		).rejects.toThrow("rate limited");
		expect(submitted).toHaveLength(0);
	});
});
