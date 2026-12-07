# 14. The network adapter

> **Part IV · The shell.** A libp2p node that gossips small signed envelopes and serves blobs on
> request, to committee members only. The inbox, fetches and serving each have their own limits.

## Where it starts

The machine knows the network through one trait, [`Network`]: publish an envelope, fetch a message's
blobs, and be told whom to deal with ([`Admission`]). Inbound messages wait in an [`Inbox`] until
the loop takes them (chapter 12). The real implementation, [`P2p`], is one libp2p swarm that one
task owns ([`Driver::run`]). The rest of the node sends it commands through a bounded channel and
never blocks on it: when the channel is full, the caller is told that the network is busy
([`P2p::send`]). Disk reads and writes run off that task.

## What the node has to decide

- **Which peers speak its protocol.** Networks, deployments and releases run side by side.
- **Which gossip to pass on.** An envelope can be forged, replayed, or from an operator this node
  does not know yet, and the peer that relayed it may be blameless.
- **Who may download a blob.** Shares and proofs are for one committee, but a libp2p peer ID costs
  nothing to make, and the chain names none.
- **How to share bandwidth.** One member's large message must not starve another's, and a member
  that reads slowly must not take every place.
- **Whom to connect to.** Since peer IDs are free, a limit per peer means little.

## The design

### Names keep networks apart

Every protocol name starts with the same prefix ([`Protocols::new`]):

```text
interfold/<network ID>/<deployment>/protocol/<protocol version>/…
```

The gossip topic, Identify, Kademlia and the blob protocol all carry it, so a node of another
network, another deployment or an incompatible release shares no topic and no protocol with this
one. When such a peer identifies itself, it is refused and not dialed again for a while
([`Protocols::standing`]). The deployment is derived from the Interfold contract's address alone
([`deployment`], D52): the chain ID is optional in a node's configuration, and two nodes of one
deployment must never disagree on the name.

### A message comes in

[`Driver::on_gossip`] decodes the envelope, with allocations bounded by its length, and judges it
once, at the edge. Is it fresh, sent at most 10 minutes before this node's clock and at most 2
minutes after it ([`fresh`])? Every re-send is a new signed copy, so an older copy is a replay. Does
it open: does the operator's signature cover the message and its send time, and does every blob
reference declare a nonzero length? And is its sender an operator that a registry's logs named
([`Admission`])? Gossipsub then gets one of three answers:

| The envelope…                                                     | Answer   | Effect                                          |
| ----------------------------------------------------------------- | -------- | ----------------------------------------------- |
| opens, is fresh, and its sender is known                          | `Accept` | It is passed on to other peers                  |
| opens, but is outside the time window or from an unknown operator | `Ignore` | It is not passed on, and the peer is not blamed |
| does not open                                                     | `Reject` | The peer that passed it on loses score          |

The middle row is deliberate. A node whose chain reader is ahead may already know an operator that
this one does not, and a clock may be off; neither is the relaying peer's fault. Who relayed a
message does not matter at all, only who signed it (D51). A bootstrap node's copy is taken like any
other: if the first copy were refused for its carrier, gossipsub's duplicate filter would then drop
the honest copies behind it. The earlier node checked only a message's E3 and chain at the edge, and
left each consumer to check the operator, a field of the payload.

An accepted message for this node goes to the [`Inbox`], and its publisher and relaying peer become
possible blob sources. The inbox holds 64 MiB in all, and at most 128 messages and 8 MiB per sender,
counted by envelope size. A copy that would exceed either share is refused ([`InboxWriter::push`]),
and a later re-send can try again. The loop reads one message per sender in rotation.

### Fetching blobs

When the machine asks for a message's blobs, the [`Fetcher`] asks the peers that sent the message
for the blobs the store lacks, the publisher first. At most 8 reads run at once, at most 2 with one
peer, and at most 256 MiB are on their way. The next read goes to the message of the sender with the
fewest reads running ([`Fetcher::next_fetch_to_read`], D45), so one member's large message cannot
starve another's. Bytes are kept only if they hash to the reference and have its length
([`Driver::store`]); otherwise the next peer is asked. A fetch that waits too long ends, and a later
copy of the same announcement can start another.

Blobs travel from their publisher, not through DHT records (D22). A publisher uploads a broadcast
blob once per receiver and a share once, where a DHT put of the earlier node went to twenty peers.

### Serving blobs

A blob goes only to a member of its E3's committee (D55). Since peer IDs are free, each node signs
its own peer ID once with its operator key, a [`PeerProof`], and shows that proof in every blob
request ([`BlobRequest`]). The proof travels in the request, not in a handshake, because a fetch can
be the first thing on a new connection. [`Driver::on_asked`] answers with bytes only when the
operator the proof names is on the committee of the blob's E3, as the machine last told the network
([`Driver::may_read`]), and the proof names the peer on this connection. A peer that shows a
member's name without a valid proof is disconnected and refused for a while.

[`Serving`] sends eight blobs at once, one per member. A member may have two requests out, the most
an honest node sends one peer, and a request past the free places waits its turn rather than being
refused: a committee asks for its blobs all at once, and a refusal would cost it a re-send's wait.
With one place each, the faulty members a committee tolerates cannot take all eight, however slowly
they read.

### Who the node connects to

