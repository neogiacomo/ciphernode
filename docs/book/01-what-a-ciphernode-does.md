# 1. What a ciphernode does

> **Part I · Orientation.** A map of the node's work: what it reads from the contracts, what it asks
> them to do, and what it does at each stage of an E3. The rest of the book explains each row.

## What the node talks to

The contracts coordinate the committee, so most of the node's work starts with a chain log and ends
with a transaction. Members exchange keys, shares, proofs and votes off chain.

| Contract              | The node reads from it                                                         | The node calls                                                                       |
| --------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `Interfold`           | requests, stage changes, the ciphertext's reference, failures, settlements     | `publishPlaintextOutput`, `markE3Failed`, `processE3Failure`                         |
| `CiphernodeRegistry`  | listed operators, the finalized committee, the published key, expulsions       | `submitTicket`, `finalizeCommittee`, `publishCommittee`, `publishCommitteePublicKey` |
| `BondingRegistry`     | each operator's activity, ticket balance and bond owner                        | `refreshOperatorStatus`                                                              |
| `SlashingManager`     | the release of an E3 (no more accusations about it)                            | `proposeSlash`                                                                       |
| randomness provider   | fulfillment of randomness; the reader gets the accepted seed from the registry | none                                                                                 |
| `NodeReleaseRegistry` | the node release the chain requires                                            | `acknowledgeNodeRelease`                                                             |

The chain reader turns logs, and the contract reads that complete them, into values of
[`ChainFact`]. The protocol asks for writes with [`Transaction`] (chapter 13). Two housekeeping
writes live outside the protocol: the release acknowledgement and the operator refresh (chapter 16).

## The stages of an E3

| Stage                | What this node does in it                                                                                                            | Chapter |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `Requested`          | Ranks itself in the lottery. Submits a ticket if it is a candidate. Calls `finalizeCommittee` in its turn after the ticket deadline. | 6       |
| `CommitteeFinalized` | If it is on the committee: runs the DKG. If not: forgets the E3.                                                                     | 8       |
| `KeyPublished`       | Sets up decryption for the published roster and waits for the ciphertext.                                                            | 9       |
| `CiphertextReady`    | Fetches the ciphertext and takes part in decryption.                                                                                 | 9       |
| `Complete`           | Lets the E3 go unless a pending check, accusation fetch or open window still needs it.                                               | 11      |
| `Failed`             | Settles the failed E3's payment in its turn. Keeps its evidence while a slash is still possible.                                     | 11      |

Every stage before `Complete` has a deadline ([`Stage`]). When a stage stalls past it, the nodes
call `markE3Failed` in turns (chapter 11).

## Where each problem is handled

| Problem                             | Answer                                                                                            | Chapter |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- | ------- |
| The node crashes                    | Replay the journal, run the outbox again                                                          | 4       |
| A peer message is lost              | Its sender re-sends it while it is still useful, for up to 8 hours                                | 7       |
| A stranger floods the node          | Admission before any durable write; bounded queues                                                | 7, 14   |
| A member sends a proof that fails   | Members vote on the evidence and submit a slash proposal                                          | 10      |
| The member that must publish stalls | The next member takes over after a budget                                                         | 8, 9    |
| A stage stalls                      | Mark the E3 failed and settle it, in turns                                                        | 11      |
| Recent blocks are replaced          | The reader waits for the configured confirmations; it has no rollback for a deeper reorganization | 13      |

## Read the code

1. [`Stage`] and [`ChainFact`]: the comment on each variant is the chain's side of the protocol.
2. [`Transaction`]: the seven things the protocol can ask the chain to do.

---

[Contents](README.md) · Next: [2. One machine, many adapters](02-one-machine.md)

[`Stage`]: ../../crates/protocol/src/node.rs#L51
[`ChainFact`]: ../../crates/protocol/src/node.rs#L132
[`Transaction`]: ../../crates/protocol/src/node.rs#L546
