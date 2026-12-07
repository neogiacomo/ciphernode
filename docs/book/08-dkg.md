# 8. The DKG

> **Part III · The life of an E3.** One `Dkg` takes this node from the finalized committee to the
> published key, in eight steps. Its own progress is one enum, what peers send is kept apart, and
> cutoffs decide how long it waits. One member at a time aggregates, and the chain takes one key.

## The shape

A [`Dkg`] is one member's DKG for one E3. The `CommitteeFinalized` fact creates it ([`Dkg::start`]).
It is over when the chain publishes the key, or when it fails at this node. Two things make the code
easy to follow:

- **Party IDs.** The committee is sorted by address, and a member's index in it is its party ID. The
  DKG uses this order for roster slots and aggregator selection.
- **Own progress and peers' inputs are kept apart.** The node's own progress is one enum, [`Phase`].
  What peers sent is kept in separate collections (keys, shares, Ready reports, rosters, C4 proofs,
  keyshares and folds), because a peer's message arrives whatever this node has reached.

## What the node has to decide

- **How long to wait.** A slow or silent member must not stall the DKG forever, and a member must
  not give up on one too early.
- **Which dealers form the roster.** Every roster member must sum shares from the same dealers, and
  the members cannot afford a vote.
- **Who aggregates.** The roster and the committee key each need one member to act, and that member
  can stall.
- **What a misbehaving member loses.** The chain's expulsion and this node's own conviction arrive
  at different times, and must not split the committee.

## The design

### The clock

The request froze a DKG window, and finalization tells the node the chain's DKG deadline. The clock
starts at `deadline − window`, whenever this node reads the finalization:

```text
 0%                  10%                                      75%                  100%
  │───────────────────│────────────────────────────────────────│────────────────────│
 window start     key cutoff                             share checkpoint      DKG deadline
```

A key that is not valid by the **key cutoff** does not count ([`DkgTiming::key_cutoff`]). From the
**share checkpoint**, a Ready report no longer waits for missing dealers
([`DkgTiming::share_checkpoint`]). These are cutoffs, not start signals: with every input present,
the roster can form well before either, as in [Appendix E](appendix-e-one-e3.md).

### The eight steps

| #   | Step           | Who            | Sends                                | Code                  |
| --- | -------------- | -------------- | ------------------------------------ | --------------------- |
| 1   | Encryption key | every member   | `EncryptionKey` (C0)                 | [`keys.rs`]           |
| 2   | Shares         | every member   | `Shares`, one per recipient (C2, C3) | [`shares.rs`]         |
| 3   | Ready          | every member   | `Ready`                              | [`shares.rs`]         |
| 4   | Roster         | the aggregator | `Roster`                             | [`roster.rs`]         |
| 5   | Decryption key | roster members | `DecryptionKey` (C4)                 | [`decryption_key.rs`] |
| 6   | Keyshare       | roster members | `Keyshare` (C1)                      | [`decryption_key.rs`] |
| 7   | Node fold      | roster members | `NodeFold`                           | [`fold.rs`]           |
| 8   | Committee key  | the aggregator | a transaction, not a message         | [`aggregation.rs`]    |

#### 1. Encryption key

The node keeps the first signed key of every other member and has a job check each one. Key
collection closes as soon as every non-expelled member's key is valid
([`Dkg::close_keys_if_all_in`]). At the key cutoff it closes anyway if at least H non-expelled
members' keys are valid, this node's own among them; with fewer, the DKG fails here
([`Dkg::close_keys_at_cutoff`]).

#### 2. Shares

One job makes this dealer's whole contribution ([`Dkg::start_shares`]): its public-key share, its
Shamir shares and their encryption to each member's key, with C1, C2a, C2b and a C3 for every other
member and share row. A member without a valid key, or expelled, gets no shares, but its slot is
still proved under the dealer's own key, because the node fold of step 7 needs a C3 for every slot.
The dealer signs only the C3 proofs of shares it sends (D36), all in one `Sign` request (D14), and
sends one `Shares` message per recipient ([`Dkg::shares_signed`]).

On the receiving side the node keeps each dealer's first signed shares and runs one check per dealer
(D13): decrypt the shares with its own key, and check them against the dealer's C2 and C3.

#### 3. Ready

A Ready report names the dealers whose shares this node verified, itself included. Each entry is a
[`Dealer`]: the member and a hash of its contribution that leaves out the randomized proof bytes.
The node sends its report once it names at least H dealers and nothing is left to wait for
([`Dkg::send_ready_if_due`]): every non-expelled dealer has a verdict, the share checkpoint has
passed, or it waits only for dealers whose keys it did not validate. Reports only grow (D12): a
member's new report must contain its old one ([`Dkg::admits_ready`]).

#### 4. The roster

