# 3. The protocol

> **Part II · The mechanisms.** One E3 as a node lives it, from the lottery to the moment it deletes
> its key share. The members have no leader and run no agreement protocol among themselves. This
> chapter shows what they follow instead, phase by phase.

## Agreeing with nobody in charge

A committee is a handful of nodes that have never worked together, will be dissolved when their E3
ends, and cannot take each other's word for anything. Yet they have to end up with one key, built
from the same members' contributions, and publish it once. The usual tool for that is an agreement
protocol, with a leader, rounds and votes. This protocol has none of those. What it has instead are
three things that every member already shares.

The first is the chain. Every node reads the same facts in the same order: who is on the committee,
which key was accepted, which member was expelled. Anything that must be identical for everyone is
decided there, and a node never takes a peer's word for it.

The second is the clock. Chain facts carry deadlines, and the protocol's rules turn them into
cutoffs, time budgets and turns. After the cutoff, a key no longer counts. If the aggregator has not
published within its budget, the next member takes over. Each node applies these rules by its own
clock (chapter 2), so two nodes can disagree for a short while.

The third is that the rules are written so that a short disagreement does no harm. A member keeps
the first key that another member sends and ignores any later one. A report of what a member has
verified may grow and never shrinks. And where two members might both act, the chain accepts one
result and has no use for the other.

Keep those three in mind. Every phase below is some combination of them.

## Selection

Selection has to fill N seats from all the operators in the registry, and it has to do so before any
committee exists, which means before there is anybody a node could exchange trusted messages with. A
ticket also costs gas to submit, so a node should not submit one for work that it cannot take.

So selection uses no messages at all. Each node works out the result alone, from data that every
node has, and the contract confirms it.

### The node's copy of the registry

That data is the operator registry. The node does not ask the contract for it when a request
arrives. It builds its own copy from the chain's logs as they come in: for every operator, a history
of when it was active, how many tickets it held and who owned its bond, each change with its time
(D20).

It has to be a history because of the question the contract asks. A request made at time t is judged
by who was eligible at t − 1, not by who is eligible now, so that nobody can adjust their standing
in reaction to the request. With a history, the node can answer that question for any past moment
without reading the chain again. One consequence is sharp enough to have a test of its own: a change
that lands in the request's own block does not count.

### From request to ticket

A request arrives as a chain fact, with everything it froze: the ticket price, the time of the
request, the window for the DKG, and whether the committee is capped at one seat for each bond
owner. Nothing can be ranked yet, because the lottery needs a random seed, and the seed comes from a
randomness provider a little later.

When the seed arrives, the node ranks. It takes the operators that were eligible at t − 1 and can
still submit now, and scores each of their tickets against the seed. A score is a hash of the
operator, the ticket's number, the E3 and the seed, and a lower score is better. Each operator
counts with its best ticket. Every node computes the same hashes from the same registry, so they all
arrive at the same order without exchanging a word.

The node then submits its own best ticket, on one condition: it must hold tickets in fewer running
E3s than it has tickets. That is the node's load limit. It is worked out from the E3s in the
machine's state every time, so there is no separate counter that could drift away from the truth.

A node that could not submit when the seed came may be able to a little later. So whenever a chain
fact changes this node's own activity or listing, it ranks again in every request that it holds no
ticket for.

### The owner cap

A request can limit the committee to one seat for each bond owner. This is the one place where the
node's own registry is not enough. Whether an owner may hold a seat depends on rules that live only
in the contract: cooldowns after admission, pauses, credential windows.

So before it ranks such a request, the node asks the bonding registry which operators are eligible
at t − 1. This is the `ReadEligibility` effect of chapter 2. The read is given 20 seconds, and it
must finish 20 seconds before the ticket deadline. With an answer, the node ranks a shortlist of
owners and submits nothing if it is not on it. Without an answer in time, it ranks every eligible
operator and leaves it to the contract to reject the ones it will not take. A slow RPC endpoint can
therefore cost a wasted ticket, but it never stops a node from submitting.

### After the ticket deadline

Once the ticket deadline has passed, someone has to call `finalizeCommittee`, and no one is in
charge of doing it. Every ticket holder owes the call. They take turns in the order of their rank,
30 seconds apart, so that the first call has time to land before the second is sent. Turns come back
at the end of this chapter, because the same rule serves three different calls.

