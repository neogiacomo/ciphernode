# 7. Messages between members

> **Part III · The life of an E3.** A peer message is small and signed, and the node judges it
> before writing it to the journal. Its large parts follow only once the E3 admits it, and every
> message goes again while it is still useful.

## Where it starts

Every exchange between members goes through here: the DKG's seven kinds of message (chapter 8),
decryption shares (chapter 9), and accusations and votes (chapter 10). A [`PeerMessage`] names its
E3, its sender (an operator address) and a body of one of these kinds ([`Kind`]).

## What the node has to decide

- **Whether to write it down at all.** A stranger must not be able to fill the journal, so the node
  must judge a message before it journals it.
- **What to do with a message it cannot judge yet.** Chain readers lag by different amounts, so a
  fast member's key can arrive before this node knows the committee.
- **When to download the large parts.** Keys, shares and proofs are blobs. Fetching them for a
  message the node will refuse wastes bandwidth and disk.
- **What to do about loss.** Gossip has no receipts and no history, and a node can be down when a
  message passes.

## The design

### What a message is

On the wire a message travels in an [`Envelope`]: the message, the time it was sent, and the
sender's signature over both. [`Envelope::open`] recovers the signer and requires it to be the
sender, so a relay can change no field, and a receiver knows who wrote a message without trusting
the peer that passed it on. The message carries only the hashes of its large parts and the public
inputs of its proofs. Gossip spreads the small envelope; the blobs are fetched later, from the peers
that sent it.

### One rule decides what happens to a message

[`Node::classify`] gives one of five answers ([`Classified`]). It only reads the state, so the
runtime calls it before the journal (D44):

```text
 a message arrives
   │
   ├─ its E3 ended here, or it is for another node, or it names more than 128 blobs ─▶ Drop
   │
   ├─ the node does not know the E3, or the E3 has no handler for this kind yet
   │     ├─ the same message already waits in the hold ─────────────────────────────▶ Drop
   │     ├─ the hold has room for it ───────────────────────────────────────────────▶ Hold
   │     └─ it has none ────────────────────────────────────────────────────────────▶ Full
   │
   └─ the E3 has the handler
         ├─ the handler does not admit the message ─────────────────────────────────▶ Drop
         ├─ the message names no blob ──────────────────────────────────────────────▶ Deliver
         ├─ the fetch slot for this sender and kind is empty ───────────────────────▶ Fetch
         ├─ the last fetch of this same message failed ─────────────────────────────▶ Fetch
         └─ otherwise the slot is occupied ─────────────────────────────────────────▶ Drop
```

`Drop` and `Full` cost nothing more: the message is not journaled. The other three are journaled as
an `Announced` input. A message is "for another node" in one case only: a `Shares` message, which
matters to its recipient alone ([`PeerMessage::is_for`]).

### Admission: who may say what

[`E3::admits`] delegates to the handler for the kind. An encryption key is the simplest case: while
key collection is open, a node takes another member's first key with a correctly signed C0
([`Dkg::admits_key`]). The signature can be checked before the download, because the signed payload
binds the hash of the proof bytes ([`SignedProof::is_signed_by`]); the proof itself is checked
after.

Some kinds bend the rule. A node can receive a `DecryptionKey`, `Keyshare` or `NodeFold` before it
knows the roster: it keeps them, and only the roster's count once it accepts one. A Ready report can
grow, and a proposer can replace an unusable roster until this node accepts one. An accusation
carries the accused's proof signature and the accuser's vote; later votes have checks of their own
(chapter 10).

### The hold: waiting for the chain

A committee exists for a node only once the node has read `CommitteeFinalized`. Until then nothing
can say whether a sender may speak. Such a message waits in the [`Hold`], and is judged when the
chain fact arrives: DKG and accusation messages at `CommitteeFinalized`, decryption shares at
`KeyPublished` ([`Node::release_held`], D10).

The hold is bounded so that it cannot be turned against the node:

| Share      | Messages | Bytes   |
| ---------- | -------- | ------- |
| per sender | 64       | 128 MiB |
| per E3     | 512      | 128 MiB |
| in total   | 1,024    | 256 MiB |

A message's bytes include the blobs it would bring. A message that does not fit is refused, never
exchanged for an older one, so no sender can push out another's messages. A held message expires
after 10 minutes ([`HOLD_FOR`]), and a later re-send can give it another chance. Only operators that
a registry's logs named reach the hold at all: the network passes on no one else's messages (chapter
14).

### Fetching the blobs

When the answer is `Fetch`, the machine emits a `FetchBlobs` effect and marks the slot for this
sender and kind as taken ([`E3::start_fetch`]). The network brings the blobs into the store and
answers `Peer`, which frees the slot and delivers the message ([`E3::receive`]), or `FetchFailed`.
Blobs come from the peers that carried the message, the publisher first and then the relaying peer,
and only once the E3 admits the message (D22). If a peer cannot give a blob, the next one gets its
turn within the same fetch ([`Fetcher::failed`]). After `FetchFailed` the slot stays with this
message, and any later copy of it starts the next try ([`E3::fetch_failed`]). That is usually the
sender's re-send, but a late duplicate of the first copy is the same message ([`PeerMessage::id`])
and starts one too. One fetch per sender and kind at a time bounds concurrent downloads.

### Sending again