One owner, the [`PeerBook`], decides whom to dial (D46). It dials configured peers until they
connect, less often the longer they stay away, and with jitter, so that nodes restarted together do
not dial together. A peer that does not identify on this network within 30 seconds is dropped. A
peer that takes part in messages must subscribe to the topic: one that stays connected for 30
seconds without subscribing is disconnected, and dialed less and less often
([`PeerBook::unsubscribed`]). A bootstrap peer takes no part in messages and owes no subscription.
Peers that identify on this network can enter Kademlia's routing table, whose lookups help members
reach a publisher, often the only peer with a recipient's encrypted shares.

Inbound connections are capped per IPv4 address or IPv6 /56 prefix ([`InboundIpLimits`]), and a
transport guard below DNS refuses dials that would reach this node itself ([`DialGuard`]). The
inbound caps, the topic rule and the freshness window are the earlier node's (D33); the inbox's
per-sender share and the fetch limits are new.

A bootstrap node only helps the others find each other ([`P2p::bootstrap`]). It answers Kademlia
lookups, does not subscribe to the topic, offers no blobs, and needs no chain and no gas.

## Read the code

1. [`behaviour.rs`], whole: 170 lines, and the best summary of the network there is.
2. [`Driver::on_gossip`]: the checks and the three answers.
3. [`Driver::on_asked`], then [`Serving::next_turn`].
4. The module comment of [`peers.rs`]: the dialing rules in a few bullets.

## See it run

The playground models the network instead of running this adapter: each gossip message goes to every
peer, with the delays, losses and splits you choose. In
[The network splits](https://theinterfold.github.io/ciphernode/playground/#scenario/network-split),
party 2 keeps running on the far side of a split, and its messages never cross.

These tests start real nodes in one process, connected over loopback QUIC:

- [`a_broadcast_reaches_every_peer_and_its_blobs_come_on_request`]
- [`an_old_or_future_copy_is_not_delivered`]
- [`a_message_from_an_operator_the_node_does_not_know_is_not_taken`]
- [`a_peer_that_shows_the_proof_of_another_peer_gets_nothing_and_is_dropped`]
- [`nodes_that_know_only_a_bootstrap_node_find_each_other`]

---

Previous: [13. The chain adapter](13-chain.md) · [Contents](README.md) · Next:
[15. The jobs](15-jobs.md)

[`Network`]: ../../crates/ciphernode/p2p/src/lib.rs#L31
[`Protocols::new`]: ../../crates/ciphernode/p2p/src/protocols.rs#L30
[`Protocols::standing`]: ../../crates/ciphernode/p2p/src/protocols.rs#L45
[`behaviour.rs`]: ../../crates/ciphernode/p2p/src/behaviour.rs
[`peers.rs`]: ../../crates/ciphernode/p2p/src/peers.rs
[`P2p`]: ../../crates/ciphernode/p2p/src/driver.rs#L118
[`P2p::bootstrap`]: ../../crates/ciphernode/p2p/src/driver.rs#L161
[`P2p::send`]: ../../crates/ciphernode/p2p/src/driver.rs#L251
[`Driver::run`]: ../../crates/ciphernode/p2p/src/driver.rs#L424
[`Driver::on_gossip`]: ../../crates/ciphernode/p2p/src/driver.rs#L666
[`Driver::on_asked`]: ../../crates/ciphernode/p2p/src/driver.rs#L807
[`Driver::may_read`]: ../../crates/ciphernode/p2p/src/driver.rs#L844
[`Driver::store`]: ../../crates/ciphernode/p2p/src/driver.rs#L901
[`fresh`]: ../../crates/ciphernode/p2p/src/driver.rs#L990
[`Inbox`]: ../../crates/ciphernode/p2p/src/inbox.rs#L57
[`InboxWriter::push`]: ../../crates/ciphernode/p2p/src/inbox.rs#L72
[`Fetcher`]: ../../crates/ciphernode/p2p/src/fetcher.rs#L74
[`Fetcher::next_fetch_to_read`]: ../../crates/ciphernode/p2p/src/fetcher.rs#L181
[`BlobRequest`]: ../../crates/ciphernode/p2p/src/serving.rs#L30
[`Serving`]: ../../crates/ciphernode/p2p/src/serving.rs#L43
[`Serving::next_turn`]: ../../crates/ciphernode/p2p/src/serving.rs#L75
[`PeerBook`]: ../../crates/ciphernode/p2p/src/peers.rs#L83
[`PeerBook::unsubscribed`]: ../../crates/ciphernode/p2p/src/peers.rs#L326
[`DialGuard`]: ../../crates/ciphernode/p2p/src/transport.rs#L86
[`InboundIpLimits`]: ../../crates/ciphernode/p2p/src/inbound_ip_limits.rs#L97
[`deployment`]: ../../crates/ciphernode/node/src/launch.rs#L266
[`PeerProof`]: ../../crates/protocol/src/wire.rs#L25
[`Admission`]: ../../crates/protocol/src/node.rs#L741
[`a_broadcast_reaches_every_peer_and_its_blobs_come_on_request`]:
  ../../crates/ciphernode/p2p/src/driver/tests.rs#L294
[`an_old_or_future_copy_is_not_delivered`]: ../../crates/ciphernode/p2p/src/driver/tests.rs#L366
[`a_message_from_an_operator_the_node_does_not_know_is_not_taken`]:
  ../../crates/ciphernode/p2p/src/driver/tests.rs#L421
[`a_peer_that_shows_the_proof_of_another_peer_gets_nothing_and_is_dropped`]:
  ../../crates/ciphernode/p2p/src/driver/tests.rs#L555
[`nodes_that_know_only_a_bootstrap_node_find_each_other`]:
  ../../crates/ciphernode/p2p/src/driver/tests.rs#L406
