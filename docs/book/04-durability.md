# 4. Durability

> **Part II · The core.** One step is one store transaction: the input, the effects it caused and,
> now and then, a snapshot. A restart replays the inputs and runs the unfinished effects again.

## One step, one transaction

The [`Engine`] wraps a machine and a [`Store`]. For every input, [`Engine::step`] does this:

1. It encodes the input with its time.
2. It steps the machine, in memory.
3. It gives each returned effect a key: the step's number and the effect's index ([`EffectKey`]).
4. If a snapshot is due, it encodes the whole machine. The node asks for one every 100 steps
   ([`snapshot_every`]).
5. It commits all of this at once, as one [`Step`]:

   ```rust
   pub struct Step {
       pub seq: u64,
       pub entry: Vec<u8>,                     // the input and its time
       pub effects: Vec<(EffectKey, Vec<u8>)>, // what the step asked for
       pub snapshot: Option<Vec<u8>>,          // the whole state, when due
       pub answers: Option<EffectKey>,         // the effect this input answers, which ends here
   }
   ```

6. Only then does it hand the effects to the runtime.

So no effect runs before the step that asked for it is on disk, and no state exists on disk without
the effects it owes. The store is [`Journal`]: one redb file with three tables, the journal, the
snapshot and the outbox (D2). [`Journal::commit_step`] is one write transaction. A new snapshot
replaces the old one and deletes the journal entries it covers ([`keep_snapshot`]).

If the commit fails, the machine in memory has already stepped and may be ahead of the disk. So
[`Engine::apply`] takes the engine by value: the engine is gone with the error, the node stops, and
the next start reads the store. No code path continues on a state the disk does not hold.

The journal stays small for three reasons. Admission refuses useless messages before they reach it
(chapter 7). Keys, shares and proofs are blobs, of which the state holds the hashes (chapter 5). And
secrets stay sealed outside the state.

## The outbox

An effect stays in the outbox until it ends, in one of three ways:

- **It is answered.** [`Engine::answer`] removes the effect in the same transaction that journals
  the answer, so a crash cannot leave an answered effect to run again.
- **It finishes without an answer.** The runtime calls [`Engine::acknowledge`] after a gossip
  attempt (even a failed one), a submission the writer considers finished, or a note.
- **The node no longer owes it.** The E3 moved on, and the runtime stops the work and acknowledges
  it (chapters 11 and 12).

This replaces the earlier node's recovery records and its flag that told each actor not to act
during replay (chapter 2): here replay only rebuilds the state, because the effects were committed
with their steps.

## A restart

[`Engine::open`] rebuilds the node from the store ([`recover`]):

1. It decodes the snapshot, or starts from an empty `Node` when there is none.
2. It steps the machine through every journal entry after the snapshot, with the time each entry
   recorded, and throws the returned effects away. They were committed with their steps.
3. It returns the outbox: the effects still pending.

The runtime does not run those effects at once. It first lets the chain reader catch up, because an
E3 may have moved on while the node was away. Then it asks the machine which effects it still owes
([`Node::owes`]), runs those, and acknowledges the rest (D54).

A clean stop calls [`Engine::checkpoint`], which leaves one snapshot and the outbox, and no journal
(D61). That matters for upgrades: [`ENCODING_VERSION`] names the encoding of the journal and the
snapshots, and a node refuses a data directory written in another one (chapter 16). There are no
migrations before the first release (D26).

## What a crash costs

| The node stops…                                                     | The store holds                 | After the restart                                                            |
| ------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| before a step commits                                               | the step before                 | Recovery has no record of this input; another delivery depends on its source |
| after the commit, before its effects ran                            | the step and its effects        | Still-owed effects run from the outbox                                       |
| after an effect ran, before its answer or acknowledgement committed | the effect, still in the outbox | It can run a second time if still owed                                       |

Recovery therefore depends on the source. The chain reader starts at the block of the last log the
machine applied, and the machine skips positions it already applied. A pending job can run again.
Peer gossip has no durable receipt: a missed announcement gets another chance only if a copy reaches
this node while it can still use it (chapter 7).