The chain then logs the finalized committee, and selection is over. A node that is on the committee
records its members and starts its DKG. The committee is sorted by address, and a member's position
in that order is its **party ID** from then on. Every other node forgets the E3 at once.

### What it costs

Ranking alone means that a node can pay for a ticket that does not win a seat. It also means that
the node's copy of the registry has to be complete. A node that had missed some registrations would
be ranking a different lottery from everyone else, and chapter 5 describes the check that guards
against that.

The load limit belongs to each node, and nothing coordinates it across the fleet. If many operators
stop taking work at the same time, a request can be left without a committee (chapter 7).

## The DKG

The DKG takes a member from the finalized committee to a public key on chain, and leaves each roster
member holding a key share. Chapter 1 told it in one paragraph. Here is what makes it hard.

Every member depends on every other one. A dealer cannot deal until it has the others' encryption
keys, and nobody can add up a key share until it is settled which dealers count. But any member may
be slow, down, or cheating. The others cannot wait for it for ever. Nor can they each give up on it
at a different moment and end up with different keys.

Four questions follow from that, and this section answers them in turn. How long does a member wait?
Which dealers make the key? Who publishes it? And what happens to a member that misbehaves?

Two habits of the design keep the rest simple. Members are numbered by party ID, and that order
decides both the slots of the roster and who aggregates. And a node keeps its own progress strictly
apart from what its peers send. A peer's message can arrive at any moment, whatever stage this node
has reached, so the node stores it until it is needed.

### The clock

The request froze a window for the DKG, and the finalized committee comes with the chain's deadline
for it. The window is the stretch of time that ends at that deadline, and two points inside it
matter.

```text
 0%                  10%                                      75%                  100%
  │───────────────────│────────────────────────────────────────│────────────────────│
 window start     key cutoff                             share checkpoint      DKG deadline
```

A member's encryption key that is not valid by the **key cutoff** does not count. From the **share
checkpoint**, a member stops waiting for dealers that it has not heard from. Both are cutoffs and
not starting signals. When every member is present and quick, the whole DKG is over long before
either of them, as in the run of [Appendix E](appendix-e-one-e3.md).

### The eight steps

A roster member deals with two different shares. Its **secret key share** is what it will use to
decrypt. In step 5 it sends proofs of that share and keeps the share itself. Its **share of the
public key** is a contribution the aggregator can add to the others; that is what it sends in
step 6. The last column gives the message names in the code. Select an `EncryptionKey` delivery
in the playground to see whose key arrived and what the receiving node did with it.

| #   | Step                    | Who            | Sends                        |
| --- | ----------------------- | -------------- | ---------------------------- |
| 1   | Encryption key          | every member   | `EncryptionKey`              |
| 2   | Shares                  | every member   | `Shares`, one per recipient  |
| 3   | Ready report            | every member   | `Ready`                      |
| 4   | The roster              | the aggregator | `Roster`                     |
| 5   | The secret key share    | roster members | `DecryptionKey` (proofs)     |
| 6   | Share of the public key | roster members | `Keyshare`                   |
| 7   | Node fold               | roster members | `NodeFold`                   |
| 8   | The committee key       | the aggregator | a transaction, not a message |

#### 1. Encryption key

Each member makes an encryption key and announces it, as in the example that ran through chapter 2.
A node keeps the first signed key that it receives from each other member, and has a job check it.
Key collection closes as soon as every member that has not been expelled has a valid key. At the key
cutoff it closes anyway, provided that at least H members have valid keys and this node's own is one
of them. With fewer than that, the DKG fails at this node.

#### 2. Shares

Now every member deals. One job makes the dealer's whole contribution: its share of the public key,
its secret split into shares, and each share encrypted to the member it is meant for, all with their
proofs. The dealer sends one `Shares` message to each recipient. A member that has no valid key, or
that was expelled, gets nothing.

On the receiving side, a node keeps the first signed shares from each dealer and runs one check for
each dealer (D13). It decrypts the shares with its own key and compares them with what the dealer
committed to.

#### 3. Ready

A member now tells the others whose shares it was able to verify. Its **Ready report** names those
dealers, itself included. It sends the report once it names at least H dealers and there is nothing
left worth waiting for: every dealer has a verdict, or the share checkpoint has passed, or the only
dealers missing are ones whose keys never counted.

A report can be sent again with more dealers in it, but never with fewer. A member's later report
has to contain its earlier one (D12). That one rule is what lets the others build on a report
without fearing that it will be taken back.

#### 4. The roster

