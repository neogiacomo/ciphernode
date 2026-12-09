# 1. The problem

> **Part I · The design.** What a ciphernode is for, what one request asks of it, what can go wrong
> around it, and what it must guarantee anyway. Every later chapter answers a problem stated here.

## What the Interfold does

The Interfold is a protocol for computing on data that stays encrypted. Take a vote. Every ballot is
encrypted under one public key. A program adds up the encrypted ballots without decrypting any of
them, which is what fully homomorphic encryption (FHE) makes possible. Only the tally is ever
decrypted.

That leaves one question: who holds the secret key? Whoever holds it can read every ballot. So
nobody holds it. For each computation, a **committee** of independent nodes creates the key pair
together, in a way that leaves each member with only a share of the secret key. Decrypting takes
enough members, each using its own share. Those nodes are **ciphernodes**, and this book describes
the program that one of them runs.

One requested computation is called an **E3**, short for encrypted execution environment. The trust
in it comes from cryptography and from economics, not from special hardware. Every key, share and
result that a member contributes carries a zero-knowledge **proof** that it was computed correctly.
Each node acts for an **operator**, an account that is registered on chain and has a bond behind it.
And a member that signed a proof which fails can be **slashed**: the contracts penalize its
operator, and can **expel** it from the committee.

## The life of an E3

Smart contracts coordinate every E3. They give it a **stage**, and the chain logs each change of
stage:

```text
 Requested             a lottery picks the committee
     │
 CommitteeFinalized    the committee makes the key
     │
 KeyPublished          a program computes on encrypted inputs, outside the committee
     │
 CiphertextReady       the committee decrypts the result
     │
 Complete              the result is on chain

 Failed                reached from any stage that outlasts its deadline
```

Here is the same life in more detail. The words in bold are the ones the rest of the book uses.

1. **Request.** A requester asks the Interfold contract for an E3 and pays for it. The request fixes
   the terms that the E3 runs under, such as the committee's size and the encryption parameters.
2. **Selection.** A lottery fills the committee's seats. Operators hold **tickets**. The contract
   obtains a random seed, the seed gives every ticket a score, and the best scores win the seats.
   The nodes do not have to talk to each other for this. Each one ranks the tickets from its own
   copy of the operator registry and submits its best ticket to the contract. Once the ticket
   deadline has passed, one transaction finalizes the committee.
3. **Key generation**, or **DKG** (distributed key generation). First, every member announces an
   encryption key of its own, so that the others can send it secrets. Then every member acts as a
   **dealer**: it generates a secret, splits it into one share per member, and sends each share
   encrypted to its recipient. The members check what they received, and the committee settles on a
   **roster**, which is the set of dealers whose secrets make the key. Each roster member adds up
   the shares that the roster's dealers sent it. The sum is its **key share**, its piece of the
   committee's secret key, and it never leaves the node. Finally one member, the **aggregator**,
   adds up the public parts into the committee's public key and publishes it on chain, with one
   proof that covers every roster member's part.
4. **Computation.** The inputs are encrypted under the committee's key, and a program computes on
   them. None of that is the committee's work, and the node only waits. When the encrypted result
   exists, the contract logs its hash and where its bytes can be found, which is an **availability
   layer** outside the chain.
5. **Decryption.** Each roster member fetches the ciphertext and applies its key share to it. What
   comes out is a **decryption share**, which it sends to the other members with a proof. Enough
   valid shares combine into the plaintext, and combining them needs no secret. So an aggregator,
   which can be any member, even one outside the roster, combines them and publishes the plaintext
   on chain, again with a proof.
6. **The end.** With the plaintext on chain the E3 is complete. A member normally deletes what it
   stored for it, including its secret key share. It keeps the E3 and the share while an accusation
   window is open, or for up to one vote window if evidence is still on its way. If a stage
   outlasts its deadline instead, a node calls the contract to mark the E3 failed, and a second
   call settles it: the requester is refunded and the honest members are paid.