An effect that runs twice is safe. A job reuses its cryptographic inputs and cached proofs (chapter
15), and the machine takes one result for the phase that waited. Signatures are taken once. A
receiver applies the same admission rule to each copy of a gossip message. The writer checks
contract state before it sends a call again, though a repeated key chunk can cost gas (chapter 13).
Fetched bytes are stored by their hash. So the outbox makes unfinished work retryable across
crashes; it does not promise exactly one external action.

## Read the code

1. [`Engine::step`]: the six points above.
2. [`recover`] and [`replay`]: a restart in 40 lines.
3. [`Journal::commit_step`] and [`keep_snapshot`]: the transaction itself.
4. [`Event`], and the `match` on it in the run loop: where `apply`, `answer` and `acknowledge` are
   called.

## See it run

In the playground:

- [Crash the aggregator in the middle of the DKG](https://theinterfold.github.io/ciphernode/playground/#scenario/aggregator-crash):
  party 0 crashes while it deals its shares. It replays its journal, catches up with the chain, and
  runs the effects of its outbox again.

In the tests:

- [`a_restart_restores_the_state_and_the_unacknowledged_effects`]
- [`a_failed_commit_leaves_the_store_at_the_previous_step`]
- [`recovered_work_waits_for_the_first_catch_up`]
- [`a_node_that_crashes_at_random_steps_ends_where_an_uncrashed_node_ends`]: in the simulator, a
  node that crashes before random steps ends in the same state as a copy that never crashed.

---

Previous: [3. The machine](03-the-machine.md) · [Contents](README.md) · Next:
[5. Blobs](05-blobs.md)

[`Engine`]: ../../crates/ciphernode/engine/src/lib.rs#L140
[`Store`]: ../../crates/ciphernode/engine/src/lib.rs#L54
[`Step`]: ../../crates/ciphernode/engine/src/lib.rs#L34
[`EffectKey`]: ../../crates/ciphernode/engine/src/lib.rs#L22
[`Engine::step`]: ../../crates/ciphernode/engine/src/lib.rs#L180
[`Engine::apply`]: ../../crates/ciphernode/engine/src/lib.rs#L165
[`Engine::answer`]: ../../crates/ciphernode/engine/src/lib.rs#L171
[`Engine::acknowledge`]: ../../crates/ciphernode/engine/src/lib.rs#L224
[`Engine::open`]: ../../crates/ciphernode/engine/src/lib.rs#L151
[`Engine::checkpoint`]: ../../crates/ciphernode/engine/src/lib.rs#L231
[`recover`]: ../../crates/ciphernode/engine/src/lib.rs#L87
[`replay`]: ../../crates/ciphernode/engine/src/lib.rs#L108
[`snapshot_every`]: ../../crates/ciphernode/node/src/launch.rs#L238
[`Journal`]: ../../crates/state/journal/src/lib.rs#L20
[`Journal::commit_step`]: ../../crates/state/journal/src/lib.rs#L53
[`keep_snapshot`]: ../../crates/state/journal/src/lib.rs#L89
[`Node::owes`]: ../../crates/protocol/src/node.rs#L854
[`Event`]: ../../crates/ciphernode/node/src/runtime.rs#L143
[`ENCODING_VERSION`]: ../../crates/protocol/src/lib.rs#L33
[`a_restart_restores_the_state_and_the_unacknowledged_effects`]:
  ../../crates/ciphernode/engine/src/lib.rs#L361
[`a_failed_commit_leaves_the_store_at_the_previous_step`]:
  ../../crates/ciphernode/engine/src/lib.rs#L424
[`recovered_work_waits_for_the_first_catch_up`]:
  ../../crates/ciphernode/node/src/runtime/tests.rs#L232
[`a_node_that_crashes_at_random_steps_ends_where_an_uncrashed_node_ends`]:
  ../../crates/testing/sim/src/tests/crashes.rs#L75
