# 5. The blockchain

> **Part II · The mechanisms.** The contracts are the referee, and the node reaches them through one
> RPC endpoint. Reading turns confirmed logs into facts, in order. Writing ends when the chain says
> that a call is finished, and never when the node thinks it is.

## The referee

Chapter 3 kept saying that the chain decides. This chapter is about the node's side of that
arrangement, and it is a narrow one. The machine knows the chain only as the facts it is given and
the `Submit` effects it emits. Between those and the chain stand three parts of the shell. A
**reader** turns confirmed logs into chain facts. A **writer** turns each `Submit` into
transactions. A **wallet** owns the operator's account. All three talk to a single RPC endpoint.

These are the contracts on the other side, with what the node reads from each and what it calls.

| Contract              | The node reads from it                                                          | The node calls                                                                       |
| --------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Interfold`           | requests, stage changes, the reference to the ciphertext, failures, settlements | `publishPlaintextOutput`, `markE3Failed`, `processE3Failure`                         |
| `CiphernodeRegistry`  | listed operators, the finalized committee, the published key, expulsions        | `submitTicket`, `finalizeCommittee`, `publishCommittee`, `publishCommitteePublicKey` |
| `BondingRegistry`     | each operator's activity, ticket balance and bond owner                         | `refreshOperatorStatus`                                                              |
| `SlashingManager`     | the release of an E3, after which nobody can accuse about it                    | `proposeSlash`                                                                       |
| a randomness provider | that the randomness came; the seed itself is read from the registry             | nothing                                                                              |
| `NodeReleaseRegistry` | the node release that the chain requires                                        | `acknowledgeNodeRelease`                                                             |

## Reading only what is confirmed

The newest blocks of a chain can still be replaced, and a fact that the machine has applied cannot
be taken back. So the reader never looks at the newest blocks. It reads up to the **confirmed
head**, which is the latest block it can see minus a configured number of confirmations.

It asks for the logs of the contracts it follows over the next range of blocks, and decodes them
into facts. Three details make that dependable. The reader's position moves forward only when every
read of a round has succeeded, so a round that fails delivers nothing and no half of a batch. A log
can still arrive twice, after a failed round or a restart, and the machine skips any log at or
before the last position it applied (chapter 2). And when a provider refuses a range of blocks as
too wide, the reader narrows it and keeps it narrow for the rest of the run (D40).

Over a WebSocket, the reader asks the endpoint to announce new logs, and reads when one is
announced. It still reads at least once a minute, so a missed announcement delays a log and never
hides it. Over plain HTTP it polls (D30).

### Facts that need more than their log

Some logs do not carry everything that the machine needs. The reader completes them with read calls
at the confirmed head, which means that it needs no archive node.

| Log                                  | Also read from the contracts                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `E3Requested`                        | the ticket price, the committee deadline, the seed if there is one, the DKG window |
| `SortitionCommitteeFinalized`        | the DKG deadline and the DKG window                                                |
| `RandomnessFulfilled`                | the seed and the ticket deadline                                                   |
| `CommitteeProofPublished`            | the compute deadline                                                               |
| `CiphertextOutputReferencePublished` | the decryption deadline                                                            |

Reading at the confirmed head, and not at the log's own block, has one visible consequence. By the
time a request is read, the registry may already have accepted its randomness, so a request can
arrive with its seed already in it and a deadline that has already moved.

The reader keeps only the logs that the machine acts on and leaves the others on the chain, where a
forensic tool can read them (D37). A request whose crypto configuration this release does not admit
gives no fact at all, so the machine never creates an E3 for it. The roster is not a field of any
log: the reader takes it, with each member's anchors, out of the public inputs of the key proof. And
a log that the reader recognizes but cannot decode, such as one with an unknown stage, stops the
node, because applying a half-understood fact would be unsafe.

### Reading the whole registry

Operators are known only from logs, starting at the block where the contracts were deployed, and
nothing in a stream of logs says that part of it is missing. A node that started reading too late
would rank the lottery of chapter 3 from some of the operators, and would submit no ticket if its
own registration were among the missing ones.

So when the reader first catches up after a start, the node compares the number of operators it has
read with the number that the registry reports at the same block. If they differ, the node stops,
with a message that says how to repair it (D59). There is one exception. When the RPC endpoint lags
behind the node's own journal, the two numbers cannot be compared, and the check waits for the next
start.

### What it costs

Every fact is as late as the confirmations make it, and every decision of chapter 3 that waits for a
chain fact waits that long too.

Confirmations are also the only protection against a reorganization. If the chain replaces more
blocks than the configured depth, the node has already applied facts that are no longer true, and it
has no way to take them back.

## The chain says when a call is finished

Sending a transaction is the easy part. Knowing that the job is done is the hard part. The node can
crash right after it sends. Another member can make the same call first. The RPC endpoint can be
behind the chain. And a call can revert for a reason that will pass by itself in a minute.

The writer's answer is to let the chain say when a call is finished, and never to conclude it from
what the writer itself did (D39). It delivers a call by attempting it again and again, waiting 30
seconds at first and doubling up to 10 minutes, until the chain gives a final answer. The waits have
no random part, since the members already take turns 30 seconds apart (D34).

Each attempt begins by running the call without sending it, against the confirmed head, so that the
writer agrees with the reader about what has happened. If the call would pass, the writer estimates
its gas at the newest block, because that is where it will really run (D57). Then it sends the call
and waits for a confirmed receipt. Sometimes the newest blocks refuse a call that the confirmed
state would take. Those blocks can still be replaced, so the attempt ends with "not yet": the node
neither sends the call nor counts it as done. A transaction that reverts on chain is no answer
either. The next attempt asks the chain again.

When the trial run reverts, the writer reads the revert. Every contract function has its own reading
of its own reverts, and there are three things a revert can mean.

| Answer   | Meaning                                                                      | The delivery               |
| -------- | ---------------------------------------------------------------------------- | -------------------------- |
| Retry    | It is too early, or the chain node has not seen yet that it is time          | waits and tries again      |
| Applied  | The chain already has what the call asks for, from this node or from another | is done                    |
| Obsolete | The chain can no longer take this call                                       | ends, with what follows it |

Take `markE3Failed`. "The failure condition is not met" means retry, "already failed" means applied,
and "already complete" means obsolete. A revert that the function does not list is retried for as
long as the node owes the call, because a paused contract or a lagging chain node will pass.

This is what makes two things from the earlier chapters safe. A later turn (chapter 3) and a retry
from the outbox after a crash (chapter 2) both end without sending anything when the confirmed state
already answers the call.

It also means that a finished submission says nothing about whose transaction landed. Another node
may have done the work, or the call may have lost its point. The machine does not mind, because it
learns the outcome from the reader in either case.

### Key chunks are only logs

One call does not fit this pattern. Publishing the committee's key is `publishCommittee`, with the
proof, followed by the bytes of the key in chunks, one call for each chunk. A chunk changes no
contract state. It is only a log, so no revert will ever say that it was sent already (D58).

Before each chunk the node therefore looks for its own copy in the logs since the block that
finalized the committee. A confirmed copy is done, an unconfirmed one waits, and a missing one goes
out. If the logs cannot be read, the chunk goes out too, because a repeated chunk costs only gas.
Chunks also go out when another aggregator's `publishCommittee` landed first (D35). Whoever reads
the key keeps any complete copy whose commitment matches the chain's.

### What it costs

Checking first is not a lock. Two nodes that both check before either of their transactions lands
will both send, and one of them pays gas for nothing. The same holds for a chunk whose earlier copy
the node could not find.

And a call is only as prompt as its retries. A call that hit a passing problem waits at least 30
seconds, and one that keeps failing settles at one attempt every 10 minutes.

## The operator's account

All of the node's transactions come from one account, and that brings a problem of its own. A single
transaction that sits unmined on low fees holds up every later one, because of its nonce.

The wallet runs calls side by side, and only two things take turns: choosing a nonce and
broadcasting. Every transaction that is not mined yet is written to a file, under its nonce, before
it is broadcast. A restart therefore still knows about it, and a new call never takes a nonce that
the wallet is keeping, whatever the chain node reports as pending. A call that is sent again reuses
its nonce with higher fees, so it never queues behind its own earlier copy.

That leaves a transaction that nobody is pushing any more, because the shell stopped the effect
behind it. Left alone, it could block the account for good. So the wallet counts a call as driven
for as long as a delivery is running, its waits included. It looks once a minute, and a nonce that
it finds undriven twice in a row is replaced by an empty transaction to the account itself (D60).

## Calls the node makes for itself

Two calls belong to no E3. The registries count an operator as active only after it has acknowledged
a release that the chain accepts. So at a start, if the chain does not hold that acknowledgement,
the node sends `acknowledgeNodeRelease` and waits for it before anything else runs (chapter 7).

The other is a refresh. Under a required identity policy, the capacity of a bond owner reads zero
from the start of each 30-day window until its operators refresh. The chain offers no way to read
whether that policy is in force. So the node refreshes its operator in every window, whatever the
policy is (D25).

## Whom the node believes

Everything in this chapter comes from one RPC endpoint: the logs, the receipts, and the reverts that
end the retries of a call. The node believes that endpoint (D53). A dishonest one could make the
node miss anything, or take part in anything.

Checking every answer against a second, independent endpoint is the known design for a node that
should not have to trust its RPC. It is not built. Of everything the node relies on, this is the
largest single assumption, and it is the operator's to manage: the endpoint has to be one that the
operator runs or trusts.

## Read the code

1. [`Reader::poll`]: one round of reading, from the reader's position to the confirmed head.
2. [`attempt`] and [`read_revert`]: one try at one call.
3. [`reverts.rs`], whole: 180 lines that hold everything the node knows about the contracts' errors.
4. [`Wallet::send`]: the rules for nonces, with a comment on each.

## See it run

The playground models the contracts and does not run this part of the shell. In
[The key publisher's writer stalls](https://theinterfold.github.io/ciphernode/playground/#scenario/writer-stalls),
one member cannot reach the chain. Its calls stay in its outbox, and the next member publishes the
key.

In the tests, which stand in for the chain node in memory:

- [`a_poll_reads_the_blocks_the_head_has_confirmed`]
- [`a_range_the_provider_rejects_is_learned_for_good`]
- [`a_call_goes_on_through_a_revert_it_cannot_place`]
- [`a_call_the_newest_blocks_refuse_waits_for_them_to_be_confirmed`]
- [`the_chunks_the_chain_has_are_not_sent_again`]
- [`a_node_that_read_fewer_operators_than_the_registry_lists_ends`]
- Against a real `anvil`: [`an_abandoned_transaction_does_not_hold_up_later_ones`].

---

Previous: [4. The cryptography](04-the-cryptography.md) · [Contents](README.md) · Next:
[6. The network](06-the-network.md)

[`Reader::poll`]: ../../crates/ciphernode/chain/src/reader.rs#L228
[`attempt`]: ../../crates/ciphernode/chain/src/writer.rs#L243
[`read_revert`]: ../../crates/ciphernode/chain/src/writer.rs#L286
[`reverts.rs`]: ../../crates/ciphernode/chain/src/writer/reverts.rs
[`Wallet::send`]: ../../crates/ciphernode/chain/src/wallet.rs#L395
[`a_poll_reads_the_blocks_the_head_has_confirmed`]:
  ../../crates/ciphernode/chain/src/reader/tests.rs#L286
[`a_range_the_provider_rejects_is_learned_for_good`]:
  ../../crates/ciphernode/chain/src/reader/tests.rs#L408
[`a_call_goes_on_through_a_revert_it_cannot_place`]:
  ../../crates/ciphernode/chain/src/writer/tests.rs#L262
[`the_chunks_the_chain_has_are_not_sent_again`]:
  ../../crates/ciphernode/chain/src/writer/tests.rs#L298
[`a_call_the_newest_blocks_refuse_waits_for_them_to_be_confirmed`]:
  ../../crates/ciphernode/chain/src/writer/tests.rs#L352
[`an_abandoned_transaction_does_not_hold_up_later_ones`]:
  ../../crates/ciphernode/chain/src/wallet/anvil_tests.rs#L32
[`a_node_that_read_fewer_operators_than_the_registry_lists_ends`]:
  ../../crates/ciphernode/node/src/runtime/tests.rs#L429
