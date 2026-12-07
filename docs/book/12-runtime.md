# 12. The runtime

> **Part IV · The shell.** One loop applies inputs one at a time. Everything slow runs in a task of
> its own and reports back to the loop.

## Where it starts

The runtime is the part of the node that touches the world. It feeds the engine its inputs and
carries out the effects, as in the loop of chapter 2. The launch (chapter 16) builds it, and it runs
until the node stops.

## What the node has to decide

- **In what order to apply inputs.** The machine takes one input at a time, while proofs, calls and
  downloads take seconds to hours.
- **How long to keep trying.** An effect can fail for a while, and must stop once nothing owes it.
- **What to do with work recovered after a restart.** The chain may have moved on while the node was
  away.
- **When to give up.** Some failures leave a node that only looks alive.

## The design

### The loop

[`runtime::run`] owns the engine. It drains its local queue first, then waits for a channel event, a
deadline or an inbox message. It is plain tokio tasks and bounded channels, with no task waiting for
another in a cycle (D3). The earlier node was actix actors on one event bus, whose live fan-out
could wait 30 seconds, hold the bus, and then drop the event. The four kinds of [`Event`]:

| Event             | Comes from                                                     | The loop calls                                                 |
| ----------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| `Input(input)`    | a chain fact, admitted announcement, due tick or drain setting | `engine.apply`                                                 |
| `Result(key, in)` | an effect that has an answer                                   | `engine.answer`: the answer and the effect's end in one commit |
| `Done(key)`       | an effect that only finishes                                   | `engine.acknowledge`                                           |
| `CaughtUp`        | the chain reader, once after each start                        | see "The first catch-up" below                                 |

```text
 chain reader ── Input(Chain), CaughtUp ──┐
 effect tasks ── Result, Done ────────────┴──▶ bounded channel ───┐
 timer at the machine's next deadline ──────▶ Input(Tick) ────────┤
 network inbox ── classify ─────────────────▶ Input(Announced) ───┼──▶ loop
 immediate effects (Sign, Note) and drain ──▶ local queue ────────┘
```

After every input it applied, the loop tells the network first if the step changed whom it should
deal with ([`Admission`]), since a step can announce a blob that a peer asks for at once. Then it
starts the step's effects ([`Effects::dispatch`]), stops the running work the machine no longer owes
([`Effects::stop_ended`]), and deletes the blobs of E3s whose work ended in this step.

Peer messages do not use the channel. They wait in the network's [`Inbox`], bounded per sender
(chapter 14), and the loop takes one when it is ready and classifies it against the state as it is
now ([`Node::classify`], D44). A message that classifies as `Drop` or `Full` ends there, with no
journal entry.

### Carrying out effects

| Effect            | How it runs                                            | If it fails                                                   |
| ----------------- | ------------------------------------------------------ | ------------------------------------------------------------- |
| `Sign`            | at once, with the operator key                         | it cannot                                                     |
| `Note`            | at once: one log line, one line in the note feed       | the node goes on without the line                             |
| `Gossip`          | sign an envelope, then publish it in a task            | the attempt is done; the machine can schedule a later re-send |
| `Run`             | a task that waits for a place, then a blocking thread  | again after 5 s, doubling to 60 s                             |
| `Submit`          | a task around the chain writer (chapter 13)            | again after 30 s, doubling to 10 min                          |
| `Fetch`           | a task: read the bytes, check the hash, store the blob | again after 30 s, doubling to 60 s                            |
| `FetchBlobs`      | a task around the network's fetch                      | it answers `FetchFailed`                                      |
| `ReadEligibility` | a task with the read's own time limit                  | it answers "not known"                                        |

Each retry loop retries one named thing for as long as the machine owes the effect, and stopping the
work ends it (chapter 11, D41). Every task is remembered under its E3, with its scope, a handle to
abort it and, for a job, a cancel flag that reaches the blocking work ([`Task`]). Aborting a tokio
task does not stop a blocking thread or a child process, so the flag is what stops a prover.

Jobs wait for a place ([`Slots`]). Jobs that make proofs have their own places, because one can run
for hours and hold gigabytes; checks have another set, because deadlines wait on them: a key check
must finish before the key cutoff and does not queue behind a proof ([`Work::proves`]). A job keeps
its place until its blocking work has really ended.

