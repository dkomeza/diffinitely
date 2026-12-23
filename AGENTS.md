# AGENTS.md

Rules for working in this repo, for people and agents. `CLAUDE.md` is a
symlink to this file.

## What this is

A GitHub App service that reviews pull requests with Claude: one Node
process with a webhook server, a SQLite job queue, and Claude Agent SDK
sessions. See `README.md`.

## Commands

```sh
pnpm install
pnpm check        # must pass before every PR: typecheck, lint + format, tests
pnpm fix          # formatting and safe lint fixes
pnpm test -- test/env.test.ts   # one file
pnpm page <PR link>             # write the reading page of a PR to data/pages/
```

Releases are `vX.Y.Z` tags: CI builds the image to GHCR and the home lab
pulls it (`docs/deploy.md`). The image needs only `src/`, `prompts/` and the
production dependencies; add new runtime folders to the `Dockerfile`.

Node 26 runs the `.ts` sources directly; `tsc` (TypeScript 7) only type
checks. So only erasable syntax is allowed (`erasableSyntaxOnly`): no
`enum`, no `namespace`, no constructor parameter properties. Relative
imports end in `.ts`.

## Layout

```
src/
  main.ts       wiring only: the service
  page-command.ts  wiring only: `pnpm page`
  env.ts        service settings from env vars
  log.ts        pino logger
  engine/       PURE: review rules (verdict, scope, findings, markers, rendering, redaction)
  repo-config/  PURE: .diffinitely.yml schema, defaults, rule matching and merging
  events/       PURE: webhook payload -> job or skip
  page/         PURE: the PR reading page: diff, checked explanations, HTML
  queue/        SQLite store and scheduler
  github/       App auth, webhook server, GitHub API calls
  claude/       Agent SDK sessions
  workspace/    temporary checkouts and context files
  jobs/         review and reply jobs and the page; the only module that uses all the others
prompts/        prompt templates
docs/           configuration.md, deploy.md and design notes (interactive-review.md)
test/           mirrors src/
```

## Rules

- **Pure core.** `engine/`, `repo-config/`, `events/` and `page/` do no I/O: no
  `node:*` modules, no logger, no GitHub or Claude clients, and nothing
  from the I/O modules. Time and other inputs come in as arguments. Biome
  enforces the imports (`biome.json`, `noRestrictedImports`).
- **Fail safe.** Bad config, a capped or failed Claude run, a failed API
  call or unparsable output means no approval and a visible note on the
  PR. Never approve on doubt.
- **Validate at the edges** with zod: env vars, webhook payloads that are
  acted on, `.diffinitely.yml`, Claude's output. Inside, trust the types.
- **Errors.** Expected outcomes (a skip, a config error) are return values;
  exceptions are for bugs and outages. Every job ends in a recorded state.
- **No secrets** in logs, errors or posts. Error messages name a setting,
  never its value. Everything posted to GitHub goes through redaction.
  Claude's tools never see a token.
- **Idempotent jobs.** A job re-run after a crash must not post twice.
- **Promises** are awaited or explicitly handled (`noFloatingPromises`).
- **Comments** explain the non-obvious why, not what the code says.

## Tests

Vitest, in `test/`, mirroring `src/`. Each module is tested on its normal
path and on missing, stale and invalid input. Recorded GitHub payloads are
fixtures; no test touches the network.

## Pull requests

- One piece of work per PR, small enough to review in one sitting: about
  600 lines of source at most, tests not counted. Split before going over.
- `pnpm check` passes, and CI is green.
- Update this file and `README.md` when commands, paths or rules change.
