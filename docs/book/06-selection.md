# 6. Selection

> **Part III · The life of an E3.** Each node decides alone whether to submit a ticket. It ranks the
> operators from its own copy of the registry, as the contract will, and asks the chain only what
> the contract alone can answer. No peer message is involved.

## Where it starts

`E3Requested` creates the E3, and the seed makes it rankable. `CommitteeFinalized` ends selection: a
member starts its DKG (chapter 8), and every other node forgets the E3.

## What the node has to decide

- **Whether to submit, and which ticket.** A ticket costs gas, and a node should take only the work
  it can do. It scores tickets exactly as the registry does ([`ticket_score`]).
- **What the contract will see.** The contract judges a request made at time `t` by each operator's
  eligibility and ticket balance at `t − 1`. The node must answer that question from its own data.
- **What only the contract knows.** Under an owner cap, whether an owner may hold a seat depends on
  rules that live only in the contract.
- **Who finalizes.** After the ticket deadline someone must call `finalizeCommittee`, and no one is
  in charge.

## The design

### The node's copy of the registry

The node builds its [`Registry`] from logs: for each operator, the timestamped [`History`] of its
activity, ticket balance and bond owner. [`Registry::eligible_at`] answers the contract's question
for any past time: which operators were active, held at least one ticket at the request's price, and
who owned their bond. So selection reads no contract state for the ordinary case (D20). Reading at
`t − 1` has one sharp edge: a change in the request's own block does not count
([`a_change_in_the_request_s_own_block_does_not_count`]).

### From request to ticket

A request's selection is one small state ([`Selection`]):

```text
 Unseeded ──── seed ────▶ Seeded ──── rank ────▶ Ticketed
                           │  ▲
        owner-capped only  ▼  │  the answer, or 20 s without one
                          Reading
```

`E3Requested` carries what the request froze: the ticket price, the request time, the DKG window and
whether an owner cap applies ([`CommitteeRequest`]). When the seed arrives ([`Node::select`]), the
node ranks ([`Node::rank`]). It takes the operators eligible at `t − 1` that can still submit now,
being listed and active ([`submitters`]), scores each one's best ticket, and sorts them
([`candidates`]). If this node is a candidate, and holds a ticket in fewer running E3s than it has
tickets, it submits its best ticket and remembers its rank ([`E3::submit_ticket`]).

That last condition is the node's load limit. It is computed from the E3s in the state, so no
separate counter can drift. And when a chain fact changes this node's own activity or listing, it
ranks again in every request it holds no ticket for ([`Node::rank_open`]): a node that could not
submit when the seed came may be able to before the deadline.

### The owner cap

A request can cap the committee at one seat per bond owner. The node then shortlists up to
`N + (N − T) + margin` owners ([`candidate_owners`]), ranking each owner's best operator before the
backups, and a node outside the shortlist submits nothing.

Before it ranks, it asks the bonding registry which operators are eligible at `t − 1`, because
admission cooldowns, pauses and credential windows live only in the contract. That is the
[`EligibilityRead`] effect, and the selection waits in `Reading`. The read has 20 seconds and must
end 20 seconds before the ticket deadline ([`ELIGIBILITY_READ`], [`TICKET_RESERVE`]). Without an
answer, or without time for the read, the node ranks every eligible operator with no shortlist and
lets the contract reject the others, so a slow RPC node does not stop it from submitting.

The answer alone does not make a shortlist. If the node's registry has no bond owner at `t − 1` for
an operator the answer confirms, the node ranks every confirmed operator ([`candidates`]). And when
this node's own activity or listing changes, or its drain is lifted, it ranks again without asking
for a shortlist ([`Node::rank_open`]), since the others ranked without it. With no shortlist, a node
that the shortlist would leave out submits too, and the contract decides.

### After the ticket deadline

Every ticket holder owes the `finalizeCommittee` call. They take turns by rank, 30 seconds apart up
to the twentieth turn, so the first call has time to land (chapter 11). The `CommitteeFinalized`
fact then ends selection. A member records the committee and starts its DKG ([`E3::finalize`]); the
committee is sorted by address, and a member's index in it is its **party ID** from here on. Any
other node forgets the E3 at once.

### Draining

Before an upgrade, an operator can tell the node to take no new E3. The setting is an input,
`Drain`, so a replay ranks exactly as the first run did (D61). A draining node submits no ticket and
asks for no eligibility, and the E3s it holds go on to their end. When the setting is lifted, the
node ranks again in the requests still open.

## Read the code

1. [`ticket_score`] and [`candidates`]: the ranking, with the owner cap's two sort orders.
2. [`Registry::eligible_at`] and [`History`]: the contract's question, answered for any past time.
3. [`Node::select`], then [`Node::rank`]: every reason a node does not submit is an early return.

## See it run

In the playground:

- [A quiet E3](https://theinterfold.github.io/ciphernode/playground/#scenario/quiet): the seed, each
  node's ticket, and the committee they make. Appendix E lists the same ticket order.
- [An operator drains](https://theinterfold.github.io/ciphernode/playground/#scenario/operator-drains):
  operator 4 submits no ticket, and another operator takes its seat.

In the tests:

- [`a_node_takes_at_most_as_many_e3s_at_once_as_it_has_tickets`]
- [`without_an_answer_in_time_the_node_ranks_every_eligible_operator`]
- [`the_finalizer_calls_after_the_deadline_staggered_by_rank`]

---

Previous: [5. Blobs](05-blobs.md) · [Contents](README.md) · Next:
[7. Messages between members](07-messages.md)

[`ticket_score`]: ../../crates/protocol/src/selection.rs#L18
[`candidate_owners`]: ../../crates/protocol/src/selection.rs#L42
[`candidates`]: ../../crates/protocol/src/selection.rs#L57
[`Registry`]: ../../crates/protocol/src/registry.rs#L18
[`History`]: ../../crates/protocol/src/registry.rs#L34
[`Registry::eligible_at`]: ../../crates/protocol/src/registry.rs#L130
[`Selection`]: ../../crates/protocol/src/e3.rs#L75
[`E3::submit_ticket`]: ../../crates/protocol/src/e3.rs#L517
[`E3::finalize`]: ../../crates/protocol/src/e3.rs#L359
[`CommitteeRequest`]: ../../crates/protocol/src/node.rs#L113
[`EligibilityRead`]: ../../crates/protocol/src/node.rs#L479
[`Node::select`]: ../../crates/protocol/src/node.rs#L1052
[`Node::rank_open`]: ../../crates/protocol/src/node.rs#L1090
[`Node::rank`]: ../../crates/protocol/src/node.rs#L1105
[`ELIGIBILITY_READ`]: ../../crates/protocol/src/node.rs#L1284
[`TICKET_RESERVE`]: ../../crates/protocol/src/node.rs#L1285
[`submitters`]: ../../crates/protocol/src/node.rs#L1300
[`a_change_in_the_request_s_own_block_does_not_count`]: ../../crates/protocol/src/node.rs#L1657
[`a_node_takes_at_most_as_many_e3s_at_once_as_it_has_tickets`]:
  ../../crates/protocol/src/node.rs#L1718
[`without_an_answer_in_time_the_node_ranks_every_eligible_operator`]:
  ../../crates/protocol/src/node.rs#L1801
[`the_finalizer_calls_after_the_deadline_staggered_by_rank`]:
  ../../crates/protocol/src/node.rs#L1731
