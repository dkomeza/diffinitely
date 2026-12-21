# diffinitely

A GitHub App that reviews pull requests with Claude. It receives webhooks,
queues reviews in SQLite, runs each review as a read-only Claude Agent SDK
session on a checkout of the PR, and posts the review (Approve or Request
changes), inline findings and a `diffinitely` check run. Each repository
tunes it with a `.diffinitely.yml` on its default branch.

The check reports whether the review finished. Both approvals and requests
for changes pass the check. Failed or capped runs fail it, and cancelled
runs show as cancelled.

It is the successor of the Actions-based reviewer in CycleIQ/bldc
(`.github/ai-review/`) and runs as one Node process on a home server.

**Status:** v1 deployed on the home lab. Deploying and releasing:
[`docs/deploy.md`](docs/deploy.md). Proposal for an interactive PR viewer
with symbol hover cards and selection explanations:
[`docs/interactive-review.md`](docs/interactive-review.md).

The design notes on Diffinitely's role in a wider AI-assisted development
workflow now live in [dkomeza/craft](https://github.com/dkomeza/craft)
([What should we do with the time AI saves us?](https://github.com/dkomeza/craft/blob/main/docs/ai-development-stack.md)
and [Portable development workflows](https://github.com/dkomeza/craft/blob/main/docs/portable-development-workflows.md)).

## Endpoints

- `POST /webhook`: GitHub deliveries, checked against `GITHUB_WEBHOOK_SECRET`
  (`x-hub-signature-256`). Answers 202 at once and handles the event after.
  The App's webhook URL points here; this is the only path the reverse proxy
  needs to expose without auth.
- `GET /healthz`: 200 `ok` while the process is up.

## Develop

Needs Node 26 (`.node-version`) and pnpm 10 (`npm install -g pnpm@10`; Node 26 has no corepack).

```sh
pnpm install
pnpm check        # typecheck, lint + format check, tests
pnpm fix          # apply lint fixes and formatting
pnpm dev          # run with .env, restart on change
```

TypeScript runs directly on Node (type stripping); there is no build step.
`tsc` only checks types.

## Configuration

Per-repository settings live in `.diffinitely.yml`: see
[`docs/configuration.md`](docs/configuration.md).

Service settings are environment variables, validated at start (see `src/env.ts` and
`.env.example`):

| Variable                                          | Required    | Default           | What                                                           |
| ------------------------------------------------- | ----------- | ----------------- | -------------------------------------------------------------- |
| `GITHUB_APP_ID`                                   | yes         |                   | the App's numeric ID                                           |
| `GITHUB_PRIVATE_KEY` or `GITHUB_PRIVATE_KEY_FILE` | one of them |                   | the App's private key, inline (`\n` for newlines) or as a path |
| `GITHUB_WEBHOOK_SECRET`                           | yes         |                   | the App's webhook secret, 16 characters or more                |
| `CLAUDE_CODE_OAUTH_TOKEN`                         | yes         |                   | from `claude setup-token`                                      |
| `HOST`, `PORT`                                    | no          | `0.0.0.0`, `3000` | where the webhook server listens                               |
| `DATA_DIR`                                        | no          | `./data`          | SQLite database and temporary checkouts                        |
| `LOG_LEVEL`                                       | no          | `info`            | `fatal` to `trace`                                             |
