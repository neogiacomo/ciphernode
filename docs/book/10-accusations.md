# 10. Accusations

> **Part III · The life of an E3.** A signed proof that fails is evidence. The member that finds it
> shows it to the others, H votes move aggregation away from the accused, and expulsion is a
> separate decision the node learns from the chain.

## Where it starts

Every check job of chapters 8 and 9 returns a verdict. When a proof that a member signed fails, this
chapter's work begins, and the E3 stays at the node until that work ends (chapter 11).

## What the node has to decide

- **What counts as evidence.** A third party must be able to check it, without trusting the accuser.
- **When to vote.** A member must never vote on another member's word.
- **What to do at quorum.** The chain can take long to expel anyone, and the committee must not keep
  waiting on the accused meanwhile.
- **How long to keep an E3 for accusations.** A faulty member must not be able to keep an E3, its
  blobs and its key share at every node for ever.

## The design

### What counts as a fault

Every job that checks a member's message returns a [`Verdict`]:

| Verdict   | Meaning                                                                              | Consequence                             |
| --------- | ------------------------------------------------------------------------------------ | --------------------------------------- |
| `Valid`   | The proofs verify, and the bytes are the ones the proofs commit to                   | The message counts                      |
| `Invalid` | The proofs verify, but the bytes do not decode, or are not what the proofs commit to | The sender is left out                  |
| `Fails`   | A proof that the member signed does not verify                                       | Evidence for an accusation when enabled |

Only `Fails` leads to an accusation, because only then is there evidence a third party can check: a
proof, the member's signature on it, and a verifier that rejects it (D27). Two rules protect the
distinction (D47). A check verifies every signed proof before it compares bytes ([`settle`]), so a
mismatch cannot hide a failing proof. And a job that cannot run, because a verifier crashed or the
disk is full, is an error, not a verdict: the job runs again, and a node never accuses a peer for
its own trouble. Five checks can find a fault ([`fault_of`]): of a key (C0), of a dealer's shares
(C2, C3), of a decryption key (C4), of a keyshare (C1), and of decryption shares (C6).

### From a fault to a slash

```text
 a check finds a signed proof that fails
   │
   ▼
 the accuser opens a window and signs its vote
   │   Gossip: Accuse { accused, proof type, the signed proof, the vote }
   ▼
 another voter fetches the proof and verifies the same bytes
   │   it fails, with the same evidence hash?   no ─▶ no vote
   │   yes: sign a vote for the same window.    Gossip: Vote
   ▼
 H votes in one window
    ├─▶ local conviction: skip the accused when choosing an aggregator
    └─▶ matching evidence here, and this voter has a turn? Submit(ProposeSlash)
           └─▶ if the executed policy expels: chain MemberExpelled
```

#### The accuser

[`E3::accuse`] finds the signed proof among what the member sent, and [`Accusations::accuse`] opens
a window, a [`Ballot`]. Every vote in it signs the same four values: the accusation ID, a hash of
the chain, the E3, the accused and the proof type ([`accusation_id`]); the evidence hash, of the
bytes a slash would carry; the time the window starts; and its deadline, now plus the vote validity
the request froze. The accuser signs its [`Vote`] and gossips it in an `Accuse` message, together
with the signed proof, so that others can check the same bytes (D28).

#### The voters

A member checks that the accused is a live committee member who signed the proof, and that the
accuser's vote counts ([`Accusations::admits`]). It then verifies the proof itself, reusing a
verdict it already has or starting a job. If the proof fails with the window's evidence hash, it
signs a vote for the same window and gossips it ([`Accusations::verified`]); if the proof holds, it
casts none. A failure found in one proof never votes against another, and the accused does not vote.

A vote counts ([`Accusations::counts`]) when a member that is not expelled signed it for this E3,
its window is no longer than the vote validity and has not passed, and the window does not start
more than 30 seconds in the node's future ([`CLOCK_SKEW`]). The contract allows the same skew
against the chain's time, so a node's clock must stay close to the chain's.

#### Quorum

When a window holds H distinct votes, [`Accusations::reached`] records the accused as **convicted**
here, even if this node's own check is still running. Aggregator selection can pass over the accused
at once ([`E3::hand_over_from_convicted`], D31), without waiting for the chain or for a 40-minute
key budget.