The roster is the H dealers whose shares every roster member sums. The members do not vote on it.
The aggregator proposes the first H dealers, in committee order, whose Ready reports all name each
other ([`Dkg::select_ready_roster`]). Each member checks a proposal against what it has seen: a
roster is usable when neither its proposer nor any of its dealers is expelled, and this node's own
Ready report, the proposer's, and every report it holds from a dealer in the roster all contain it
([`Dkg::is_usable`]). A member accepts the usable roster of the lowest proposer that is not later
than the current aggregator ([`Dkg::accept_best_roster`]). Accepting fixes it (D16) and starts step
5 in the same step.

This is not Byzantine agreement, and it does not have to be. The chain verifies one key proof for
one roster, and decryption takes the roster from that proof (chapter 9).

#### 5. Decryption key

A roster member sums the roster dealers' shares for it into its sealed decryption key, with C4
proofs that the sum uses exactly the committed shares ([`Dkg::start_decryption_key`]). A member
outside the roster makes no key, but checks every roster member's C4, so that an accusation against
one can reach its quorum (D15).

#### 6. Keyshare

A roster member sends its keyshare, its public-key share with its C1, once every other roster
member's C4 has a verdict ([`Dkg::send_keyshare_if_due`]). If T or fewer roster members have a valid
decryption key, the key could never decrypt, and the DKG fails here instead.

#### 7. Node fold

In parallel, a roster member folds its own proofs, C0 to C4, into one recursive proof
([`Dkg::start_fold`]). The fold's public inputs commit to its decryption key; these commitments are
its anchors, which decryption checks shares against (chapter 9). It signs an attestation of them for
its party ID ([`FoldAttestation`]) and sends both as `NodeFold`.

#### 8. The committee key

Every member keeps the roster's keyshares and folds, so any member can be the key aggregator
([`Dkg::advance_aggregation`]). The aggregator checks each keyshare's C1, folds the roster's node
folds one at a time as they arrive (D43), sums the public-key shares, proves C5 and combines it with
the fold. The result is `Submit(PublishCommittee)` ([`Dkg::key_aggregated`]). When the chain logs
the key, `KeyPublished` ends the DKG and starts decryption ([`E3::key_published`]).

### Failover

Steps 4 and 8, and the plaintext of chapter 9, each need one member to act. [`Failover`] answers
"who" for all three. The aggregator is the first member in committee order that the chain has not
expelled, that H members have not convicted, and that has not let its budget run out in this phase.
A budget starts from local inputs: 10 minutes once this node can derive or holds a usable roster
([`ROSTER_BUDGET`]), and 40 minutes once every roster keyshare is here ([`PUBLIC_KEY_BUDGET`]). When
it runs out, the next member takes over with a fresh budget; the last one left stays.

Each node runs this rule on its own clock, so nodes can disagree for a while about who aggregates.
That is safe: an aggregator that has started finishes, and the chain takes one key.

### When a DKG stops here

| [`DkgFailure`]              | Cause                                                                          |
| --------------------------- | ------------------------------------------------------------------------------ |
| `StartedAfterKeyCutoff`     | This node read the finalized committee at or after the key cutoff              |
| `TooFewKeys`                | At cutoff, fewer than H live keys are valid, or this node has not sent its own |
| `Expelled`                  | The chain expelled this node                                                   |
| `RosterMemberExpelled`      | The chain expelled a roster member before the key was published                |
| `TooFewValidDecryptionKeys` | T or fewer roster members have a valid decryption key                          |
| `DeadlinePassed`            | The DKG deadline passed                                                        |

A failure here is local. The node notes why and which members it waited for ([`Noted::DkgFailed`])
and stops its DKG work, but it does not fail the E3: the chain does that at its own deadline
(chapter 11). Another member's key can still land, so the node keeps its sealed decryption key.

Two different things remove a member, and the code keeps them apart. **Expelled** is a chain fact
that every node will read, so every rule may use it ([`Dkg::expel`]): the DKG stops waiting for the
member, and no roster may hold it. **Convicted** is this node's own count of H votes against a
member (chapter 10), which nodes reach at different times. It only moves work away from the member
([`Dkg::convict`], D31): the member aggregates no more, and this node proposes no roster with it
(D48). This node's convictions do not disqualify a roster it receives, so nodes that counted
different votes can accept the same roster.

## Read the code

1. [`Phase`]: this node's progress, as one enum.
2. [`keys.rs`], whole: 140 lines that show the pattern of every step (admit, receive, make, sign,
   check, close).
3. [`Dkg::is_usable`] and [`Dkg::select_ready_roster`]: the roster's two rules.
4. [`Failover`]: 120 lines, used three times.

## See it run

In the playground:

- [A quiet E3](https://theinterfold.github.io/ciphernode/playground/#scenario/quiet): the eight
  steps, from the finalized committee to the published key.
- [A member is down through the DKG](https://theinterfold.github.io/ciphernode/playground/#scenario/member-down):
  the roster forms without it.
- [The key publisher's writer stalls](https://theinterfold.github.io/ciphernode/playground/#scenario/writer-stalls):
  its call stays in its outbox, and another member publishes the key.
- [Slow proofs](https://theinterfold.github.io/ciphernode/playground/#scenario/slow-proofs): proofs
  take minutes, and the DKG stretches over its window.
- [A Small committee](https://theinterfold.github.io/ciphernode/playground/#scenario/small-committee):
  19 members, a roster of 14 dealers.

In the tests:

- [`at_the_key_cutoff_h_valid_keys_suffice`]
- [`a_later_member_s_roster_waits_until_the_aggregator_s_budget_runs_out`]
- [`the_roster_is_folded_a_step_at_a_time_as_its_folds_arrive`]
- In the simulator, with crashes and lost messages:
  [`members_that_accept_a_roster_accept_the_same_one`].

---

Previous: [7. Messages between members](07-messages.md) · [Contents](README.md) · Next:
[9. Decryption](09-decryption.md)

[`Dkg`]: ../../crates/protocol/src/dkg/mod.rs#L396
[`Phase`]: ../../crates/protocol/src/dkg/mod.rs#L377
[`Dkg::start`]: ../../crates/protocol/src/dkg/mod.rs#L423
[`Dealer`]: ../../crates/protocol/src/dkg/mod.rs#L140
[`DkgFailure`]: ../../crates/protocol/src/dkg/mod.rs#L358
[`Dkg::expel`]: ../../crates/protocol/src/dkg/mod.rs#L598
[`Dkg::convict`]: ../../crates/protocol/src/dkg/mod.rs#L620
[`DkgTiming::key_cutoff`]: ../../crates/protocol/src/dkg/timing.rs#L23
[`DkgTiming::share_checkpoint`]: ../../crates/protocol/src/dkg/timing.rs#L28
[`keys.rs`]: ../../crates/protocol/src/dkg/keys.rs
[`shares.rs`]: ../../crates/protocol/src/dkg/shares.rs
[`roster.rs`]: ../../crates/protocol/src/dkg/roster.rs
[`decryption_key.rs`]: ../../crates/protocol/src/dkg/decryption_key.rs
[`fold.rs`]: ../../crates/protocol/src/dkg/fold.rs
[`aggregation.rs`]: ../../crates/protocol/src/dkg/aggregation.rs
[`Dkg::close_keys_if_all_in`]: ../../crates/protocol/src/dkg/keys.rs#L84
[`Dkg::close_keys_at_cutoff`]: ../../crates/protocol/src/dkg/keys.rs#L98
[`Dkg::start_shares`]: ../../crates/protocol/src/dkg/shares.rs#L126
[`Dkg::shares_signed`]: ../../crates/protocol/src/dkg/shares.rs#L161
[`Dkg::admits_ready`]: ../../crates/protocol/src/dkg/shares.rs#L257
[`Dkg::send_ready_if_due`]: ../../crates/protocol/src/dkg/shares.rs#L292
[`ROSTER_BUDGET`]: ../../crates/protocol/src/dkg/roster.rs#L23
[`Dkg::accept_best_roster`]: ../../crates/protocol/src/dkg/roster.rs#L138
[`Dkg::is_usable`]: ../../crates/protocol/src/dkg/roster.rs#L173
[`Dkg::select_ready_roster`]: ../../crates/protocol/src/dkg/roster.rs#L192
[`Dkg::start_decryption_key`]: ../../crates/protocol/src/dkg/decryption_key.rs#L64
[`Dkg::send_keyshare_if_due`]: ../../crates/protocol/src/dkg/decryption_key.rs#L199
[`Dkg::start_fold`]: ../../crates/protocol/src/dkg/fold.rs#L27
[`FoldAttestation`]: ../../crates/protocol/src/dkg/attestation.rs#L35
[`PUBLIC_KEY_BUDGET`]: ../../crates/protocol/src/dkg/aggregation.rs#L29
[`Dkg::key_aggregated`]: ../../crates/protocol/src/dkg/aggregation.rs#L123
[`Dkg::advance_aggregation`]: ../../crates/protocol/src/dkg/aggregation.rs#L157
[`Failover`]: ../../crates/protocol/src/failover.rs#L20
[`Noted::DkgFailed`]: ../../crates/protocol/src/node.rs#L582
[`E3::key_published`]: ../../crates/protocol/src/e3.rs#L391
[`at_the_key_cutoff_h_valid_keys_suffice`]: ../../crates/protocol/src/dkg/tests/keys.rs#L105
[`a_later_member_s_roster_waits_until_the_aggregator_s_budget_runs_out`]:
  ../../crates/protocol/src/dkg/tests/roster.rs#L64
[`the_roster_is_folded_a_step_at_a_time_as_its_folds_arrive`]:
  ../../crates/protocol/src/dkg/tests/aggregation.rs#L205
[`members_that_accept_a_roster_accept_the_same_one`]: ../../crates/testing/sim/src/tests/dkg.rs#L73