This is the step where an agreement protocol would normally go. The roster is the H dealers whose
shares every roster member will add up, so all of them must use the same one. And the members do not
vote on it.

The aggregator proposes. It takes the first H dealers, in party order, whose Ready reports all name
each other. Each member then checks the proposal against what it has seen for itself. A roster is
usable if neither its proposer nor any of its dealers has been expelled, and if this member's own
report, the proposer's report, and every report it holds from a dealer in the roster all contain it.
A member accepts the usable roster from the lowest-numbered proposer that is not later than the
current aggregator. Accepting fixes the roster for that member (D16), and in the same step the
member starts on step 5.

This is not Byzantine agreement, and it does not have to be. Members could in principle accept
different rosters. But the chain will verify one key proof, for one roster, and decryption takes the
roster from that proof and from nowhere else. A member that built on another roster finds out then.

#### 5. The secret key share

Each roster member adds up the shares that the roster's dealers sent it. The sum is its key share,
sealed on disk, with proofs that the sum uses exactly the shares that those dealers committed to. A
member outside the roster makes no key share. It still checks the proofs of every roster member, so
that if one of them fails, an accusation can gather enough votes (D15).

#### 6. Share of the public key

A roster member sends its share of the public key, in a `Keyshare` message, once it has a verdict on
the key share proofs of every other roster member. If T or fewer roster members turn out to have
a valid key share, the key could never be used to decrypt, and the DKG fails here.

#### 7. Node fold

In parallel, each roster member folds all of its own proofs into a single recursive proof and sends
it. The public inputs of the fold commit to the member's key share. Those commitments are the
member's **anchors**. The chain will store them, and every decryption share that the member sends
later is checked against them.

#### 8. The committee key

Every member keeps the roster's keyshares and folds, which means that any member is able to act as
the aggregator. Whoever it is checks each keyshare, folds the roster members' folds together one at
a time as they arrive (D43), adds up the shares of the public key, and proves the result. That goes
to the chain as one transaction. When the chain logs the key, the DKG is over and decryption begins.

### Failover

Steps 4 and 8 each need exactly one member to act, and so does publishing the plaintext later. One
rule answers the question "who?" for all three.

The aggregator is the first member in party order that the chain has not expelled, that the members
have not convicted (the section on accusations explains that word), and that has not used up its
time. Its time is a **budget**: 10 minutes to propose a roster, 40 minutes to publish the key, 10
minutes to publish the plaintext. A budget starts when this node sees that the work can begin, for
example once every roster keyshare has arrived. When it runs out, the next member takes over with a
fresh budget, and the last member left keeps the role.

Notice that no message says "I am taking over". Each node runs the rule on its own clock, so for a
while two members can both believe that they are the aggregator. Nothing breaks. An aggregator that
has started finishes its work, and the chain takes one key.

### When a DKG stops here

A DKG can stop at a node for six reasons.

| The failure                 | Its cause                                                                     |
| --------------------------- | ----------------------------------------------------------------------------- |
| `StartedAfterKeyCutoff`     | This node read the finalized committee at or after the key cutoff             |
| `TooFewKeys`                | At the cutoff, fewer than H keys are valid, or this node has not sent its own |
| `Expelled`                  | The chain expelled this node                                                  |
| `RosterMemberExpelled`      | The chain expelled a roster member before the key was published               |
| `TooFewValidDecryptionKeys` | T or fewer roster members have a valid decryption key                         |
| `DeadlinePassed`            | The DKG deadline passed                                                       |

All six are local. The node notes why it stopped and which members it was still waiting for, so that
its operator can read it, and it stops its own DKG work. It does not fail the E3. The chain does
that, at its own deadline. Another member's key may still land, and for that reason the node keeps
its sealed key share.

Two different things can take a member out of the picture, and the protocol keeps them apart with
care. **Expelled** is a chain fact. Every node will read it, so every rule is allowed to use it:
nobody waits for an expelled member, and no roster may contain one. **Convicted** is this node's own
count of the votes against a member, and nodes reach it at different times. So a conviction only
moves work away from the member. It stops being the aggregator, and this node will not propose a
roster that includes it (D31, D48). A conviction does not make this node reject a roster that
somebody else proposed. If it did, members that had counted different votes would refuse each
other's rosters and stall the same DKG.

### What it costs

Doing without an agreement protocol is cheap in messages, and it has three prices.

