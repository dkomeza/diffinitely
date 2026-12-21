# Interactive code review

_Design note, 21 December 2026. Status: proposal, not yet implemented._

Even on clean codebases, human code review takes a long time. GitHub's diff
viewer shows what text changed, not how it behaves in context, so reviewing a
PR means jumping across files to trace callers, check types and invariants,
and reconstruct why a line was written a particular way.

Diffinitely v1 helps catch bugs by posting a review summary and inline
findings, but that push-only model does not speed up understanding the rest
of the diff. The reviewer still has to read the raw patch line by line to
decide whether they stand behind the change.

This note sketches how to evolve Diffinitely into an interactive review
companion built around **pull-based, progressive disclosure** on the diff:

- **Hover over a symbol** (function, method, struct, class, type, macro) to
  get an instant card with what it does, what changed, why, its assumptions,
  and its connection graph in the codebase—including inline peeks at
  untouched callers.
- **Select a line, expression or block** to stream an on-demand explanation
  of what it does in this codebase, what assumptions must hold, and why it
  is written that way.

Diffinitely already does the expensive backend work on every PR push: it
checks out the PR head, runs a read-only Claude session that traces callers
and shared state, and stores state in SQLite. Today those traces stay hidden
inside `agentNotes` and the checkout is discarded as soon as the review is
posted.

## Scope and starting constraints

- **Single user first.** Runs on the home lab behind Pangolin, just like the
  existing service. No multi-tenant auth or user management in v1.
- **Companion viewer before full platform.** Start as a read-only PR viewer
  linked from Diffinitely's GitHub review and check run. Write-back actions
  (posting inline comments, approving as the user) come later once the
  reading experience proves itself.
- **Polyglot from day one: TypeScript and C / C++.** Must work on embedded
  C/C++ repositories (such as `CycleIQ/bldc`) where cross-compiler
  toolchains and `compile_commands.json` are not available inside
  Diffinitely's container.
- **Keep the existing service invariants.** Single Node 26 process with
  SQLite, slim `node:26-slim` Docker image without native build toolchains,
  pure core modules (`src/engine/`, `src/repo-config/`, `src/events/`), and
  fail-safe behaviour everywhere.

## User experience

### 1. Symbol hover (instant)

Hovering over a symbol in the diff opens a card without waiting on a model
call. The card separates deterministic facts from AI synthesis so the
reviewer always knows what came from static analysis and what was inferred.

| Section            | Source         | Content                                                                              |
| ------------------ | -------------- | ------------------------------------------------------------------------------------ |
| Signature & link   | Static index   | Exact signature; for C/C++, one-click jump between `.h`/`.hpp` and `.c`/`.cpp`       |
| What it does       | Precomputed AI | 1–2 sentences on current behaviour                                                   |
| What changed       | Precomputed AI | Before → after behavioural delta (omitted for newly added symbols)                   |
| Why                | Precomputed AI | Rationale grounded in PR text, commits or repo rules, or explicitly `"not stated"`   |
| Assumptions & risk | Precomputed AI | Preconditions, edge cases, nullability, ownership/lifetime, ISR safety, overflow     |
| Connection graph   | Static index   | 1-hop callers → symbol → callees, distinguishing touched vs. untouched nodes         |
| Caller peek        | Static index   | Expandable snippets of untouched call sites right in the card, without losing scroll |

### 2. Line or range selection (on-demand, streaming)

Highlighting a line, sub-expression or multi-line block shows an inline
action (_Explain_, plus a keyboard shortcut and an optional question box for
targeted checks like _"can this overflow?"_ or _"is this safe from an ISR?"_).

The response streams into a popover anchored to the selection, grounded in
the diff hunk, the enclosing symbol card, and the 1-hop callers and callees.
If that local context is not enough, an explicit **Trace deeper in repo**
button runs a read-only agent lookup across the full checkout.

### Guardrail: do not rationalize bugs

When asked _"why is this written this way?"_, language models readily invent
a plausible justification for an actual bug, which creates confirmation bias
during review. Prompts for both hover cards and selection explanations must
follow the same fail-safe posture as the main reviewer:

