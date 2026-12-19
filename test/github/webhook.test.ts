import type { AddressInfo } from "node:net";
import { sign } from "@octokit/webhooks-methods";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWebhookServer, type Delivery } from "../../src/github/index.ts";
import { silent } from "./fakes.ts";

const SECRET = "s".repeat(32);
let server: ReturnType<typeof createWebhookServer>;
let base: string;
let deliveries: Delivery[];
let onDelivery: (d: Delivery) => Promise<void>;

beforeEach(async () => {
	deliveries = [];
	onDelivery = async (d) => {
		deliveries.push(d);
	};
	server = createWebhookServer({
		secret: SECRET,
		log: silent,
		maxBodyBytes: 1024,
		onDelivery: (d) => onDelivery(d),
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
	await new Promise((resolve) => server.close(resolve));
});

async function post(
	body: string,
	headers: Record<string, string> = {},
): Promise<Response> {
	return fetch(`${base}/webhook`, {
		method: "POST",
		body,
		headers: {
			"x-hub-signature-256": await sign(SECRET, body),
			"x-github-event": "pull_request",
			"x-github-delivery": "d-1",
			...headers,
		},
	});
}

describe("webhook server", () => {
	it("accepts a signed delivery and hands it on", async () => {
		const res = await post('{"action":"opened"}');
		expect(res.status).toBe(202);
		await vi.waitFor(() => expect(deliveries).toHaveLength(1));
		expect(deliveries[0]).toEqual({
			id: "d-1",
			name: "pull_request",
			payload: { action: "opened" },
		});
	});

	it("answers 202 even when handling the delivery fails", async () => {
		onDelivery = async () => {
			throw new Error("GitHub is down");
		};
		expect((await post("{}")).status).toBe(202);
	});

	it("rejects a bad or missing signature", async () => {
		const forged = await post("{}", {
			"x-hub-signature-256": await sign("t".repeat(32), "{}"),
		});
		expect(forged.status).toBe(401);
		const malformed = await post("{}", { "x-hub-signature-256": "sha256=zz" });
		expect(malformed.status).toBe(401);
		const missing = await fetch(`${base}/webhook`, {
			method: "POST",
			body: "{}",
		});
		expect(missing.status).toBe(401);
		expect(deliveries).toHaveLength(0);
	});

	it("rejects a delivery without event headers or with a body that isn't JSON", async () => {
		expect((await post("{}", { "x-github-event": "" })).status).toBe(400);
		expect((await post("not json")).status).toBe(400);
		expect(deliveries).toHaveLength(0);
	});

	it("rejects a body over the limit", async () => {
		expect((await post("x".repeat(2048))).status).toBe(413);
	});

	it("serves /healthz and nothing else", async () => {
		const health = await fetch(`${base}/healthz`);
		expect(health.status).toBe(200);
		expect(await health.text()).toBe("ok");
		expect((await fetch(`${base}/healthz`, { method: "POST" })).status).toBe(
			405,
		);
		expect((await fetch(`${base}/webhook`)).status).toBe(405);
		expect((await fetch(`${base}/other`)).status).toBe(404);
	});
});