One more thing can happen at any time after the committee exists. A member that receives a signed
proof which fails can **accuse** its signer. It shows the proof to the other members, who check the
same bytes and vote. Enough votes move the work away from the accused at once, and let a member ask
the contract to slash it.

Three numbers size a committee. **N** is the number of members. **H** is the size of the roster, so
a DKG succeeds even when N − H members are down or cheat. **T** is the threshold: T + 1 roster
members can decrypt, and T or fewer cannot. The largest size, called Small, has 19 members, a roster
of 14 and a threshold of 9: its DKG survives 5 failing members, and 10 of its 14 roster members
decrypt. The size for tests, called Minimum, has 3 members, a roster of 2 and a threshold of 1.

## What the node works with

A ciphernode lives between four things. Each gives it something it needs, and none of them promises
very much.

**The contracts**, on a blockchain, are the referee. They hold the one order of events that every
node agrees on: who is on the committee, when each deadline falls, which key and which result were
accepted, who was paid and who was slashed. What they do not offer is speed. A log counts only once
enough blocks have confirmed it, a transaction may not land, and the node sees the whole chain
through a single RPC endpoint that can fall behind. Chapter 5 is about living with that.

**The peer-to-peer network** is how the members reach each other. Keys, shares, proofs and votes are
too many and too large to go through the chain, so they travel between the nodes directly. The
network promises nothing about delivery, order or history, and anyone at all can connect and send.
That is chapter 6.

**The cryptography** provides threshold encryption, and proofs that let anyone check a contribution
without trusting whoever made it. It is slow. One proof can take hours, and the **prover**, the
program that makes it, needs gigabytes of memory. That is chapter 4.

**The operator's machine** provides a process, a disk, a clock and the operator's keys. The process
can stop at any instruction, it gets restarted and upgraded, and the clock is never exactly right.
Chapters 2 and 7 deal with those.

Chapter 3 is about what the members do with all four: the protocol they follow.

## What can go wrong, and where it is handled

Here is one failure in full. During the DKG, a member announces its encryption key to the committee,
and crashes before it has saved anything. When it starts again it knows nothing of that key, so it
makes a new one. The other members kept the first key, and they encrypt their shares to it. The
member cannot read them, and it has put itself out of the DKG.

Nobody attacked that member, and no message was lost. It forgot a promise. The same kind of trouble
can come from any side, and it helps to sort it by where it comes from.

Some of it comes from the node itself. It can crash at any instant, with work half done. Its timers
fire late and its clock drifts. A proof that it started an hour ago may no longer be wanted by the
time it finishes.

Some comes from the other members. They have to agree on things with nobody in charge. The one
member whose turn it is to publish can go silent, and a whole stage can stall. And a member can
cheat, by sending a proof that does not hold.

The rest comes from outside. Recent blocks get replaced, and the RPC endpoint falls behind. Messages
are lost, or pass while the node is down, and strangers can flood it. And sooner or later the node
has to be upgraded while it is in the middle of its work.

The table below is the same list with the design's answer to each, in one line. It is also a map of
the book.

| What happens                                           | The design's answer                                                                                            | Chapter |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------- |
| The node crashes, at any instant                       | It records every input, with the work that the input causes, in one transaction, and rebuilds itself by replay | 2       |
| Work was under way when it crashed                     | The unfinished work is on disk and runs again. All work is built to be safe to run twice                       | 2, 4    |
| A timer fires late, or a clock is off                  | Time is an input, and every input first applies the deadlines that have passed                                 | 2       |
| A proof takes an hour, and the E3 moves on meanwhile   | Proofs run outside the protocol's logic, and are stopped when the node no longer owes them                     | 2, 4    |
| The members must agree, and no one is in charge        | Cutoffs, reports that only grow, and one roster that the chain verifies                                        | 3       |
| The member that must publish stalls                    | The next member takes over after a time budget                                                                 | 3       |
| A stage stalls                                         | The nodes take turns to mark the E3 failed and to settle it                                                    | 3, 5    |
| A member sends a proof that fails                      | The members check the same evidence, vote, and propose a slash                                                 | 3, 4    |
| Recent blocks are replaced, or the RPC endpoint lags   | The node acts on confirmed logs only, and the chain says when a call is finished                               | 5       |
| A message is lost, or the node was down when it passed | Its sender sends it again while the work it feeds still runs                                                   | 6       |
| A stranger floods the node                             | A message is judged before anything is written, and every queue has a limit                                    | 6       |
| The node must be upgraded in the middle of its work    | It **drains**: it takes no new E3 and finishes the ones it has                                                 | 7       |