- Separate **what the code actually does** (strictly from the code) from
  **stated intent** (from PR text, commits or comments).
- Flag discrepancies between the code, its symbol name, its callers and the
  PR description rather than smoothing them over.
- Output `"not stated"` for _why_ when the rationale is not backed by code,
  commits, PR text or repo rules.

## Architecture

### Polyglot static index (`src/analysis/`)

The connection graph must be deterministic. If a call graph hallucinates or
silently drops a caller, reviewers stop trusting it.

Put a small `CodeIndex` interface in front of a **`web-tree-sitter` (WASM)**
backend with grammars for `typescript`, `tsx`, `c` and `cpp`:

- **Zero native addons or compilers.** Runs inside the existing
  `node:26-slim` image and parses a typical repository in under a second
  while the checkout is already on disk.
- **Extracted data:**
  - Symbol definitions with exact byte/line spans, signatures, visibility
    (`export`, `static`, `extern`) and enclosing scope (`Class::method`,
    namespaces). Covers functions, methods, classes, structs, enums,
    typedefs, exported values and `#define` macros.
  - Header ↔ implementation pairs (`.h`/`.hpp` declarations linked to
    `.c`/`.cpp` definitions).
  - Call expressions, macro invocations, type references, `#include` and
    `import` edges.
- **Explicit edge confidence.** Every graph edge carries
  `confidence: "exact" | "possible"`:
  - `exact`: resolved via `#include`/`import` graph plus scope rules
    (`static` file-local vs. global in C, `Class::method` and namespaces in
    C++, module imports in TypeScript).
  - `possible`: fallback name-only match when syntax alone is ambiguous
    (overloaded C++ methods, calls through function pointers or dynamic
    dispatch). The UI renders `possible` edges distinctly instead of
    pretending certainty.
- **Upgrade path.** Behind the same `CodeIndex` interface, TypeScript can
  later plug in the TypeScript Compiler API (already available in Node) and
  C/C++ can optionally use `clangd` when a repository provides
  `compile_commands.json`, without changing storage or the UI.

The indexing logic should accept a virtual file map so unit tests in
`test/analysis/` run purely in memory with no disk or network I/O.

### Tier 1: precomputing snapshots during `runReview`

Hover must feel instantaneous (<50 ms), so symbol cards are computed in the
background when a PR is reviewed and served straight from SQLite.

1. While the checkout is alive in `src/jobs/review.ts`, run `CodeIndex` over
   the repository to find every symbol overlapping a diff hunk, plus its
   1-hop callers, callees, header/impl link and untouched caller snippets.
2. Generate a Zod-validated symbol card for each touched symbol (a normal PR
   touches roughly 5–30 symbols). Keep enrichment isolated from the main
   verdict: if card generation fails or hits a cap, the GitHub review and
   check run still complete normally.
3. Persist a **PR review snapshot** in SQLite, keyed by
   `(repo, pr, head_sha)`:
   - PR metadata (title, body, author, base/head SHAs, timestamp).
   - Filtered diff, changed file contents, and extracted snippets for
     untouched callers.
   - Static symbol spans, header/impl links and graph edges.
   - Precomputed symbol cards.
   - Diffinitely's review summary, verdict and inline findings.
4. When `PUBLIC_URL` is configured, include a link to the interactive view
   at the top of Diffinitely's GitHub review body and check run summary.
5. Prune old snapshots alongside finished jobs (e.g., after 30 days or keep
   the latest N commits per PR).

### Tier 2: streaming explanations on selection

`POST /api/reviews/:owner/:repo/:pr/:sha/explain` streams explanations over
Server-Sent Events (SSE), reusing the existing `CLAUDE_CODE_OAUTH_TOKEN`
through `@anthropic-ai/claude-agent-sdk`—no separate Anthropic API key is
required.

