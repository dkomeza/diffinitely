# What should we do with the time AI saves us?

_Design discussion, 19 December 2026. Recorded in Diffinitely because the
reviewer is the first working part of the development stack we want to
build. This is a record of our reasoning and open questions. The engineering
manifesto, agent instructions and implementation plan are still to come._

See [Portable development workflows](portable-development-workflows.md)
for a follow-up on sharing skills and coordinating work across sessions.

We started with a complaint about code review. Diffinitely finds real bugs,
but reviews take time, cost money and often send us chasing unlikely edge
cases while more consequential defects slip through. We ended up asking a
larger question. **If we can produce code faster than we can understand it,
where should we spend the time we've saved?**

On one project with a three-to-five-month deadline, our rough impression
was that we'd covered 30–40% of the work in two weeks. That estimate says
little about how close we were to shipping. What mattered was that the
person responsible for the product was already struggling to follow the
code going into it. Generating the next feature faster would compound that
problem.

## Where we landed

- **We can afford to go slower.** Spend the time on understanding the
  problem, questioning the design, testing it properly and simplifying the
  result. A long review still has to earn the time it takes, especially
  when it interrupts a person.
- **The owner needs to understand the product they're shipping.** A useful
  review helps them explain what will happen, why, where the behaviour
  lives and which decisions are still theirs to make.
- **The implementer owns simplicity.** The reviewer is a second opportunity
  to catch a design that's becoming hard to follow, even when it works.
- **Tests should change how we review.** Strong evidence can free up
  attention for questions that execution alone can't answer. We need a way
  to judge the evidence before relying on it.
- **Start with Diffinitely itself.** Use it to try out a development process
  that connects product vision, planning, implementation, verification and
  review. Keep the process usable with different models and tools.

The rest of this note explores how that might work. We haven't picked an
agent architecture, a set of merge gates or a testing tool.

## How a whole team of agents could agree and still be wrong

Suppose a requirement leaves the failure case unspecified. The planner
chooses a plausible fallback. The implementer builds it, writes tests for
it and updates the spec to describe it. The reviewer now sees agreement
between the issue, code, tests and docs. A single guess has acquired four
apparently independent endorsements.

There are three questions here, each with a different source of evidence.

| Question                         | What would help us answer it?                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| Are we building the right thing? | A real user scenario, the owner's decision and the trade-offs they accepted.                   |
| Does the implementation do it?   | Examples, properties, integration tests and an attempt to make those tests fail.               |
| Can we live with the design?     | A maintainer can trace the behaviour, explain its constraints and make the next likely change. |

We want to preserve the distinction between **a decision, its rationale,
an assumption and an open question**. When the difference matters to a
user, an agent should bring the choice back to the person who owns it.
Changing the spec alongside the code can be entirely appropriate. The
reviewer needs to see the previous intent and who agreed to the change.

A small version-controlled record could hold the product vision, vocabulary,
behavioural examples, constraints and important design decisions. Link to
the relevant entries from issues and PRs. A useful test for keeping an
entry is whether losing it would force the next person to guess. We could
easily create another maintenance problem by documenting every conversation.

## One change, from intent to review

