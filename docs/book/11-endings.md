# 11. Endings

> **Part III · The life of an E3.** An E3 leaves a node when the node owes it nothing more. Until
> then the node watches the chain's deadlines, takes its turn at the calls that anyone could make,
> and keeps what a late accusation might need.

## Where it starts

Every E3 a node holds ends the same two ways: the chain completes it, or one of its stages outlasts
its deadline and someone calls the contract to fail it. What follows is about who makes those calls,
and what the node still owes once the chain has decided.

## What the node has to decide

- **Who calls when a stage stalls.** Any node may call, one transaction is enough, and the machine
  has no randomness to spread the calls out.
- **How long to keep an E3 that ended.** A late accusation may need its proofs, but keeping every E3
  keeps every key share.
- **What running work to stop.** A proof can take an hour, and a transaction keeps retrying, after
  the E3 has moved on.

## The design

### Deadlines come from the chain

The contract fails an E3 whose stage outlasts its deadline, but only when someone calls it. So the
node records, for each stage, the deadline that the chain fact for that stage gave ([`E3::reach`]):

| Stage                    | The deadline the node watches                        |
| ------------------------ | ---------------------------------------------------- |
| `Requested`, no seed yet | the randomness deadline                              |
| `Requested`, seeded      | the ticket deadline plus the DKG window              |
| `CommitteeFinalized`     | the DKG deadline                                     |
| `KeyPublished`           | the compute deadline, by which the ciphertext is due |
| `CiphertextReady`        | the decryption deadline                              |

The seeded row allows the DKG window too, so that it also covers a full committee nobody finalized
([`E3::seeded`]).

### Duties and turns

Three calls can be made by many nodes, and one transaction is enough ([`Duty`]):

| Duty         | Call                | The node owes it when                                   | Its place in the line                              |
| ------------ | ------------------- | ------------------------------------------------------- | -------------------------------------------------- |
| `Finalize`   | `finalizeCommittee` | it holds a ticket and the E3 is still `Requested`       | its rank among the candidates                      |
| `MarkFailed` | `markE3Failed`      | the E3's stage has a deadline, and the node has a place | its party ID; before a committee exists, see below |
| `Settle`     | `processE3Failure`  | the chain failed the E3 and has not settled it yet      | the same                                           |

Before a committee exists there are no party IDs, so the place is the node's position among the
operators eligible for the request, in address order ([`request_slot`]). The nodes take turns
([`turn`], D24), counted from the ticket deadline for `Finalize`, from the stage's deadline for
`MarkFailed`, and from the failure time for `Settle` ([`E3::owed`]):

```text
turn = start + 1 s + 30 s × place          places past the 20th share the 20th turn
```

Before a node sends, its chain writer checks the chain (chapter 13): if another node's call has
already landed and satisfies the duty, it need not send. A call is remembered with the stage and
deadline it was for ([`Call`]), so a later stage or a moved deadline owes it again. And a turn found
more than 30 seconds past counts again from when it was found ([`Late`]), so that nodes restarting
together do not all call at once.

### When the chain completes an E3

[`E3::complete`] lets the E3 go at once, with its blobs and its key share, unless accusation work is
open: an accusation window, which keeps the E3 until the last one closes, or evidence still on its
way, which keeps it for at most one vote-validity period (D32, D50).

Letting go at once has a cost. A member that has already released the E3 when an accusation reaches
it can no longer vote. The alternative, keeping every completed E3 for a whole vote window, would
keep every member's key share that long.

### When the chain fails an E3

[`E3::failed`] stops the DKG and decryption work. The node then keeps the E3 while it has a reason
([`Keep`]):

| Reason       | The node keeps the E3 until                                                                  | When it applies                      |
| ------------ | -------------------------------------------------------------------------------------------- | ------------------------------------ |
| `Settlement` | the chain logs that the failure was settled                                                  | the node has a place in the line     |
| `Release`    | a slashing manager logs that the E3's dependencies are released                              | the node holds work of the committee |
| `Accusable`  | for slashable reasons: failure time + 24 h 5 min + vote validity; otherwise the failure time | every failure                        |

For the reasons in [`FailureReason::ends_without_slashing`], such as `DkgTimeout`, no peer acted
against the protocol, so the last reason lapses at the failure itself. `Release` exists because
accusations that expel no one can still come after settlement, until governance closes the E3 in the
slashing manager, and they can need the committee's proofs.

