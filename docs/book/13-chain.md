# 13. The chain adapter

> **Part IV · The shell.** Reading: confirmed logs become facts, in order. Writing: a call is
> finished when the chain says so, never when the node thinks so.

## Where it starts

The machine knows the chain only as the facts it is given and the `Submit` effects it emits. This
adapter stands between them and one RPC node: a reader turns confirmed logs into facts, a writer
turns each `Submit` into transactions, and a wallet owns the operator's account. The reader and the
writer use the same confirmation depth, and each reads up to its own **confirmed head**: the latest
height it sees, minus that depth.

## What the node has to decide

- **What counts as having happened.** The newest blocks can still be replaced, and a fact the
  machine has applied cannot be taken back.
- **What a log leaves out.** Some facts need contract state that their log does not carry.
- **When a call is finished.** A node can crash after it sends, another node can make the same call
  first, and an RPC node can lag behind the chain.
- **What to do with a stuck transaction.** One transaction on low fees holds up every later one of
  the account.
- **Whom to believe.** Everything here comes from one RPC node.

## The design

### Reading confirmed logs

[`Reader::poll`] reads up to the confirmed head only. It asks for the logs of the contracts it reads
over the next range of blocks, and decodes them ([`decode`]). A range the provider refuses as too
wide is narrowed, and stays narrow for the rest of the run ([`Reader::fetch`], D40). If a log named
a randomness provider or a slashing manager the reader did not know, it adds that contract and reads
the same blocks again, since that contract's logs were filtered out. The cursor moves only once
every read has succeeded, so a failed poll delivers no partial batch. A log can still arrive twice,
after a failed poll or a restart: the machine skips every log at or before the last position it
applied ([`Node::apply_chain`]).

Over a WebSocket the reader asks the chain node to announce new logs of its contracts, as the
earlier node did, and reads when one is announced. It still reads at least once a minute
([`LONGEST_WAIT`]), so a missed announcement delays a log instead of hiding it. Over HTTP it simply
polls ([`Reader::wait`], D30).

### Facts that need contract state

The decoder ([`Decoder`]) keeps only the facts the machine acts on, and leaves the other events on
the chain for forensic tools (D37). Some of the kept logs do not carry everything the machine needs.
The decoder marks them as a [`PendingRead`], and the reader fills them in with view calls at the
confirmed head ([`Reader::read`]), so it needs no archival state:

| Log                                  | Also read from the contracts                                       |
| ------------------------------------ | ------------------------------------------------------------------ |
| `E3Requested`                        | ticket price, committee deadline, seed if there is one, DKG window |
| `SortitionCommitteeFinalized`        | DKG deadline, DKG window                                           |
| `RandomnessFulfilled`                | the seed and the ticket deadline                                   |
| `CommitteeProofPublished`            | compute deadline                                                   |
| `CiphertextOutputReferencePublished` | decryption deadline                                                |

Reading at the confirmed head rather than at the log's block has one consequence: accepting
randomness moves the committee deadline, so a request read after that can already carry the seed and
the moved deadline.

A request is several logs of one transaction. The registry logs the fold-attestation context and the
owner cap before the Interfold logs `E3Requested`, and the decoder pairs them. A request whose
crypto configuration this build does not admit gives no fact, so the machine creates no E3 for it
([`Decoder::requested`]). The roster is not a log field: the decoder reads it, with each member's
key commitments, from the key proof's public inputs ([`decode::roster`]). And a recognized log that
the decoder cannot read, such as one with an unknown stage, stops the node, because the fact would
be unsafe to apply ([`DecodeError`]). An unrecognized topic is skipped.

### Delivering a call

[`Writer::submit`] turns one `Submit` effect into its contract calls ([`calls`]) and delivers them
in order. Most are one call. Publishing a key is `publishCommittee` with the proof, then one
`publishCommitteePublicKey` per chunk of the key's bytes. [`deliver`] repeats [`attempt`] until the
chain says the call is finished, waiting 30 seconds and doubling to 10 minutes. The waits do not
jitter (D34), because members already take turns 30 seconds apart; the earlier node capped its
settlement retries at 30 minutes, with up to 10% jitter.