The first is that the roster is only really settled by the chain. A member that accepted another
roster than the one that is published holds a key share for the wrong sum. It sends no decryption
shares, so the committee has one member fewer to decrypt with.

The second is that a roster, once accepted, needs every one of its members to the end. The
aggregator waits for the keyshare and the fold of each of them, and a roster member that is expelled
before the key is published stops the DKG. So the N − H members that a DKG can lose are lost before
the roster is fixed, and not after (D16, D27).

The third is time. Nobody can announce that the aggregator is stuck, so the others can only wait out
its budget, and the budget for the key is 40 minutes. A conviction is the one shortcut: enough votes
against the aggregator move the work on at once.

## Decryption

### One chain fact is the authority

Decryption begins with a single chain fact, the published key, and that fact carries everything that
decryption will trust: the committee in the registry's order, the commitment to the key, the roster,
and the anchors of each roster member. The chain reader takes the roster and the anchors out of the
public inputs of the key proof, so they are exactly what the contract verified (D18).

The node adds only two things from its own state. One is which members were expelled or convicted.
The other, on one condition, is its sealed key share. The condition is that the node added up its
share over the very roster that the chain published. If it used another roster, it sends no
decryption shares, although it still collects the others' shares and can still aggregate them.

The rule cuts the other way too, and that is the more useful direction. A node whose own DKG failed
locally, because it restarted or read the chain late, still decrypts if the chain published the
roster that its key share was made for. What the node's DKG concluded does not matter. What the
chain says does. And gossip never supplies the roster, the commitments or the anchors.

### The ciphertext is fetched

Then nothing happens until the encrypted result exists. The chain fact that announces it carries the
hash of its bytes, a locator in the availability layer's own format, and the deadline for
decryption. The machine never reads the locator. It emits a `Fetch`, and the shell does the rest: it
retrieves the bytes, checks that they hash to the chain's value, stores them as a blob, and tells
the machine. It keeps trying until it succeeds.

Two things follow. A slow availability layer delays this one E3 and nothing else (D23). And since a
member makes shares only of bytes that it fetched and checked against the chain's hash, a peer can
never hand it something to decrypt.

### Any member can aggregate

Each roster member with a usable key share now makes its decryption shares, one for each ciphertext
in the payload, each with a proof, and sends them. Every member keeps the first correctly signed
shares from each roster member, whether it is in the roster itself or not.

That last part is deliberate. Combining shares needs no secret, so any member that holds enough of
them can produce the plaintext, even one outside the roster. The failover rule of the DKG picks the
aggregator, this time from the whole committee, with a budget of 10 minutes that starts when a node
has both the ciphertext and the shares of T + 1 roster members.

In the run of [Appendix E](appendix-e-one-e3.md), parties 0 and 1 form the roster. Party 0 has both
sets of shares at second 100,504, checks them, and submits the plaintext two seconds later. Party 2,
outside the roster, has fetched the ciphertext and kept both sets of shares. If the other two had
stalled, it would have published the result without ever holding a key share.

### What the aggregator checks

The aggregator checks the shares of every roster member that it has, its own included, and combines
the first T + 1 valid ones in party order. A share is valid only if its proof verifies and is about
the right things: this ciphertext, this share, and the anchors that the chain recorded for its
sender (chapter 4). A member that forwards somebody else's valid proof gains nothing by it.

A share whose bytes do not match its proof is left out. A share whose signed proof fails is left out
too, and its sender is accused. The aggregator keeps waiting for more shares for as long as T + 1
valid ones are still possible, and gives up when they are not. Like a failure of the DKG, that is
local: the chain fails the E3 only when its deadline passes.

### What it costs

Decryption is the simplest phase, because everything it trusts arrives in one fact. What it lacks is
slack. Only roster members can make shares, and T + 1 of them are needed. Each roster member that is
down, expelled, or holding a key share for the wrong roster comes out of the H that there are. A
Small committee has four to spare. The other two sizes have none: every member of the roster is
needed (chapter 4 has the numbers).

## Accusations

### What counts as a fault

Every check of a member's contribution ends in one of three verdicts.

| Verdict   | Meaning                                                                              | What follows               |
| --------- | ------------------------------------------------------------------------------------ | -------------------------- |
| `Valid`   | The proofs verify, and the bytes are the ones that the proofs commit to              | The contribution counts    |
| `Invalid` | The proofs verify, but the bytes do not decode, or are not what the proofs commit to | The sender is left out     |
| `Fails`   | A proof that the member signed does not verify                                       | Evidence for an accusation |