Consider a [bug we fixed in Diffinitely](https://github.com/dkomeza/diffinitely/pull/15).
A review is running. Someone adds an ordinary organisational label to the
PR. The active review gets cancelled, and the replacement decides there's
nothing to do.

The important question is simple enough to ask before reading any code.

> Which actions should be allowed to interrupt a review that's already
> running?

Imagine a repository with one rule that asks for extra scrutiny when a PR
has the `safety` label and touches `motor/**`. For an authorised user adding
a label, we can discuss the expected behaviour in a few examples.

| Added label     | Changed file      | Expected outcome                      |
| --------------- | ----------------- | ------------------------------------- |
| `documentation` | `motor/control.c` | The original review continues.        |
| `safety`        | `docs/setup.md`   | The original review continues.        |
| `safety`        | `motor/control.c` | The label qualifies for a review job. |

The third example matters. Ignoring every label would pass the first two.
Whether a qualifying job needs to repeat a completed review of the same
commit is a separate question.

### Where the decision belongs

The [scheduler](../src/queue/scheduler.ts) can cancel work as
soon as a new review is submitted. That makes submission the point where
the decision has consequences. Filtering an irrelevant label inside the
review job comes too late. The [intake code](../src/github/intake.ts)
now checks eligibility before submitting.

### How a passing test could miss the bug

A test that checks only that the irrelevant label produces
no new GitHub review could pass with the original bug. Nothing new gets
posted because _both_ reviews stop. The [intake tests](../test/github/intake.test.ts)
check which jobs get submitted. The [scheduler tests](../test/queue/scheduler.test.ts)
exercise cancellation. A further experiment would join the two, hold a
review in progress, deliver the event, then let the original review finish
and check that its result reaches the author exactly once.

We could challenge the test by moving the label check back into the job in a
disposable copy. Does the test fail because the original review was
interrupted? Then try ignoring all labels. Does the positive case catch
that shortcut? Those failures would tell us more than another dozen label
names in the fixture.

### What the author should learn from the review

> Adding an unrelated label used to interrupt your review and could leave
> you without a result. We now check the rule before the queue can cancel
> anything. The tests cover which events enter the queue and how the queue
> cancels work separately. The remaining question is whether we've exercised
> the whole sequence with a review already running.

That gives the reader a behaviour to verify, the reason for the design and
a precise limit on the evidence. It also suggests where to look in the code.

## How much trust have the tests earned?

The frustration that prompted this discussion came from experience with
large test suites at work. We haven't assessed the quality of either
Diffinitely's or bldc's suite as a whole.

The attractive idea was to make each function independently testable, then
let the reviewer spend less time tracing verified code. The unit worth
protecting is usually a behaviour. Splitting a calculation into three
private helpers shouldn't force a rewrite of the tests. Conversely, as
the label example shows, some promises only make sense across components.

Pure functions, explicit state and inputs, controllable time and small
interfaces make it easier to exercise the important cases. Real components
can often run together locally, with substitutes at the external boundaries.
There is little reassurance in a test whose mocks already encode the
answer it expects.

### Ways to challenge a suite

| Technique to try                                              | Question it answers                                                                   | Limitation                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Acceptance examples agreed before implementation              | Can the owner recognise the promised behaviour and its boundaries?                    | Examples can omit important cases.                           |
| Independent test design from the spec and public interface    | Would someone who hasn't seen the solution expect the same result?                    | Both people or agents can inherit a mistaken spec.           |
| Property-based tests                                          | Does a rule hold across generated combinations of inputs and event sequences?         | The generator and the rule determine what can be discovered. |
| Mutation testing                                              | Do small changes to conditions, values or return paths make a relevant test fail?     | Some changes are equivalent or inconsequential.              |
| Deliberately wrong implementations and historical regressions | Would the suite reject a plausible misunderstanding or catch the last incident again? | We still need judgment about which failures matter.          |
| Integration and end-to-end scenarios                          | Do the pieces together deliver what the user was promised?                            | Broad tests can be slow and hard to diagnose.                |

For a concrete property, take a review with an unresolved blocking thread.
Vary the model verdict, the order of findings and the number of unrelated
threads. While that thread remains open and blocking, the result must never
be approval. A separate scenario needs to establish that the job actually
loads and carries that thread into the [decision](../src/engine/review.ts).

A passing test tells us about the cases exercised and the assertions made.
Coverage helps locate code we never exercised. A surviving mutation gives
us something specific to investigate. None of these supplies a sensible
universal target for test count, coverage or mutation score.

A good review question for a proposed test is **what plausible mistake
would still be green if we deleted this test?** If the answer is unclear,
try the mistake. We should be willing to consolidate or delete redundant
tests, and expect the ones we keep to be readable and reproducible.

## What Diffinitely could do differently

At the time of this discussion the [review prompt](../prompts/review.md)
asks Claude to read the entire diff, trace every changed function, report
everything in one round and leave a walkthrough for later reviews. On a
follow-up, the [job](../src/jobs/review.ts) also tells it to concentrate
on the new commits. The [guide](../prompts/guide.md) emphasises defects.
We record uncertainty, but [blocking](../src/engine/findings.ts) depends
on severity and repository settings.

These are plausible contributors to cost, noise and missed design problems.
We haven't measured how much each contributes. Simply adding another long
checklist could make all three worse.

### Start with the behaviour most at risk

A first pass could identify the intended change, the contracts it touches
and the few failure scenarios most worth investigating. The reviewer could
then trace those paths, inspect the tests and look for contrary evidence.
On follow-ups, focus on new behaviour, unresolved concerns and earlier
conclusions invalidated by the change.

For each potential finding, consider likelihood, impact and confidence
separately. A rare path to data loss deserves attention. A plausible but
unconfirmed assumption about product intent might deserve a single question
for the owner. A technically correct observation with no meaningful
consequence may deserve silence. A clean review with zero comments is a
successful outcome.

### Make maintainability review concrete

We want the reviewer to be able to say _this works, and changing it will
be unnecessarily hard_. A useful finding identifies a likely change,
shows where a maintainer could go wrong and offers a simpler alternative
with its trade-offs.

For the label example, imagine two independent definitions of which paths
match a rule. The next person extending glob support could update one and
leave the other behind. Intake and review would then disagree about which
work qualifies. Sharing the matching logic while keeping the two decisions
separate would address that risk. A demand to reduce the number of files
would tell the author very little.

Other useful clues include indirection that hides the normal path, rules
scattered across modules, unclear ownership of state and machinery built
for hypothetical future features. Sometimes separation buys independent
testing or isolates a hardware or service dependency. The reviewer needs
to account for what would be lost by removing it.

### Spend attention where evidence is weak

One possibility is to let CI supply repeatable checks, use a smaller model
for bounded investigations such as a surviving mutation, and reserve deeper
review for intent, design, missing scenarios and interactions. Strong tests
could justify a lighter pass over a straightforward calculation. Concurrency,
permissions, safety and irreversible side effects still warrant direct
inspection even with a green suite.

We could try these responsibilities in one session first. Multiple models
might simply repeat work and increase latency. Diffinitely's current
reviewer is read-only. Running PR code or mutations would need a separate
test environment and evidence tied to the exact revision under review.

We also questioned the role of automatic approval. Should the reviewer
continue to sign off, advise a human, or make that choice depend on the
risk? That's open. Today's fail-safe approval rules remain in force.

## How the rest of the stack could fit together

These are responsibilities. One person or tool could cover several.

| Stage          | What we want to carry forward                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| Vision         | Who the product serves, what matters to them and which trade-offs the owner accepts.                             |
| Specification  | Observable behaviour, failure cases, examples and unanswered questions.                                          |
| Planning       | The simplest viable design, alternatives, constraints, what can be removed and how to verify the result.         |
| Implementation | A readable normal path, explicit dependencies and a second pass to simplify once it works.                       |
| Verification   | Independent expectations, evidence from execution and an explanation of what remains untested.                   |
| Review         | A challenge to the original assumptions, the implementation and the evidence, with decisions a human can act on. |
| Retrospective  | Missed bugs, wasted review effort, accumulated complexity and changes to the process worth trying.               |

For a substantial feature, a design review before coding might be the
cheapest intervention. A small correction may need only a regression case
and a focused review. Anyone who discovers a contradiction should be able
to take it back to the point where the assumption entered the process.

One use for the time we've saved is a deliberate simplification pass.
Once the behaviour works and the tests can protect it, ask the implementer
to trace the ordinary case from input to outcome. Which layers make that
story easier to tell? Which exist only to accommodate a feature we might
build someday? Try removing one, run the same behavioural tests and compare
the two designs. The simpler version might have more lines of code.

We also discussed periodically looking beyond individual PRs. Twenty
reasonable changes can leave a system nobody understands. Pick a common
user action, trace it through the system and ask what we'd keep if we
built it today. Record where understanding broke down and what could be
removed. That gives the next planning session concrete simplification work.

## How we'd find out whether this helps

A practical first experiment would be a small replay set of perhaps 20–30
historical changes. Include useful catches, important misses, technically
valid distractions and clean PRs. Reconstruct the revision and context
available at review time. Keep later fixes and our assessment of what
mattered out of the reviewer's input.

Compare today's reviewer with a focused review, then try supplying test
evidence. Record which consequential defects each found, unnecessary
comments, mistaken requests for changes, time and cost. Look at individual
misses. A quieter reviewer that overlooks the most important regression
hasn't earned our trust. Keep some examples aside when tuning prompts.

Over time, ask the owner to explain a recent change and locate the rule
they'd need to modify. Track misunderstandings discovered after coding,
defects that escape review and how hard the next change turns out to be.
Those observations are harder to collect than token counts, and closer
to the reason we wanted to build this.

### Questions to take into the next discussion

- What belongs in the future manifesto, and what should stay a
  repository-specific engineering choice?
- Which decisions need explicit human agreement before implementation?
  How can the reviewer recognise that agreement later?
- What evidence would justify spending less review effort on a change?
  What would immediately invalidate that evidence?
- When should a maintainability concern block a merge? When should it
  inform a wider design discussion?
- Which parts of this process are worth automating once we've tried them
  on Diffinitely itself?

The simplest place to begin is one real change in this repository. Write
down the behaviour, agree on a failure worth catching, demonstrate that
the test catches it, then ask whether the resulting review made the change
easier to understand. We can learn that much with the tools we already have.
