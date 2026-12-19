import { pino } from "pino";

export const silent = pino({ level: "silent" });

export type Reply = {
	status: number;
	json?: unknown;
	text?: string;
	headers?: Record<string, string>;
};

export type Call = {
	method: string;
	path: string;
	search: string;
	auth: string | null;
	accept: string | null;
	body: unknown;
};

/**
 * A `fetch` that answers from a table keyed "METHOD /path" and records calls.
 * A list of replies is used in order, one per call, the last one repeating.
 */
export function fakeFetch(routes: Record<string, Reply | Reply[]>) {
	const calls: Call[] = [];
	const used = new Map<string, number>();
	const fn = async (
		input: string | URL | Request,
		init?: RequestInit,
	): Promise<Response> => {
		const req = new Request(input, init);
		const url = new URL(req.url);
		// Octokit encodes "/" inside a path parameter; GitHub decodes it.
		const path = decodeURIComponent(url.pathname);
		const key = `${req.method} ${path}`;
		const text = await req.text();
		calls.push({
			method: req.method,
			path,
			search: url.search,
			auth: req.headers.get("authorization"),
			accept: req.headers.get("accept"),
			body: text === "" ? undefined : JSON.parse(text),
		});
		const entry = routes[key];
		let reply: Reply = { status: 404, json: { message: "Not Found" } };
		if (Array.isArray(entry)) {
			const n = used.get(key) ?? 0;
			used.set(key, n + 1);
			reply = entry[Math.min(n, entry.length - 1)] ?? reply;
		} else if (entry !== undefined) {
			reply = entry;
		}
		if (reply.text !== undefined)
			return new Response(reply.text, {
				status: reply.status,
				headers: { "content-type": "text/plain", ...reply.headers },
			});
		return new Response(JSON.stringify(reply.json ?? {}), {
			status: reply.status,
			headers: { "content-type": "application/json", ...reply.headers },
		});
	};
	return { fetch: fn as typeof fetch, calls };
}
