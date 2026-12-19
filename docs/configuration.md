# Repository configuration

Each repository can tune reviews with a `.diffinitely.yml` at its root, or
`.github/diffinitely.yml`; the first one found wins. It is always read from
the default branch, so a PR can't change how it is itself reviewed. With no
file, reviews run with the defaults below.

```yaml
instructions: .github/diffinitely/guide.md # a repo file, or inline text
context: [scripts/update-upstream.sh] # extra files Claude may read
ignore: ["lib/**", "**/*.bin"] # left out of the reviewed diff
trusted_bots: [cycleiq-spoke] # bots it answers, besides people with write access
rules:
  - when: { label: safety }
    instructions: .github/diffinitely/safety.md
    block_on: should-fix
    effort: max
    caps: { turns: 150, minutes: 50 }
  - when: { paths: ["hwconf/**"] }
    instructions: "Check pins and alternate functions against the board file."
```

## Settings

| Setting        | Default              | Where            | What                                                                                                                      |
| -------------- | -------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `enabled`      | `true`               | top level        | `false` turns reviews off for the repo                                                                                    |
| `instructions` | built-in             | top level, rules | review instructions: a path ending in `.md` or `.txt` with no spaces is read from the repo, anything else is used as text |
| `block_on`     | `blocking`           | top level, rules | lowest severity that blocks approval: `blocking` or `should-fix`                                                          |
| `model`        | `opus`               | top level, rules | `opus`, `sonnet`, `haiku` or a full `claude-...` id                                                                       |
| `effort`       | `medium`             | top level, rules | `low`, `medium`, `high`, `xhigh` or `max`                                                                                 |
| `caps`         | 80 turns, 30 minutes | top level, rules | `turns` (1 to 500) and `minutes` (1 to 120); a run that hits one doesn't approve                                          |
| `context`      | none                 | top level        | files on the default branch Claude may read                                                                               |
| `ignore`       | none                 | top level        | globs of changed files left out of the review                                                                             |
| `trusted_bots` | none                 | top level        | bot logins (without `[bot]`) it answers                                                                                   |

## Rules

A rule applies when its `when` matches: `label` (the PR has that label),
`paths` (a changed file matches one of the globs), or both. Every matching
rule adds its instructions after the top-level ones. For the other
settings the strictest wins: `should-fix` over `blocking`, the higher
effort, the larger cap. `model` comes from the last matching rule that
sets one.

## Errors

The file is checked strictly. An unknown setting, a bad value or invalid
YAML stops the review, and the PR gets a comment naming the line and the
setting. Nothing is approved until the file is fixed.
