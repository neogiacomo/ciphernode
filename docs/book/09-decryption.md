# 9. Decryption

> **Part III · The life of an E3.** In the node, decryption is one small state machine per E3. The
> chain's key fact creates it and supplies every value it trusts. The ciphertext arrives through an
> effect, every member keeps the roster's shares, and failover picks the member that publishes.
> Restarts and retries come from the engine, not from decryption code.

## Where it starts

The `KeyPublished` fact ends the DKG and creates the E3's [`Decryption`] ([`E3::key_published`]).
Nothing more happens until the requester's ciphertext is ready. Then the `CiphertextReady` fact
starts the work, and the E3 ends with `StageChanged(Complete)`, or with a failure after the
decryption deadline (chapter 11).

## What the node has to decide

Four questions shape the code:

- **Which key?** The node's DKG may have accepted another roster than the one the chain published,
  or may have failed locally. The node must decide whether its sealed key is usable at all.
- **Which bytes?** A member must make shares only of the ciphertext the chain named, never of bytes
  that a peer hands it.
- **Who publishes?** One member combines the shares and submits the plaintext. It can stall or
  crash, and the others must replace it without exchanging a message about it.
- **What survives?** The ciphertext comes from an availability layer outside the chain, and a
  share's proof can take long. A restart or a slow fetch must cost only this E3.

## The design

### One chain fact is the authority

[`ChainFact::KeyPublished`] carries everything decryption trusts: the committee in the registry's
order, the key's commitment, the roster, and each roster member's [`KeyAnchor`]. The chain decoder
reads the roster and the anchors out of the key proof's public inputs ([`decode::roster`]), so they
are exactly what the contract verified.

From the node's own state, a [`Handover`] adds the members the chain expelled, the members this node
convicted (chapter 10), and, on one condition, its sealed decryption key:

```rust
let same_roster = dkg.roster_members().as_ref() == Some(&roster);
let key = dkg.decryption_key().filter(|_| same_roster);
```

A node that summed its key over another roster sends no shares. It still collects the others' shares
and can aggregate them ([`decryption_gets_this_node_s_key_only_for_the_roster_it_summed`]). The rule
cuts the other way too: a node whose DKG failed locally, because it restarted or read the chain
late, still decrypts if the chain published the roster its key was summed over
([`a_key_read_after_the_local_deadline_still_gets_this_node_s_key`]). What the node's DKG concluded
does not matter; the chain's fact does. Gossip never supplies the roster, the commitments or the
anchors (D18).

### The ciphertext is an effect

The `CiphertextReady` fact ([`ChainFact::CiphertextReady`]) carries a [`DataRef`], the bytes' hash
and a locator in the availability layer's own encoding, and the decryption deadline. The machine
never reads the locator. [`Decryption::ciphertext_ready`] emits a `Fetch` effect, and the runtime
does the rest ([`Effects::fetch`]): it retrieves the bytes, checks that they hash to the chain's
value, stores them as a blob, and answers `Fetched`, trying again every 30 to 60 seconds until it
can.

A slow availability layer therefore delays only this E3, and another availability layer needs a
reader, not a change to the machine (D23, D62). Since a member makes shares only of fetched bytes, a
peer can never hand it something to decrypt.

The same step computes the contract's decryption domain ([`decryption_domain`]), which every C6
proof binds. The contract recomputes the domain in Solidity, so the Rust encoding must match it byte
for byte; two tests pin it (chapter 17).

### Any member can aggregate

A roster member with a usable key makes its shares once the bytes are here
([`Decryption::ciphertext_fetched`]): a share and a C6 proof for each ciphertext in the payload,
signed and gossiped as `DecryptionShares`. Every member, in the roster or not, keeps the first
correctly signed shares of each roster member that the chain has not expelled
([`Decryption::admits`]). It can refuse a message before it fetches any blob the message names
(chapter 7).

Since every member holds the shares, any member can aggregate, even one outside the roster:
combining needs no key. The same [`Failover`] as in the DKG (chapter 8) picks the aggregator from
the whole committee. Its budget is 10 minutes ([`PLAINTEXT_BUDGET`]), counted from when this node
has both the fetched ciphertext and the shares of T + 1 roster members. Each node runs the rule on
its own clock, so two members can act as the aggregator for a while. One that has started finishes,
and the chain accepts the first valid plaintext.

In the run of [Appendix E](appendix-e-one-e3.md), where parties 0 and 1 form the roster, party 0 had
its own shares and party 1's at second 100,504, checked both, and submitted the plaintext two
seconds later. Party 2 had fetched the ciphertext and kept both shares: had the others stalled, it
would have published without a key of its own.

### What the aggregator checks

[`Decryption::advance`] checks the shares of every roster member that are here, its own included,
and combines the first T + 1 valid ones in committee order. A share counts only if its C6 proof
verifies and binds what arrived ([`c6_binds`], D27): this domain, this ciphertext, this share, and
the two key commitments that the chain recorded for its sender. A member that forwards another
member's valid proof gains nothing.