An attempt first runs the call, without sending, against the confirmed head, so the writer agrees
with the reader about what has happened. If the call passes, its gas is estimated at the newest
block, where it will run (D57). When the newest blocks refuse a call that the confirmed state takes,
the attempt ends "not yet" ([`Estimate::NotYet`]): those blocks can still be replaced, so the node
neither sends nor counts the call as done. Otherwise it sends and waits for a confirmed receipt. A
transaction that reverts on chain is not an answer either: the next attempt asks the chain again.

### The chain says when a call is finished

Each contract function has its own reading of its reverts ([`reverts.rs`], D39), with three answers
([`reverts::Verdict`]):

| Answer     | Meaning                                                                 | The delivery               |
| ---------- | ----------------------------------------------------------------------- | -------------------------- |
| `Retry`    | It is too early, or the chain node has not seen that it is time         | waits and tries again      |
| `Applied`  | The chain already has what the call asks for, from this node or another | is done                    |
| `Obsolete` | The chain can no longer take this call                                  | ends, with what follows it |

For `markE3Failed` ([`mark_failed`]), "the failure condition is not met" and "still in the grace
period" are `Retry`, "already failed" is `Applied`, and "already complete" is `Obsolete`. A revert
the function does not list is tried again for as long as the node owes the call, because a paused
contract or a lagging chain node passes.

So a later turn (chapter 11), or an outbox retry after a crash (chapter 4), finishes without sending
when the confirmed state already answers the call. Two nodes that check before either transaction
lands can both broadcast. And a finished submission does not mean that this operator's transaction
landed: another node may have done the work, or the call may have become obsolete.

### Key chunks are only logs

A chunk of the public key changes no contract state, so no revert will ever say "you sent this
already" (D58). Before each chunk the node looks for its own copy in the logs since the block that
finalized the committee ([`Wallet::key_chunk`]): a confirmed copy is done, an unconfirmed one waits,
and a missing one goes out. If the logs cannot be read, the chunk goes out too, because a repeated
chunk costs only gas. Chunks also go out when another aggregator's `publishCommittee` landed first
(D35): readers of the key keep any complete copy whose commitment matches the chain's.

### The operator's account

The [`Wallet`] runs calls at the same time; only choosing a nonce and broadcasting take turns
([`Wallet::send`]). Every unmined transaction is kept by nonce in a file, written before the
broadcast, so a restart still knows it ([`Unmined`]), and a new call never takes a kept nonce,
whatever the chain node's pending count says. A call sent again reuses its nonce with higher fees
([`replacement`]), so it never queues behind its own earlier copy.

A transaction whose call nobody sends any more, because the runtime stopped its effect, could sit on
low fees for ever, and every later transaction of the account would wait behind it. So a call counts
as driven while a delivery runs, its waits included ([`Wallet::drive`]). Once a minute the wallet
looks, and a nonce it finds undriven twice in a row is replaced by an empty transaction to the
account itself ([`Wallet::free_abandoned`], D60).

### Whom the node believes

One type opens every connection ([`Endpoint`]). Reading uses the URL's own transport, and a
WebSocket reconnects for the life of the node. Sending always uses HTTP to the same chain node, as
the earlier node did, because a receipt wait over a WebSocket would leave a new-block subscription
open for good (D30).

The node believes that one RPC node: its logs, its receipts, and the reverts that end a call's
retries (D53). A dishonest one can make the node miss anything, or take part in anything. Checking
each answer against a second, independent endpoint is the known design for a node that should not
trust its RPC, and it is not built.

## Read the code

1. [`Reader::poll`]: one read, from the cursor to the confirmed head.
2. [`attempt`] and [`read_revert`]: one try at one call.
3. [`reverts.rs`], whole: 180 lines that hold everything the node knows about the contracts' errors.
4. [`Wallet::send`]: the nonce rules, with a comment for each.