- **Fast path (default):** sends the selected range, surrounding diff hunk,
  enclosing symbol card and 1-hop caller/callee snippets read from SQLite,
  with `tools: []` and partial-message streaming. Reusing/resuming one
  session per `(repo, pr, head_sha)` lets follow-up selections on the same
  PR hit prompt cache for lower latency and cost.
- **Deep path (explicit trigger):** when the reviewer clicks _Trace deeper
  in repo_, runs read-only `Read`/`Grep`/`Glob` tools against a cached bare
  git mirror / short-lived worktree under `DATA_DIR/repos/` (replacing the
  one-shot clone in `src/workspace/checkout.ts` when interactive mode is
  enabled).

### Serving, auth and frontend

- **Same HTTP server.** Serve the UI and `/api/*` routes from the existing
  Node server alongside `POST /webhook` and `GET /healthz`.
- **Auth via Pangolin.** Keep the current Pangolin rule exposing only
  `POST /webhook` without authentication (protected by
  `GITHUB_WEBHOOK_SECRET`), and expose `/` and `/api/*` through a
  Pangolin-authenticated resource restricted to the owner.
- **Separate `web/` package.** Keep the frontend build isolated in `web/`
  and copy the compiled static bundle into the Docker image. The Node
  backend stays zero-build (native type stripping on Node 26) and
  `src/engine/` remains pure.

## Implementation slices

Broken down to fit the repository's ~600-line PR guideline:

1. **Slice 1 — Polyglot `CodeIndex` (`src/analysis/`):** `web-tree-sitter`
   WASM loader plus TS/TSX/C/C++ extractor for symbols, spans,
   header/implementation links, `#include`/`import` edges and call graphs,
   unit-tested on virtual file maps.
2. **Slice 2 — Snapshot store and hover card generation:** SQLite migrations
   for PR snapshots, non-fatal enrichment step wired into `runReview`,
   optional `PUBLIC_URL` link in posted reviews, and a local CLI or endpoint
   to index an existing PR on demand.
3. **Slice 3 — Companion web UI (`web/`) and read API:** PR list, diff
   viewer with syntax highlighting and inline Diffinitely findings, instant
   symbol hover cards, mini connection graph and inline caller peek.
4. **Slice 4 — Selection → streaming Explain:** Range selection UI,
   keyboard shortcut, SSE endpoint via `claude-agent-sdk` (fast path with
   session reuse, plus optional deep repo trace).
5. **Slice 5 — Write-back and reading order (later):** Bridge actions back
   to GitHub (turn a selection into an inline PR comment, approve or request
   changes as the user), dependency/story reading order for hunks instead of
   alphabetical files, and optional TS Compiler API / `clangd` precision
   backends.

## Open questions

Decisions to settle before or during implementation:

- **One Claude run or two?** Generating symbol cards inside the main review
  pass avoids a second traversal, while a separate enrichment pass keeps the
  verdict prompt lean, allows using a faster/cheaper model (e.g., Sonnet)
  for cards, and isolates failures cleanly.
- **Model selection for interactive calls.** Main reviews default to repo
  settings (typically Opus); symbol cards and streaming line explanations
  likely want Sonnet (or configurable per setting) for speed and cost.
- **Preprocessor branches in C/C++.** Embedded code uses `#ifdef` guards
  heavily (for example, multiple board configs under `hwconf/**`). Decide
  how `CodeIndex` represents symbols defined in multiple `#ifdef` branches
  without cluttering the hover card or call graph.
- **Repo cache for deep traces.** Keep a shallow bare mirror per repo in
  `DATA_DIR/repos/` and check out worktrees on demand, or fetch by SHA only
  when _Trace deeper in repo_ is clicked?
- **Frontend stack.** Pick the diff renderer (e.g., Shiki / CodeMirror /
  `@pierre/diffs`), UI framework and lightweight inline graph renderer
  (static SVG layout vs. interactive canvas) for `web/`.
- **UX validation order.** Consider testing hover cards and selection
  popovers against a static JSON export of one real PR (one TypeScript, one
  C/C++) before building the live SSE endpoint and repo cache.