## What the node must guarantee

The decision log records decisions, not goals. But read as a whole, its decisions are clearly
protecting a small number of promises. They are worth stating outright, because they are the
yardstick for everything that follows.

1. **One answer per question.** A member never sends two versions of the same contribution, such as
   two keys or two sets of shares, however many crashes and retries happen in between.
2. **Record first.** The node never acts on a decision that it has not recorded, and never forgets
   work that it recorded.
3. **A cutoff holds.** What comes after a deadline does not count, however late a timer fires and
   whenever the node rebuilds its state.
4. **Every E3 ends.** A member that stalls is replaced, a stage that stalls is failed and settled,
   and the node deletes an E3's data, its key share included, once it owes the E3 nothing.
5. **A stranger costs nothing durable.** The node judges a message before it writes anything, and
   every queue has a limit.
6. **An accusation needs evidence that anyone can check.** The node accuses only over a signed proof
   that fails, votes only on a proof that it verified itself, and never blames a peer for its own
   trouble, such as a full disk.
7. **The chain decides.** Where nodes can see things differently, the node follows the chain's
   confirmed facts, not its own view and not a peer's word.
8. **Secrets stay sealed.** A key share is stored encrypted, no path leads from the network to it,
   and it is deleted with its E3.

One constraint comes from outside the node. The contracts do not change, so every byte that a
contract verifies has to stay exactly what the earlier node produced (D7).

## What the earlier node showed

This node replaces an earlier one, which was a set of actors on an event bus. It was written beside
the earlier one, with no compatibility layer between them (D1). The decision log ends with the
problems that led to the rewrite, each with the code it was found in. Three of them show why the
answers above cannot be added one component at a time.

Recovery was a second code path. The earlier node kept 11 kinds of recovery records beside its
actors' snapshots and its event log. While it replayed, every actor had to be told not to act.
Nothing enforced that, and two bugs came from actors that were not told. A 1,288-line gate existed
to remove the job requests that a replay sent again.

Delivery inside the node could fail in silence. The event bus waited up to 30 seconds for a slow
consumer, and then dropped the event.

And every consumer of a message had to check the sender itself, because the network checked only the
message's E3 and chain.

So the rewrite makes crash safety, duplicates and admission properties of the node's structure,
where the earlier node had them as features of single components. Chapter 2 describes that
structure.

## See it run

In the playground:

- [A quiet E3](https://theinterfold.github.io/ciphernode/playground/#scenario/quiet): four
  operators, a committee of three, and nothing goes wrong. Step from the request to the plaintext.
  [Appendix E](appendix-e-one-e3.md) lists the same run, input by input.
- [The requester never computes](https://theinterfold.github.io/ciphernode/playground/#scenario/no-ciphertext):
  the key is published and no ciphertext comes. The nodes mark the E3 failed in turns, settle it,
  and let it go.

## Read the code

1. [`Stage`] and [`ChainFact`]: the chain's side of the story above, one variant per event.
2. [`Transaction`]: the seven things a node can ask the chain to do.

---

[Contents](README.md) · Next: [2. The architecture](02-the-architecture.md)

[`Stage`]: ../../crates/protocol/src/node.rs#L51
[`ChainFact`]: ../../crates/protocol/src/node.rs#L132
[`Transaction`]: ../../crates/protocol/src/node.rs#L546
