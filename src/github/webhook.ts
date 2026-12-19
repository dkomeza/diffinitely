import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import { verify } from "@octokit/webhooks-methods";
import type { Logger } from "../log.ts";

export type Delivery = { id: string; name: string; payload: unknown };

export const WEBHOOK_PATH = "/webhook";
/** GitHub caps webhook payloads at 25 MB. */
export const MAX_BODY_BYTES = 25 * 1024 * 1024;

type Options = {
	secret: string;
	log: Logger;
	/** Runs after the 202 is sent; GitHub gives up on a delivery after 10 s. */
	onDelivery: (delivery: Delivery) => Promise<void>;
	maxBodyBytes?: number;
};

/** `POST /webhook` for signed GitHub deliveries and `GET /healthz`. */
export function createWebhookServer(opts: Options): Server {
	return createServer((req, res) => {
		handle(req, res, opts).catch((err: unknown) => {
			opts.log.error({ err }, "webhook request failed");
			if (!res.headersSent) send(res, 500, "internal error");
		});
	});
}

async function handle(
	req: IncomingMessage,
	res: ServerResponse,
	opts: Options,
): Promise<void> {
	const path = new URL(req.url ?? "/", "http://localhost").pathname;
	if (path === "/healthz") {
		if (req.method === "GET" || req.method === "HEAD")
			return send(res, 200, "ok");
		return send(res, 405, "method not allowed");
	}
	if (path !== WEBHOOK_PATH) return send(res, 404, "not found");
	if (req.method !== "POST") return send(res, 405, "method not allowed");

	const body = await readBody(req, opts.maxBodyBytes ?? MAX_BODY_BYTES);
	if (body === undefined) {
		res.setHeader("connection", "close");
		return send(res, 413, "payload too large");
	}
	const signature = header(req, "x-hub-signature-256");
	if (
		signature === undefined ||
		!(await signedBy(opts.secret, body, signature))
	) {
		opts.log.warn("webhook with a missing or bad signature");
		return send(res, 401, "bad signature");
	}
	const name = header(req, "x-github-event");
	const id = header(req, "x-github-delivery");
	if (name === undefined || id === undefined)
		return send(res, 400, "missing event headers");
	let payload: unknown;
	try {
		payload = JSON.parse(body);
	} catch {
		return send(res, 400, "body is not JSON");
	}
	send(res, 202, "accepted");
	try {
		await opts.onDelivery({ id, name, payload });
	} catch (err) {
		opts.log.error({ err, delivery: id, event: name }, "delivery failed");
	}
}

async function signedBy(
	secret: string,
	body: string,
	signature: string,
): Promise<boolean> {
	try {
		return await verify(secret, body, signature);
	} catch {
		// A malformed signature header throws instead of returning false.
		return false;
	}
}

async function readBody(
	req: IncomingMessage,
	max: number,
): Promise<string | undefined> {
	if (Number(req.headers["content-length"] ?? 0) > max) return undefined;
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > max) return undefined;
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function header(req: IncomingMessage, name: string): string | undefined {
	const value = req.headers[name];
	return typeof value === "string" && value !== "" ? value : undefined;
}

function send(res: ServerResponse, status: number, text: string): void {
	res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
	res.end(text);
}