Only the third leads to an accusation, because only then is there evidence that a third party can
check: a proof, the member's signature on it, and a verifier that rejects it (D27). The protocol
protects that distinction. A check verifies every signed proof before it compares any bytes, so a
mismatch can never hide a failing proof (D47). And when a check cannot run at all, because a
verifier crashed or the disk is full, that is an error and not a verdict. The job runs again, and a
node never accuses a peer because of its own trouble.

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

The member that found the failing proof opens a **window** for it, which is a ballot. Everything
about the window is fixed, so that every vote in it signs the same four values: an ID for the
accusation, made from the chain, the E3, the accused and the type of proof; a hash of the evidence;
the time the window opens; and the time it closes. The accuser signs its own vote and gossips it
together with the signed proof, so that the others can check exactly the same bytes (D28).

#### The voters

Another member first checks that the accusation makes sense: the accused is a member that has not
been expelled, it did sign this proof, and the accuser's vote counts. Then it verifies the proof
itself. If the proof fails, and the evidence is the same, it signs a vote for the same window. If
the proof holds, it does nothing. A member never votes on another member's word. A failure found in
one proof is never a vote against another, and the accused does not vote.

A vote counts when a member that has not been expelled signed it for this E3, when its window is no
longer than the validity that the request froze and has not closed, and when the window does not
start more than 30 seconds in this node's future. The contract allows the same 30 seconds against
the chain's time, which is one of the reasons why a node's clock has to stay close to the chain's.

#### Quorum

When a window holds the votes of H different members, the node records the accused as convicted,
even if its own check of the proof is still running. From that moment the failover rule passes over
the accused, without waiting for the chain or for a 40-minute budget (D31).

Sending the slash to the chain takes more. The node must have found the proof failing itself, with
the same evidence, and it must be among the first three voters by address. Those three take turns,
30 seconds apart. The call carries the disputed proof and the voters' signatures, and the contracts
require H votes as well.

#### Expulsion

If the slashing policy that the contract executes removes the member from the committee, the
registry logs the expulsion, and it reaches every node as a chain fact. The cases against that
member end, and its own votes in other windows are removed. A window that loses a vote this way is
sent again once it has H votes left, because the contract rejects a slash that names an expelled
voter.

### Windows must have a reason to stay open

An open window keeps the E3 at the node, with its data and its key share. That makes windows
something a cheat could try to abuse, to make every node keep every E3 for ever. So a member opens
one window for each accusation in the whole life of an E3. Accusations made in the same second
combine only if their ID, their evidence and their deadline match, and each voter counts once. While
a window still lacks evidence, the different proofs brought for it are all checked, so that a copy
of a ballot with another proof cannot keep the real evidence out. And a window with nothing left to
check and no evidence found closes (D50).

### What the request froze

Votes are signed for one slashing manager and are valid for one period, and both are fixed at the
moment of the request: the manager that the Interfold used then, and the vote validity that the
registry had then. A validity of zero switches accusations off for that E3. And a node that runs
without a prover, which only test deployments allow, never accuses anyone, because its stand-in
proofs prove nothing.

### What it costs

An accusation needs voters that still hold the E3, and that is where this mechanism is weakest. A
member lets a completed E3 go at once, together with its key share. If an accusation reaches it
after that, it cannot vote. The decision log records this as a known limit (D32).

The mechanism also catches only one kind of misbehavior, a signed proof that fails. A member that
sends bytes that do not match a valid proof is left out and not punished. A member that stays silent
is replaced by failover, or waited out by a deadline.

## Endings

### Deadlines come from the chain

The contract fails an E3 whose stage has outlasted its deadline, but only when somebody calls it. So
for every stage the node remembers the deadline that came with the stage's chain fact.

| Stage                    | The deadline that the node watches                   |
| ------------------------ | ---------------------------------------------------- |
| `Requested`, no seed yet | the randomness deadline                              |
| `Requested`, seeded      | the ticket deadline plus the DKG window              |
| `CommitteeFinalized`     | the DKG deadline                                     |
| `KeyPublished`           | the compute deadline, by which the ciphertext is due |
| `CiphertextReady`        | the decryption deadline                              |

The second row adds the DKG window on purpose, so that it also covers a full committee that nobody
finalized.

### Duties and turns

Three calls can be made by many nodes, where one transaction is enough. The protocol calls each of
them a **duty**.