### Leaving

The E3 leaves when its last reason lapses ([`E3::ends_at`]). [`Node::end`] removes it, drops the
messages held for it, and remembers its ID among the last 1,024 ended E3s, so that a late message
for it is dropped at admission. The runtime deletes its blobs (chapter 5).

### How long an effect is owed

The same question, "does the node still owe this?", applies to work already running. Every effect
has a [`Scope`] ([`Effect::scope`], D41):

| Scope  | Owed while                                              | Effects                                                                                                                |
| ------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `Dkg`  | the DKG runs here: no key on chain yet, no failure here | DKG jobs that make something, DKG signatures, DKG messages and their blob fetches                                      |
| `Live` | the chain has neither completed nor failed the E3       | decryption work; tickets, finalizing, publishing the key and the plaintext; the ciphertext fetch; the eligibility read |
| `Held` | the node holds the E3                                   | checks of members' proofs; accusation work; `markE3Failed`, settlement, slashes; notes                                 |

After every step the runtime asks [`Node::owes`] about each running task, and stops the ones no
longer owed, down to killing a running prover (chapter 12). A check of a member's proof is `Held`,
because a bad proof is still an accusation after the key is published. Publishing the key is `Live`,
because its chunks are sent after the chain logs it.

## Read the code

1. [`E3::owed`] and [`E3::due`]: the three duties in one `match`.
2. [`turn`], with the three constants above it.
3. [`E3::keeps`]: every reason to keep an E3, in 20 lines.
4. [`Effect::scope`], then [`Node::owes`].

## See it run

In the playground:

- [The requester never computes](https://theinterfold.github.io/ciphernode/playground/#scenario/no-ciphertext):
  the key is published but no ciphertext comes. The nodes mark the E3 failed in turns, settle it,
  and let it go.

In the tests:

- [`a_stalled_stage_is_marked_failed_once_in_this_node_s_turn`]
- [`a_turn_found_long_past_counts_from_when_it_was_found`]
- [`a_completed_e3_stays_until_its_accusations_close`]
- [`a_failed_committee_keeps_its_work_until_governance_releases_the_e3`]

---

Previous: [10. Accusations](10-accusations.md) · [Contents](README.md) · Next:
[12. The runtime](12-runtime.md)

[`E3::reach`]: ../../crates/protocol/src/e3.rs#L256
[`E3::seeded`]: ../../crates/protocol/src/e3.rs#L242
[`Duty`]: ../../crates/protocol/src/e3.rs#L149
[`Call`]: ../../crates/protocol/src/e3.rs#L169
[`Late`]: ../../crates/protocol/src/e3.rs#L182
[`turn`]: ../../crates/protocol/src/e3.rs#L197
[`Keep`]: ../../crates/protocol/src/e3.rs#L101
[`E3::failed`]: ../../crates/protocol/src/e3.rs#L261
[`E3::complete`]: ../../crates/protocol/src/e3.rs#L287
[`E3::keeps`]: ../../crates/protocol/src/e3.rs#L296
[`E3::ends_at`]: ../../crates/protocol/src/e3.rs#L321
[`E3::owed`]: ../../crates/protocol/src/e3.rs#L826
[`E3::due`]: ../../crates/protocol/src/e3.rs#L850
[`FailureReason::ends_without_slashing`]: ../../crates/protocol/src/node.rs#L81
[`Effect::scope`]: ../../crates/protocol/src/node.rs#L674
[`Scope`]: ../../crates/protocol/src/node.rs#L714
[`Node::owes`]: ../../crates/protocol/src/node.rs#L854
[`Node::end`]: ../../crates/protocol/src/node.rs#L1161
[`request_slot`]: ../../crates/protocol/src/node.rs#L1289
[`a_stalled_stage_is_marked_failed_once_in_this_node_s_turn`]:
  ../../crates/protocol/src/node.rs#L2482
[`a_turn_found_long_past_counts_from_when_it_was_found`]: ../../crates/protocol/src/node.rs#L2018
[`a_failed_committee_keeps_its_work_until_governance_releases_the_e3`]:
  ../../crates/protocol/src/node.rs#L2552
[`a_completed_e3_stays_until_its_accusations_close`]:
  ../../crates/protocol/src/accusation/tests.rs#L351
