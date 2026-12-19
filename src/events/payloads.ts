import { z } from "zod";

/**
 * The parts of GitHub webhook payloads the router reads. Only these fields
 * are validated; GitHub sends many more.
 */

const user = z.object({
	login: z.string(),
	type: z.string(),
});

const repository = z.object({
	full_name: z.string(),
	default_branch: z.string(),
});

const installation = z.object({ id: z.int() });

const pullRequest = z.object({
	number: z.int(),
	draft: z.boolean().default(false),
	state: z.string(),
	user,
	head: z.object({
		sha: z.string(),
		repo: z.object({ full_name: z.string() }).nullable(),
	}),
	base: z.object({ repo: z.object({ full_name: z.string() }) }),
});

export const pullRequestEvent = z.object({
	action: z.string(),
	pull_request: pullRequest,
	label: z.object({ name: z.string() }).optional(),
	repository,
	installation,
	sender: user,
});

export const reviewCommentEvent = z.object({
	action: z.string(),
	comment: z.object({
		id: z.int(),
		body: z.string(),
		in_reply_to_id: z.int().optional(),
		user,
	}),
	pull_request: pullRequest,
	repository,
	installation,
});

export const issueCommentEvent = z.object({
	action: z.string(),
	comment: z.object({ id: z.int(), body: z.string(), user }),
	issue: z.object({
		number: z.int(),
		pull_request: z.object({}).optional(),
	}),
	repository,
	installation,
});

export const checkRunEvent = z.object({
	action: z.string(),
	check_run: z.object({
		name: z.string(),
		head_sha: z.string(),
		app: z.object({ slug: z.string() }).nullable(),
		pull_requests: z.array(z.object({ number: z.int() })),
	}),
	repository,
	installation,
	sender: user,
});