Submitting needs more. This node must have found a failing proof that matches the ballot's evidence,
and be among the first three voters by address in its local count. Their turns are 0, 30 and 60
seconds from when each qualifies, while the ballot is live. The call carries the disputed proof and
the voters' signatures. The pinned contracts also require H votes
([`SlashingEvidenceLib`](https://github.com/theinterfold/interfold/blob/31cd408ea5131de7e700ae3438aecea9000b45bf/packages/interfold-contracts/contracts/lib/SlashingEvidenceLib.sol#L68));
D28's T votes describe the simulator, not those contracts (chapter 17).

#### Expulsion

If the executed slashing policy affects the committee, the registry logs the expulsion and the fact
reaches the node ([`E3::expel`]). In the accusations it ends the cases against the member and
removes the member's votes. A window that loses a vote this way is sent again once H votes are left,
because the contract rejects a slash that names an expelled voter ([`Accusations::expel`]).

### Windows must have a reason to stay open

An open window keeps the E3 at the node, with its blobs and its key share. So a member opens one
window per accusation in the life of an E3. Accusations made in the same second combine only when
their accusation ID, evidence hash and deadline match, and each voter counts once. While a window
still needs evidence, distinct proofs brought for it are checked as candidates, so a copy of a
ballot with another proof cannot keep the real evidence out. A window with no candidate left and no
evidence found ends (D50).

### What the request froze

Votes sign under the EIP-712 domain of one slashing manager, for at most one validity period. Both
are frozen when the request is made ([`Slashing`]): the manager the Interfold used then, and the
registry's vote validity then. A validity of zero turns accusations off for that E3. A node that
runs without a prover, which only test deployments allow, never accuses: its placeholder proofs
prove nothing ([`run_accusation`]).

## Read the code

1. [`Verdict`]: the three outcomes and their comments.
2. [`fault_of`] and [`E3::accuse`]: from a job result to an accusation.
3. [`Accusations::admits`]: its comment is the admission rule in full.
4. [`Accusations::reached`]: conviction and the turn to submit.

## See it run

In the playground:

- [A dealer cheats](https://theinterfold.github.io/ciphernode/playground/#scenario/dealer-cheats):
  party 1 deals shares whose C2a proof fails. Step on to the accusation, the votes and the slash
  proposal.

In the tests:

- [`a_member_votes_for_an_accusation_once_its_own_check_of_the_proof_fails`]
- [`a_failure_found_in_one_proof_gives_no_vote_against_another`]
- [`h_votes_in_one_window_go_to_the_slashing_manager_from_the_first_voters_in_turn`]
- [`a_copied_ballot_does_not_take_the_place_of_the_real_evidence`]
- In the simulator: [`a_dealer_whose_signed_proof_fails_is_slashed_and_the_others_publish_the_key`].

---

Previous: [9. Decryption](09-decryption.md) · [Contents](README.md) · Next:
[11. Endings](11-endings.md)

[`Verdict`]: ../../crates/protocol/src/accusation/mod.rs#L33
[`Slashing`]: ../../crates/protocol/src/accusation/mod.rs#L26
[`Ballot`]: ../../crates/protocol/src/accusation/mod.rs#L102
[`accusation_id`]: ../../crates/protocol/src/accusation/mod.rs#L134
[`Vote`]: ../../crates/protocol/src/accusation/mod.rs#L148
[`CLOCK_SKEW`]: ../../crates/protocol/src/accusation/cases.rs#L31
[`Accusations::accuse`]: ../../crates/protocol/src/accusation/cases.rs#L148
[`Accusations::admits`]: ../../crates/protocol/src/accusation/cases.rs#L187
[`Accusations::counts`]: ../../crates/protocol/src/accusation/cases.rs#L274
[`Accusations::verified`]: ../../crates/protocol/src/accusation/cases.rs#L346
[`Accusations::reached`]: ../../crates/protocol/src/accusation/cases.rs#L452
[`Accusations::expel`]: ../../crates/protocol/src/accusation/cases.rs#L523
[`E3::accuse`]: ../../crates/protocol/src/e3.rs#L672
[`E3::hand_over_from_convicted`]: ../../crates/protocol/src/e3.rs#L715
[`E3::expel`]: ../../crates/protocol/src/e3.rs#L732
[`fault_of`]: ../../crates/protocol/src/e3.rs#L923
[`settle`]: ../../crates/ciphernode/jobs/src/proofs.rs#L117
[`run_accusation`]: ../../crates/ciphernode/jobs/src/accusation.rs#L16
[`a_member_votes_for_an_accusation_once_its_own_check_of_the_proof_fails`]:
  ../../crates/protocol/src/accusation/tests.rs#L288
[`a_failure_found_in_one_proof_gives_no_vote_against_another`]:
  ../../crates/protocol/src/accusation/tests.rs#L373
[`h_votes_in_one_window_go_to_the_slashing_manager_from_the_first_voters_in_turn`]:
  ../../crates/protocol/src/accusation/tests.rs#L318
[`a_copied_ballot_does_not_take_the_place_of_the_real_evidence`]:
  ../../crates/protocol/src/accusation/tests.rs#L620
[`a_dealer_whose_signed_proof_fails_is_slashed_and_the_others_publish_the_key`]:
  ../../crates/testing/sim/src/tests/accusations.rs#L13
