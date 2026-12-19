import { pino } from "pino";

export const silent = pino({ level: "silent" });

export type Reply = { status: number; json?: unknown; text?: string };

export type Call = { method: string; path: string; auth: string | null };

/** A `fetch` that answers from a table keyed "METHOD /path" and records calls. */
export function fakeFetch(routes: Record<string, Reply>) {
	const calls: Call[] = [];
	const fn = async (
		input: string | URL | Request,
		init?: RequestInit,
	): Promise<Response> => {
		const req = new Request(input, init);
		const url = new URL(req.url);
		// Octokit encodes "/" inside a path parameter; GitHub decodes it.
		const path = decodeURIComponent(url.pathname);
		const key = `${req.method} ${path}`;
		calls.push({
			method: req.method,
			path,
			auth: req.headers.get("authorization"),
		});
		const reply = routes[key] ?? {
			status: 404,
			json: { message: "Not Found" },
		};
		if (reply.text !== undefined)
			return new Response(reply.text, {
				status: reply.status,
				headers: { "content-type": "text/plain" },
			});
		return new Response(JSON.stringify(reply.json ?? {}), {
			status: reply.status,
			headers: { "content-type": "application/json" },
		});
	};
	return { fetch: fn as typeof fetch, calls };
}