There is one answer to loss for every kind of message ([`Resend`], D19). The node keeps its latest
message per outgoing [`Slot`]: shares have one slot per recipient, and accusations and votes share
one per ballot. Each stored message goes again after 30 seconds, then at doubling intervals up to 5
minutes, for at most 8 hours and only while its work or ballot is open. A receiver that already used
it ignores the copy; one whose fetch failed tries again.

This one rule replaces the earlier node's per-phase timers and its re-announcement of documents.
There is no history sync (D21): the chain reader can replay confirmed logs, but a node that misses
the last useful re-send has no other source of old gossip.

### One operator key, five signatures

The libp2p transport has its own identity key (chapter 14). Everything else is signed by the
operator key:

| Signed thing       | Scheme                                                                            | Checked by                                                              |
| ------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| An envelope        | A hash of a domain string, the message and the send time                          | Every node, once, at the network edge                                   |
| A peer proof       | A hash of a domain string and a libp2p peer ID ([`PeerProof`])                    | A node that is asked for a blob (chapter 14)                            |
| A proof payload    | EIP-191 over the proof's payload ([`ZkProof::payload_signing_hash`])              | Members admitting contributions or checking who signed an accused proof |
| A fold attestation | EIP-712, domain `InterfoldDkgFoldAttestation` ([`FoldAttestation::signing_hash`]) | Members at admission; the fold verifier on chain                        |
| A vote             | EIP-712, domain `InterfoldSlashing` ([`Vote::signing_hash`])                      | Members when they count votes; `SlashingManager`                        |

## Read the code

1. [`Envelope::open`]: ten lines, and the reason a relay cannot forge.
2. [`Node::classify`], then [`E3::classify`]: the diagram above.
3. [`E3::start_fetch`], [`E3::fetch_failed`] and [`E3::receive`]: the life of one slot.
4. [`Resend::due`]: the whole re-send rule.

## See it run

In the playground:

- [A lossy network and a Micro committee](https://theinterfold.github.io/ciphernode/playground/#scenario/lossy-micro):
  a tenth of the messages are lost and a fifth arrive twice. Re-sending makes up for them.
- [A member is down through the DKG](https://theinterfold.github.io/ciphernode/playground/#scenario/member-down)
  and
  [The network splits](https://theinterfold.github.io/ciphernode/playground/#scenario/network-split):
  gossip to one member never arrives.

In the tests:

- [`keys_announced_before_the_committee_is_known_are_fetched_once_it_is`]
- [`a_sender_over_its_share_of_the_hold_is_refused`]
- [`a_failed_fetch_lets_the_next_copy_try_again`]
- [`a_message_goes_again_at_doubling_intervals_up_to_five_minutes_for_eight_hours`]

---

Previous: [6. Selection](06-selection.md) · [Contents](README.md) · Next: [8. The DKG](08-dkg.md)

[`PeerMessage`]: ../../crates/protocol/src/node.rs#L258
[`Kind`]: ../../crates/protocol/src/node.rs#L273
[`PeerMessage::is_for`]: ../../crates/protocol/src/node.rs#L309
[`PeerMessage::id`]: ../../crates/protocol/src/node.rs#L326
[`Classified`]: ../../crates/protocol/src/node.rs#L725
[`Node::classify`]: ../../crates/protocol/src/node.rs#L1177
[`Node::release_held`]: ../../crates/protocol/src/node.rs#L1220
[`Hold`]: ../../crates/protocol/src/node.rs#L1363
[`HOLD_FOR`]: ../../crates/protocol/src/node.rs#L1373
[`Envelope`]: ../../crates/protocol/src/wire.rs#L50
[`Envelope::open`]: ../../crates/protocol/src/wire.rs#L67
[`PeerProof`]: ../../crates/protocol/src/wire.rs#L25
[`E3::admits`]: ../../crates/protocol/src/e3.rs#L548
[`E3::classify`]: ../../crates/protocol/src/e3.rs#L567
[`E3::start_fetch`]: ../../crates/protocol/src/e3.rs#L583
[`E3::fetch_failed`]: ../../crates/protocol/src/e3.rs#L601
[`E3::receive`]: ../../crates/protocol/src/e3.rs#L611
[`Fetcher::failed`]: ../../crates/ciphernode/p2p/src/fetcher.rs#L238
[`Dkg::admits_key`]: ../../crates/protocol/src/dkg/keys.rs#L28
[`SignedProof::is_signed_by`]: ../../crates/protocol/src/proof.rs#L85
[`ZkProof::payload_signing_hash`]: ../../crates/protocol/src/proof.rs#L53
[`FoldAttestation::signing_hash`]: ../../crates/protocol/src/dkg/attestation.rs#L46
[`Vote::signing_hash`]: ../../crates/protocol/src/accusation/mod.rs#L159
[`Resend`]: ../../crates/protocol/src/resend.rs#L71
[`Slot`]: ../../crates/protocol/src/resend.rs#L30
[`Resend::due`]: ../../crates/protocol/src/resend.rs#L88
[`keys_announced_before_the_committee_is_known_are_fetched_once_it_is`]:
  ../../crates/protocol/src/node.rs#L2131
[`a_failed_fetch_lets_the_next_copy_try_again`]: ../../crates/protocol/src/node.rs#L2274
[`a_sender_over_its_share_of_the_hold_is_refused`]: ../../crates/protocol/src/node.rs#L2219
[`a_message_goes_again_at_doubling_intervals_up_to_five_minutes_for_eight_hours`]:
  ../../crates/protocol/src/resend.rs#L117
