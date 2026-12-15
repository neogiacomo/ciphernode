# 8. Deciding

> **Part III · Running it.** The whole design on a few pages: the bets that it makes, what each one
> buys and what it costs, the limits that it accepts, and what is not built yet. This is the chapter
> to argue with.

## How to use this chapter

The earlier chapters explained the design one mechanism at a time, and each mechanism ended with
what it costs. This chapter puts those costs side by side, so that a team can look at them together
and say "we go with this", or "this is the part we want to change". It adds nothing new. Every
paragraph here points back to the chapter that argues it.

One reminder about sources. A cost with a decision number beside it comes from the decision log. A
cost without one is this book's own reading of the code.

## The bets

The design rests on a small number of bets. If you accept them, most of the rest follows from them.

**The protocol is a function, and the node recovers by replaying it.** All the rules live in one
state machine that does no I/O, and an engine records every input with the work it causes before
anything acts. This buys the most: a crash cannot make the node forget a promise, recovery is the
same code as normal running, and the rules can be read and tested with no chain, no network and no
clock. It also costs the most. Every asynchronous action becomes a round trip, determinism is a
discipline that the linter and the simulator enforce only in part, each input pays for a commit to
disk and they go one at a time, and the data on disk belongs to the release that wrote it (chapter
2).

**Work may run twice, and never zero times.** After a crash the node repeats whatever it cannot
prove it finished. No duty is ever lost. In exchange everything has to be safe to repeat, today and
in every change made later, and some repeats cost gas (chapters 2 and 4).

**The chain decides, and the members do not negotiate.** There is no leader and no agreement
protocol among the members. Whatever must be the same for everyone is read from the chain. That
keeps the messages few and the rules simple. The price is that everything is as slow as the
confirmations, that a roster is only truly settled when the key is on chain, and that the node hears
about its own transactions as late as everyone else (chapters 3 and 5).

**Each node judges time by its own clock.** Cutoffs, budgets and turns replace a coordinator, and
they make replay exact. The members can then disagree for a while, which the protocol is built to
survive. An operator has to keep the node's clock close to the chain's, and a stalled aggregator
costs the others its whole budget, which is 40 minutes for the key (chapters 2 and 3).

**Messages are repeated, and nothing is remembered for latecomers.** Each sender re-sends while its
work is still running, and there is no history to synchronize. The network stays bounded and has
nothing that can grow without limit. A node that misses the last re-send of a message has no other
source for it (chapter 6).

**A stranger costs the node nothing durable.** A message is judged before anything is written, large
data is fetched only once a message is admitted, and every queue has a limit. The node resists
floods because of it. Under load it also turns honest messages away, and they have to come again
(chapter 6).

**Data goes as soon as the node owes nothing.** The blobs of an E3, and the key share among them,
are deleted when its work ends. Key shares live for as short a time as they can. A member that has
let an E3 go can no longer vote on an accusation about it (chapters 2 and 3, D32).

**One RPC endpoint is believed.** The reader, the writer and the wallet all trust the same endpoint.
That is simple, and it is the largest single assumption in the node (chapter 5, D53).

## The limits that the design accepts

These are the places where the design knowingly gives something up. None of them is a bug. Each is
worth a conscious yes.

- **Privacy rests on the roster.** Any T + 1 roster members can decrypt on their own, and nothing in
  the node would notice (chapter 4).
- **Two committee sizes have no spare member at decryption.** Only the Small size can lose roster
  members after the key is published, and it can lose four (chapter 4).
- **A fixed roster needs all of its members.** Once a roster is accepted, a single roster member
  that fails or cheats stops the DKG, and the E3 fails at its deadline (chapter 3, D16, D27).
- **A late accusation can find no voters.** Members that already let a completed E3 go cannot vote
  (chapter 3, D32).
- **A deep reorganization is not handled.** Confirmations are the only protection, and the node
  cannot take back a fact that it applied (chapter 5).
- **Old gossip is gone.** A node that was away for longer than the senders keep re-sending, which is
  8 hours, gets nothing (chapter 6, D19, D21).
- **A failed E3 can stay for good.** If governance never releases it, the nodes that did its
  committee's work keep that work (chapter 3, D24).
- **Clocks have to be close.** A node whose clock is far from the chain's time loses its votes and
  its messages (chapters 2 and 3, D28, D33).

## What is not built

- **Migrations.** There is no conversion of the data on disk from one format to another. Before the
  first release, a change of format means an empty data directory (D26, D61).
- **A second opinion on the chain.** Checking the RPC endpoint's answers against an independent
  endpoint is a known design, and it does not exist (D53).
- **Keeping an E3 open for late accusations.** Closing that gap would need the blob store to empty
  an E3's blobs at completion while its accusations stay open, and it cannot do that yet (D32).
- **Real proofs in this workspace's tests.** They run with placeholders. Real circuits run only in
  an optional mode of the end-to-end script in the main repository (chapter 7).

## Open points

Writing this book turned up three things that the decision log does not settle. They are small, and
each one is a question for the team.

**A journal from another release.** After a crash, a newer release that kept the format on disk
replays the old journal under its own rules, and can arrive at a state that the node never had. The
data directory records the format's version and not the release, so nothing detects this. Today it
is avoided only by procedure: stop the node cleanly before an upgrade (chapter 2).

**The ceiling.** Every input costs a commit to disk and inputs go one at a time, so there is a limit
to how many a node can take per second. Nobody has measured it, and no test would notice if it fell
(chapters 2 and 7).

**The quorum in the decision log.** D28 says that the contract needs T votes for a slash. The
contracts that this repository pins need H, the protocol waits for H, and only the simulator still
models T. The log and the simulator should be brought into line with the contracts (chapters 3 and
7).

---

Previous: [7. Operating and testing](07-operating-and-testing.md) · [Contents](README.md) · Next:
[Appendix A. Decisions](appendix-a-decisions.md)
