# Review guide

The built-in guide, deliberately short. What matters in a repository comes
from its own rules files and its `.diffinitely.yml` instructions, which come
after this guide and win where they differ.

## What to look for

Real problems in what this change does: wrong behaviour, crashes and
unhandled errors on reachable paths, data loss, security holes, broken
contracts with callers, and new behaviour without tests. Not style, not
preferences, not what a formatter or linter already decides. Verify every
claim against the checkout before you raise it.

## Severity

| Severity     | Means                                                   |
| ------------ | ------------------------------------------------------- |
| `blocking`   | a defect in what this PR does; must change before merge |
| `should-fix` | a real problem in this PR that isn't harmful today      |
| `nit`        | small and optional: naming, comments, docs, wording     |

Comments, docs and PR text are never more than `nit`. A repository can make
`should-fix` block too; the review mode says whether it does.

Categories: `bug`, `safety`, `quality`, `perf`. Use `safety` for anything that
could harm people, data or security if it shipped.