| Duty        | The call            | The node owes it when                                   |
| ----------- | ------------------- | ------------------------------------------------------- |
| Finalize    | `finalizeCommittee` | it holds a ticket and the E3 is still `Requested`       |
| Mark failed | `markE3Failed`      | the E3's stage has a deadline, and the node has a place |
| Settle      | `processE3Failure`  | the chain failed the E3 and has not settled it yet      |

If every node that owed a duty sent its call at the same instant, all but one would waste their gas.
The machine has no randomness to spread them out with. So the nodes take **turns**:

```text
 turn = start + 1 s + 30 s × place          places past the 20th share the 20th turn
```

A node's place is its rank among the candidates for finalizing, and its party ID for the other two
duties. Before a committee exists there are no party IDs, so the place is the node's position among
the operators eligible for the request, in address order. The start is the ticket deadline for
finalizing, the stage's deadline for marking failed, and the time of the failure for settling (D24).

A turn is not a promise to send. Before a node sends, its chain writer looks at the chain (chapter
5), and if another node's call has already done the job, it sends nothing. A call is remembered
together with the stage and the deadline it was for, so that a later stage, or a deadline that
moved, owes it afresh. And a turn that a node discovers more than 30 seconds late counts again from
the moment of discovery, so that nodes which restart together do not all call at once.

### When the chain completes an E3

The node lets the E3 go at once, with its blobs and its key share, unless accusation work is still
open. An open window keeps the E3 until the last one closes. Evidence that is still on its way keeps
it for one vote-validity period at most (D32, D50).

### When the chain fails an E3

The node stops its DKG and decryption work, and then keeps the E3 for as long as it has a reason to.
There are three.

| Reason     | The node keeps the E3 until                                                              | It applies when                      |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------ |
| Settlement | the chain logs that the failure was settled                                              | the node has a place in the line     |
| Release    | a slashing manager logs that the E3's dependencies are released                          | the node holds work of the committee |
| Accusable  | the failure time, plus 24 hours 5 minutes and the vote validity when a slash is possible | every failure                        |

For failures such as a timeout of the DKG, no peer acted against the protocol, so the third reason
lapses at the failure itself. The second exists because accusations that expel nobody can still come
after settlement, until governance closes the E3 in the slashing manager, and they can need the
committee's proofs.

### Leaving

The E3 leaves when its last reason lapses. The machine removes it, drops the messages it was keeping
for it, and remembers its ID among the last 1,024 E3s that ended, so that a late message for it is
dropped on arrival. The shell deletes its blobs (chapter 2).

### How long an effect is owed

The same question, "does the node still owe this?", applies to work that is already running. Chapter
2 said that every effect states how long it is owed. These are the three answers (D41).

| Owed while                                                    | Which effects                                                                                                                 |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| the DKG runs here: no key on chain yet, and no failure here   | DKG jobs that make something, DKG signatures, DKG messages and the fetches of their blobs                                     |
| the E3 is live: the chain has neither completed nor failed it | decryption work, tickets, finalizing, publishing the key and the plaintext, the fetch of the ciphertext, the eligibility read |
| the node holds the E3                                         | checks of members' proofs, accusation work, marking failed, settling, slashes, notes                                          |

After every step the shell asks the machine about each running task, and stops the ones that are no
longer owed. A check of a member's proof belongs to the third row, because a bad proof is still an
accusation after the key is published. Publishing the key belongs to the second, because parts of
the key are sent after the chain has logged it.

### What it costs

Turns trade gas for time. The node in the twentieth place waits about ten minutes for its turn, and
when the first nodes in line are down, the call waits until their turns have passed.

Keeping an E3 has a cost as well, which is the key share that stays on disk with it. A failed E3
whose committee did work is kept until governance releases it, and if governance never does, the
node keeps that work for good (D24).

## Read the code

1. [`Node::apply_chain`]: one arm for each chain fact, which makes it the table of contents of the
   protocol.
2. [`candidates`] and [`Node::rank`]: the lottery, and every reason for which a node does not
   submit.
3. [`keys.rs`], whole: 140 lines that show the pattern of every DKG step. Then [`Dkg::is_usable`]
   and [`Dkg::select_ready_roster`], the two rules of the roster.
