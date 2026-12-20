# Portable development workflows

_Design proposal, 20 December 2026. A follow-up to
[What should we do with the time AI saves us?](ai-development-stack.md).
We use `craft` as a working name. The commands below illustrate a proposed
interface._

Imagine starting a bug fix in Claude Code, closing it after agreeing on
the behaviour and asking Codex the next morning to continue the issue.
Codex should know what we agreed, which questions are still open and what
work can start. It shouldn't need yesterday's conversation.

We'd like that same handoff to work within a single afternoon. Someone
designing tests should be able to start from the original problem without
first reading the implementer's solution. Someone simplifying working code
should be able to trace it before reading a defence of every abstraction.

**Our proposal is a small CLI that tracks the work and a coordinator skill
that uses the current tool to run it.** The portable part is the record of
what each stage needs and produces. Each host can use its own sessions,
models and permission controls.

## What we'd share

A separate, versioned project could hold the engineering principles, skills,
examples, workflow definitions, CLI and evaluations. Plugins for each host
could package the same skills. People could also use individual skills on
their own. Diffinitely would remain an independent GitHub reviewer.

Each participating repository would keep its own product vision,
constraints, decisions, test commands and engineering conventions. A one-time
setup could point the skills at existing sources and add a short instruction
to the project's agent guidance. In Diffinitely, CLAUDE.md already points
to [AGENTS.md](../AGENTS.md).

> When asked to change code, use the develop skill to check for existing
> work and choose a process proportionate to the risk. Bring consequential
> product choices back to the owner. Before finishing, explain what changed,
> how it was verified and what remains uncertain.

Skill descriptions help the host recognise relevant requests. The standing
instruction gives it a reason to start the coordinator when the user simply
says "fix this bug". Once started, the workflow keeps track of later steps
such as simplification. We'd test how often agents follow that instruction
without prompting. The CLI can enforce transitions only for work that goes
through it.

A typo may need only an edit and a check. A regression may need a failing
example, a fix and verification. A change to automatic approval deserves
an explicit discussion of failure behaviour and an independent challenge
before implementation.

## One issue across two tools

Take the [interrupted review example](ai-development-stack.md#one-change-from-intent-to-review).
Suppose we replay it as issue 42. The author asks why adding a documentation
label can leave a PR without a review.

1. **Establish the promise.** The coordinator starts the issue and asks the
   specification skill to capture the original report and examples. An
   unrelated label must leave the active review running. A matching label
   and path must still qualify. Whether a qualifying job repeats a completed
   review remains open. Link any owner decision to its source.
2. **Hand off.** Close the first tool. In the same checkout, the next tool
   reads the recorded state. It can start planning and independent test
   design from the agreed examples. Neither depends on the other's answer.
3. **Compare the results.** The planner identifies queue submission as the
   point where cancellation becomes possible. The test designer proposes
   holding a review open, delivering the event and checking that the author
   receives the original result exactly once. That expectation stands even
   if we choose a different implementation.
4. **Implement and verify.** Give the implementer the plan and examples.
   Check the resulting change against the independent scenarios. Try moving
   the eligibility check too late and ignoring every label in turn. Record
   which tests reject each mistake and why.
5. **Simplify and recheck.** Trace the ordinary path from event to queue.
   If simplification changes the code, rerun the affected checks. Present
   the final evidence and gaps to the author.

Diffinitely could consume the original intent and evidence published with
the PR or by CI. It can't see local session files. A claim that a test
passed needs a result tied to the revision under review before the reviewer
can rely on it. Existing approval rules stay in force.

## The boundary between CLI and host

The coordinator keeps the objective, decisions, open questions and pointers
to results. Detailed investigations stay in the sessions that produced them.
The coordinator can request the evidence behind a disputed conclusion.

| Proposed command            | What the CLI does                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `craft start --issue 42`    | Create the record with the original request, workflow version and starting revision.     |
| `craft status 42`           | Show completed work, active attempts, unresolved decisions and stale results.            |
| `craft next 42`             | Return ready tasks with their skill, inputs, expected output and execution requirements. |
| `craft complete 42 specify` | Validate the submitted result against the current attempt and inputs, then record it.    |

For example, after specification, one of the tasks returned by `next`
might look like this.

```json
{
	"stage": "test-design",
	"skill": "design-tests",
	"inputs": ["issue.md", "specification.md", "public-interface.md"],
	"context": "fresh",
	"repositoryAccess": "none",
	"output": "scenarios.md"
}
```

The host starts a session, supplies those inputs and collects its result.
The coordinator can save the returned scenarios even when the specialist
has no filesystem access. Planning can run alongside test design or they can
run sequentially. Only one session should edit a given checkout at a time.

A fresh conversation can still have access to the entire working tree.
Omitting the plan from a prompt doesn't prevent an agent from reading it.
If the host can't provide the required isolation, the coordinator should
offer a separate session with just the exported inputs or record the
limitation and leave the independent check outstanding.

The CLI can check that a result exists and refers to the right inputs.
Judging whether the scenarios actually protect the user still requires
engineering judgment.

## What survives a session

For the first experiment, keep temporary work in a local, Git-ignored
directory such as `.craft/work/42/`. Store a small machine-readable state
file alongside human-readable artifacts. Keep durable product decisions in
the project's usual documentation or issue tracker.

- Preserve the original request. Distinguish assumptions, open questions
  and decisions with a source. An agent writing "agreed" supplies no proof
  of owner agreement.
- Record which input versions each result used. If the owner changes the
  expected behaviour, reconsider the affected plan, scenarios and evidence.
  Reject a late result from an attempt that used superseded inputs.
- Identify the actual code tested. A commit SHA alone is insufficient for
  a dirty working tree. Record the patch identity too, or verify a clean
  commit. Keep the commands, outcomes and limits of the checks.
- On interruption, inspect unfinished work before retrying. A new
  coordinator should be able to recover without repeating external actions.

This first version supports switching tools in the same checkout. Moving
to another machine or handing work to a teammate would also require
transferring the relevant artifacts and code. We'd decide what can safely
be shared before adding a sync mechanism.

## How we'd test the proposal

Start with the four commands and a single regression workflow. Replay the
label bug from before the fix, keeping the later solution out of the inputs.
Try the same ordinary request in Claude Code and Codex. Switch tools after
specification, then interrupt an in-progress stage and try to resume it.

Compare against doing the work in one session. Did the workflow start
unprompted? Did the test designer see the solution? Did the tests catch
both mistakes? Could the owner explain why eligibility belongs before
submission? Record total tokens, cost, elapsed time and interruptions.
Fresh sessions can cost more when each has to rediscover the same context.

Also try a typo to see whether the process gets out of the way. Change an
agreed example mid-run and confirm that old evidence stops counting.

If native delegation proves too inconsistent, we could add execution
adapters for specific runners. If several hosts need a common interface to
the CLI, we could expose it through MCP. That would make the workflow
operations available to those hosts. We'd still need a way to launch and
isolate sessions. The experiment should tell us which problem to solve first.