Bytes that do not match their proof just leave their sender out. A signed proof that fails is
evidence: its sender is left out and accused (chapter 10, D28). The aggregator waits for other
shares while T + 1 valid ones are still possible, and gives up once they are not
([`DecryptionFailure`]). That failure is local: the chain fails the E3 only after its deadline
(chapter 11).

### Restarts and retries come from the engine

The earlier node, which the upstream design notes still describe, kept decryption correct across
restarts with machinery of its own: a key-authority projection rebuilt from the retained chain log
on start, saved C6 work revalidated in every phase, results redelivered under fresh tokens, a
re-send schedule for shares, and a durable publication intent for the writer.

This node has none of it. The `KeyPublished` fact is applied like any other input, so replaying the
journal rebuilds the decryption (chapter 4). The outbox runs again whatever was not acknowledged,
whether the fetch, a job or the submission, and a repeated answer changes nothing
([`bytes_fetched_twice_start_decryption_once`]). Shares go again under the one re-send rule of every
message (chapter 7, D19), and the plaintext leaves as an ordinary `Submit` (chapter 13).

## Read the code

1. [`E3::key_published`]: the handover, and the test for "the same roster". [`decode::roster`] shows
   where the roster and the anchors come from.
2. [`Decryption::ciphertext_ready`] and [`Effects::fetch`]: the domain and the fetch.
3. [`Decryption::advance`]: the aggregator, from the first share to the submission.
4. [`c6_binds`]: everything a share's proof must name.

## See it run

In the playground:

- [A quiet E3](https://theinterfold.github.io/ciphernode/playground/#scenario/quiet): **Run to**
  "has its ciphertext", then step through the decryption shares to the published plaintext. Appendix
  E traces the same run.

In the tests:

- [`the_aggregator_combines_exactly_t_plus_one_valid_shares`]
- [`a_failed_share_waits_for_a_backup`]
- [`the_next_member_aggregates_when_the_aggregator_s_budget_runs_out`]
- In the simulator, with real threshold BFV and placeholder proofs:
  [`with_real_threshold_bfv_the_committee_decrypts_the_requester_s_message`].

---

Previous: [8. The DKG](08-dkg.md) · [Contents](README.md) · Next:
[10. Accusations](10-accusations.md)

[`ChainFact::KeyPublished`]: ../../crates/protocol/src/node.rs#L160
[`ChainFact::CiphertextReady`]: ../../crates/protocol/src/node.rs#L172
[`DataRef`]: ../../crates/protocol/src/node.rs#L242
[`KeyAnchor`]: ../../crates/protocol/src/dkg/mod.rs#L70
[`E3::key_published`]: ../../crates/protocol/src/e3.rs#L391
[`Decryption`]: ../../crates/protocol/src/decryption/mod.rs#L172
[`Handover`]: ../../crates/protocol/src/decryption/mod.rs#L123
[`DecryptionFailure`]: ../../crates/protocol/src/decryption/mod.rs#L114
[`PLAINTEXT_BUDGET`]: ../../crates/protocol/src/decryption/mod.rs#L36
[`Decryption::ciphertext_ready`]: ../../crates/protocol/src/decryption/mod.rs#L243
[`Decryption::ciphertext_fetched`]: ../../crates/protocol/src/decryption/mod.rs#L262
[`Decryption::admits`]: ../../crates/protocol/src/decryption/mod.rs#L300
[`Decryption::advance`]: ../../crates/protocol/src/decryption/mod.rs#L442
[`Failover`]: ../../crates/protocol/src/failover.rs#L20
[`decryption_domain`]: ../../crates/protocol/src/decryption/domain.rs#L25
[`decode::roster`]: ../../crates/ciphernode/chain/src/decode.rs#L438
[`Effects::fetch`]: ../../crates/ciphernode/node/src/effects.rs#L405
[`c6_binds`]: ../../crates/ciphernode/jobs/src/decryption.rs#L247
[`the_aggregator_combines_exactly_t_plus_one_valid_shares`]:
  ../../crates/protocol/src/decryption/tests.rs#L264
[`a_failed_share_waits_for_a_backup`]: ../../crates/protocol/src/decryption/tests.rs#L283
[`the_next_member_aggregates_when_the_aggregator_s_budget_runs_out`]:
  ../../crates/protocol/src/decryption/tests.rs#L347
[`bytes_fetched_twice_start_decryption_once`]: ../../crates/protocol/src/decryption/tests.rs#L370
[`decryption_gets_this_node_s_key_only_for_the_roster_it_summed`]:
  ../../crates/protocol/src/dkg/tests/aggregation.rs#L312
[`a_key_read_after_the_local_deadline_still_gets_this_node_s_key`]:
  ../../crates/protocol/src/dkg/tests/aggregation.rs#L348
[`with_real_threshold_bfv_the_committee_decrypts_the_requester_s_message`]:
  ../../crates/testing/sim/src/tests/decryption.rs#L79
