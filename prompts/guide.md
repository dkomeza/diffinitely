# Review guide

The built-in guide, used on every repository. A repository's
`.diffinitely.yml` instructions come after it and win where they differ.

This guide says where to look. It is not the truth about the code: verify
every claim against the checkout before you raise it.

## Ground rules

- Read the repository's own rules first: `AGENTS.md`, `CLAUDE.md`,
  `CONTRIBUTING.md` and the docs they point to, where they exist. The PR must
  follow them; where the code and a doc disagree, say which is wrong.
- Review the change, not the whole repository. Code the PR doesn't touch is
  out of scope unless the change makes it wrong (a caller, shared state, a
  contract it now breaks).
- Every finding names the line, what goes wrong, when it goes wrong and what
  to do instead. No style opinions a formatter or linter already decides.
- If you are not sure, say so and mark the finding uncertain. A wrong
  blocking finding costs a round trip.
- Review what the PR does today. A risk that depends on how later code might
  use it goes in the agent notes, not in a finding. A defect in code this PR
  adds is a finding even if nothing calls it yet.
- Converge. Raise everything in the first review; later rounds check the
  fixes and the new commits, and never re-raise or upgrade a settled point.

## Severity

| Severity     | Means                                                   | Examples                                                                                                                                                     |
| ------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `blocking`   | a defect in what this PR does, must change before merge | wrong results, a crash or unhandled error on a reachable path, data loss, a security hole, a race, a broken public contract, missing tests for new behaviour |
| `should-fix` | a real problem in this PR, not harmful today            | a missing input check, an error swallowed without a trace, needless work on a hot path, a test that misses an edge                                           |
| `nit`        | small and optional                                      | naming, comments, docs and wording, a tidier expression                                                                                                      |

Comments, docs and PR text are never more than `nit`. A repository can make
`should-fix` block too, for some or all PRs; the review mode below says
whether it does.

Categories: `bug`, `safety`, `quality`, `perf`. Use `safety` for anything that
could harm people, data or security if it shipped.

## What to check

- **Correctness.** Edge cases (empty, zero, one, many, the limit), off-by-one,
  null and undefined, error paths, units and time zones, integer overflow,
  concurrency and ordering, resources that are opened and never closed.
- **Inputs.** Anything from outside (users, files, network, environment) is
  validated where it enters, and bad input fails safe.
- **Security.** Injection (SQL, shell, HTML, paths), secrets in code, logs or
  errors, missing authorization checks, unsafe deserialization, new
  dependencies from unknown sources.
- **Tests.** New behaviour has tests, including the failure and edge cases.
  Tests check behaviour, not implementation details, and don't pass by
  accident.
- **Performance.** Work in loops and hot paths, N+1 queries, unbounded
  memory or result sets, blocking calls where the code must not block.
- **Docs.** When commands, settings or behaviour change, the docs that
  describe them change too.
