# diffinitely

A GitHub App that reviews pull requests with Claude. It receives webhooks,
queues reviews in SQLite, runs each review as a read-only Claude Agent SDK
session on a checkout of the PR, and posts the review (Approve or Request
changes), inline findings and a `diffinitely` check run. Each repository
tunes it with a `.diffinitely.yml` on its default branch.

It is the successor of the Actions-based reviewer in CycleIQ/bldc
(`.github/ai-review/`) and runs as one Node process on a home server.

**Status:** being built. This is the scaffold; the service does nothing yet
beyond validating its configuration.

## Develop

Needs Node 26 (`.node-version`) and pnpm 10 (`corepack enable`).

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