4. [`Failover`]: 120 lines, used three times.
5. [`Decryption::advance`]: the aggregator, from the first share to the submission.
6. [`Accusations::admits`] and [`Accusations::reached`]: who may accuse, and what a quorum does.
7. [`turn`], [`E3::owed`] and [`E3::keeps`]: the turns, the duties, and every reason to keep an E3.

## See it run

In the playground:

- [A quiet E3](https://theinterfold.github.io/ciphernode/playground/#scenario/quiet): the tickets,
  the eight steps and the decryption, with nothing going wrong.
- [A member is down through the DKG](https://theinterfold.github.io/ciphernode/playground/#scenario/member-down):
  the roster forms without it.
- [The key publisher's writer stalls](https://theinterfold.github.io/ciphernode/playground/#scenario/writer-stalls):
  the aggregator cannot reach the chain, and after its budget the next member publishes the key.
- [A dealer cheats](https://theinterfold.github.io/ciphernode/playground/#scenario/dealer-cheats): a
  failing proof, the accusation, the votes and the slash proposal.
- [The requester never computes](https://theinterfold.github.io/ciphernode/playground/#scenario/no-ciphertext):
  the nodes mark the E3 failed in turns, settle it, and let it go.
- [A Small committee](https://theinterfold.github.io/ciphernode/playground/#scenario/small-committee):
  19 members, and a roster of 14 dealers.

In the tests:

- [`a_node_takes_at_most_as_many_e3s_at_once_as_it_has_tickets`]
- [`at_the_key_cutoff_h_valid_keys_suffice`]
- [`a_later_member_s_roster_waits_until_the_aggregator_s_budget_runs_out`]
- [`decryption_gets_this_node_s_key_only_for_the_roster_it_summed`]
- [`the_aggregator_combines_exactly_t_plus_one_valid_shares`]
- [`a_member_votes_for_an_accusation_once_its_own_check_of_the_proof_fails`]
- [`a_stalled_stage_is_marked_failed_once_in_this_node_s_turn`]
- In the simulator, with crashes and lost messages:
  [`members_that_accept_a_roster_accept_the_same_one`].

---

Previous: [2. The architecture](02-the-architecture.md) · [Contents](README.md) · Next:
[4. The cryptography](04-the-cryptography.md)

[`Node::apply_chain`]: ../../crates/protocol/src/node.rs#L879
[`Node::rank`]: ../../crates/protocol/src/node.rs#L1117
[`candidates`]: ../../crates/protocol/src/selection.rs#L57
[`keys.rs`]: ../../crates/protocol/src/dkg/keys.rs
[`Dkg::is_usable`]: ../../crates/protocol/src/dkg/roster.rs#L173
[`Dkg::select_ready_roster`]: ../../crates/protocol/src/dkg/roster.rs#L192
[`Failover`]: ../../crates/protocol/src/failover.rs#L20
[`Decryption::advance`]: ../../crates/protocol/src/decryption/mod.rs#L442
[`Accusations::admits`]: ../../crates/protocol/src/accusation/cases.rs#L187
[`Accusations::reached`]: ../../crates/protocol/src/accusation/cases.rs#L452
[`turn`]: ../../crates/protocol/src/e3.rs#L197
[`E3::owed`]: ../../crates/protocol/src/e3.rs#L826
[`E3::keeps`]: ../../crates/protocol/src/e3.rs#L296
[`a_node_takes_at_most_as_many_e3s_at_once_as_it_has_tickets`]:
  ../../crates/protocol/src/node.rs#L1730
[`at_the_key_cutoff_h_valid_keys_suffice`]: ../../crates/protocol/src/dkg/tests/keys.rs#L105
[`a_later_member_s_roster_waits_until_the_aggregator_s_budget_runs_out`]:
  ../../crates/protocol/src/dkg/tests/roster.rs#L64
[`decryption_gets_this_node_s_key_only_for_the_roster_it_summed`]:
  ../../crates/protocol/src/dkg/tests/aggregation.rs#L312
[`the_aggregator_combines_exactly_t_plus_one_valid_shares`]:
  ../../crates/protocol/src/decryption/tests.rs#L264
[`a_member_votes_for_an_accusation_once_its_own_check_of_the_proof_fails`]:
  ../../crates/protocol/src/accusation/tests.rs#L288
[`a_stalled_stage_is_marked_failed_once_in_this_node_s_turn`]:
  ../../crates/protocol/src/node.rs#L2494
[`members_that_accept_a_roster_accept_the_same_one`]: ../../crates/testing/sim/src/tests/dkg.rs#L73