### The first catch-up

After a restart the outbox holds effects from the last run. The loop keeps them aside until the
chain reader has read every confirmed block and sends [`Event::CaughtUp`]. Then, once:

1. **It checks that it read the whole registry** (D59). Operators come only from logs, so the reader
   also reads the registry's operator count at the same block. If the counts differ, the node stops
   and says how to repair it. If the journal is already past that block, as behind an RPC node that
   lags, the counts cannot be compared, and the node skips the check until its next start.
2. **It runs the recovered effects the machine still owes**, and acknowledges the others (D54).
3. **It lifts an old drain setting**, if this start did not ask to drain.
4. **It starts the nonce keeper**, which frees transactions that no call drives any more (chapter
   13).

### Essential tasks

The chain reader ([`read_chain`]), the operator refresh ([`refresh_each_window`]) and the nonce
keeper must run as long as the node does. If one ends or panics, or the network's inbox closes, the
loop returns an error and the process ends: a supervisor can restart a node, but nothing repairs one
that runs on without its chain reader. The reader is strict only at a start. Until the first
catch-up, an RPC node that gives nothing for the startup timeout ends the process; after it, the
reader waits out any outage ([`Startup`]).

### Stopping

A stop aborts the essential tasks, so nothing new starts, then stops every effect task and cancels
the jobs, waiting up to 5 seconds for them. The network says goodbye to its peers, and on a clean
stop the engine writes its checkpoint (chapter 4). Unfinished effects stay in the outbox, and the
next start runs those still owed after its catch-up.

## Read the code

1. [`runtime::run`]: the `loop` first, then the setup above it.
2. [`Effects::dispatch`]: one arm per effect.
3. [`Effects::run`]: a job's whole life, with its place, its retries and its cancel flag.

## See it run

In the playground:

- [Crash the aggregator in the middle of the DKG](https://theinterfold.github.io/ciphernode/playground/#scenario/aggregator-crash):
  after the restart, the recovered work waits for the chain to catch up.

In the tests:

- [`recovered_work_waits_for_the_first_catch_up`]
- [`a_node_that_read_fewer_operators_than_the_registry_lists_ends`]
- [`a_reader_that_panics_ends_the_node`]
- [`an_outage_after_the_first_catch_up_does_not_end_the_node`]

---

Previous: [11. Endings](11-endings.md) · [Contents](README.md) · Next:
[13. The chain adapter](13-chain.md)

[`runtime::run`]: ../../crates/ciphernode/node/src/runtime.rs#L156
[`Event`]: ../../crates/ciphernode/node/src/runtime.rs#L143
[`Event::CaughtUp`]: ../../crates/ciphernode/node/src/runtime.rs#L151
[`refresh_each_window`]: ../../crates/ciphernode/node/src/runtime.rs#L433
[`Startup`]: ../../crates/ciphernode/node/src/runtime.rs#L511
[`read_chain`]: ../../crates/ciphernode/node/src/runtime.rs#L535
[`Slots`]: ../../crates/ciphernode/node/src/effects.rs#L82
[`Task`]: ../../crates/ciphernode/node/src/effects.rs#L103
[`Effects::dispatch`]: ../../crates/ciphernode/node/src/effects.rs#L179
[`Effects::stop_ended`]: ../../crates/ciphernode/node/src/effects.rs#L217
[`Effects::run`]: ../../crates/ciphernode/node/src/effects.rs#L276
[`Admission`]: ../../crates/protocol/src/node.rs#L741
[`Work::proves`]: ../../crates/protocol/src/node.rs#L358
[`Node::classify`]: ../../crates/protocol/src/node.rs#L1177
[`Inbox`]: ../../crates/ciphernode/p2p/src/inbox.rs#L57
[`recovered_work_waits_for_the_first_catch_up`]:
  ../../crates/ciphernode/node/src/runtime/tests.rs#L232
[`a_reader_that_panics_ends_the_node`]: ../../crates/ciphernode/node/src/runtime/tests.rs#L395
[`a_node_that_read_fewer_operators_than_the_registry_lists_ends`]:
  ../../crates/ciphernode/node/src/runtime/tests.rs#L429
[`an_outage_after_the_first_catch_up_does_not_end_the_node`]:
  ../../crates/ciphernode/node/src/runtime/tests.rs#L566