## See it run

The playground models the contracts instead of running this adapter. In
[The key publisher's writer stalls](https://theinterfold.github.io/ciphernode/playground/#scenario/writer-stalls),
party 0 cannot reach the chain: its calls stay in its outbox, and the next member publishes the key.

The tests implement the two traits between this logic and alloy in memory: [`Rpc`], what the reader
needs from a chain node, and [`Account`], what the writer needs from the account.

- [`a_poll_reads_the_blocks_the_head_has_confirmed`]
- [`a_range_the_provider_rejects_is_learned_for_good`]
- [`a_call_goes_on_through_a_revert_it_cannot_place`]
- [`a_call_the_newest_blocks_refuse_waits_for_them_to_be_confirmed`]
- [`the_chunks_the_chain_has_are_not_sent_again`]
- Against a real `anvil`: [`an_abandoned_transaction_does_not_hold_up_later_ones`].

---

Previous: [12. The runtime](12-runtime.md) · [Contents](README.md) · Next:
[14. The network adapter](14-network.md)

[`Reader::poll`]: ../../crates/ciphernode/chain/src/reader.rs#L228
[`Reader::fetch`]: ../../crates/ciphernode/chain/src/reader.rs#L275
[`Reader::wait`]: ../../crates/ciphernode/chain/src/reader.rs#L306
[`Reader::read`]: ../../crates/ciphernode/chain/src/reader.rs#L380
[`Rpc`]: ../../crates/ciphernode/chain/src/reader.rs#L54
[`LONGEST_WAIT`]: ../../crates/ciphernode/chain/src/reader.rs#L26
[`PendingRead`]: ../../crates/ciphernode/chain/src/decode.rs#L69
[`DecodeError`]: ../../crates/ciphernode/chain/src/decode.rs#L119
[`decode`]: ../../crates/ciphernode/chain/src/decode.rs#L140
[`Decoder`]: ../../crates/ciphernode/chain/src/decode.rs#L152
[`Decoder::requested`]: ../../crates/ciphernode/chain/src/decode.rs#L383
[`decode::roster`]: ../../crates/ciphernode/chain/src/decode.rs#L438
[`Account`]: ../../crates/ciphernode/chain/src/writer.rs#L120
[`Estimate::NotYet`]: ../../crates/ciphernode/chain/src/writer.rs#L96
[`Writer::submit`]: ../../crates/ciphernode/chain/src/writer.rs#L177
[`deliver`]: ../../crates/ciphernode/chain/src/writer.rs#L226
[`attempt`]: ../../crates/ciphernode/chain/src/writer.rs#L243
[`read_revert`]: ../../crates/ciphernode/chain/src/writer.rs#L286
[`calls`]: ../../crates/ciphernode/chain/src/writer.rs#L310
[`reverts.rs`]: ../../crates/ciphernode/chain/src/writer/reverts.rs
[`reverts::Verdict`]: ../../crates/ciphernode/chain/src/writer/reverts.rs#L23
[`mark_failed`]: ../../crates/ciphernode/chain/src/writer/reverts.rs#L126
[`Wallet`]: ../../crates/ciphernode/chain/src/wallet.rs#L39
[`Unmined`]: ../../crates/ciphernode/chain/src/wallet.rs#L78
[`replacement`]: ../../crates/ciphernode/chain/src/wallet.rs#L168
[`Wallet::key_chunk`]: ../../crates/ciphernode/chain/src/wallet.rs#L358
[`Wallet::send`]: ../../crates/ciphernode/chain/src/wallet.rs#L395
[`Wallet::drive`]: ../../crates/ciphernode/chain/src/wallet.rs#L485
[`Wallet::free_abandoned`]: ../../crates/ciphernode/chain/src/wallet.rs#L493
[`Endpoint`]: ../../crates/ciphernode/chain/src/link.rs#L45
[`Node::apply_chain`]: ../../crates/protocol/src/node.rs#L867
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
