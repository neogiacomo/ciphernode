# Ciphernode playground

A committee of simulated operators in one process, drawn in the browser. Each operator runs the v2
node's real `Node` machine inside the real `Engine`. Everything between them is in flight until you
deliver it: gossip, job results, signatures, transactions, chain logs and timers. You can deliver
one thing at a time and see the step it causes, or break things and watch the node recover.

```sh
cargo run -p e3-playground            # then open http://127.0.0.1:4747/
cargo run -p e3-playground -- --open  # or let it open the browser
```

`--port PORT` picks another port. Without it, the playground takes 4747, or any free port if 4747 is
taken. The first build compiles the workspace's shared crates (see the main README).

## What you see

- **Lanes.** The chain is on the left, then one column per operator. Time runs down. Each row is one
  thing delivered. In an operator's lane it is an input that the engine applied in one step. In the
  chain lane it is a call that landed on the contracts. A mark's shape and color say what the input
  was. **How to read this** in the page has the full key.
- **Wires.** A wire joins a row to the row that sent what it delivered. Messages run between lanes.
  Jobs and signatures loop back into their own lane. Chain logs fan out from the chain lane. A
  dashed wire is still in flight: it ends in the band below the lanes.
- **The band.** What is in flight for each lane, in delivery order. Click an item to deliver it
  next, delay it, duplicate it or drop it.
- **Lane heads.** Each operator's role in the focused E3, where its DKG or decryption is, its
  journal and outbox, and its next deadline. Click an operator's name to crash it, take it down,
  stall its chain writer, have it deal shares whose proof fails, or make it read the chain late.
- **The inspector.** Click a row to see one step: the input and where it came from, what admission
  decided, the deadlines it passed and the effects it asked for, where each effect went, what the
  engine committed, the outbox after the step, and the node's state, rebuilt from its journal. Each
  part links to its section of the book.

**Try ▾** sets up a scenario and pauses:

| Scenario                       | What it shows                                                   | Book    |
| ------------------------------ | --------------------------------------------------------------- | ------- |
| A quiet E3                     | Selection, the eight DKG steps and decryption, as Appendix E    | 6–9, E  |
| Crash the aggregator           | Replay, results that die with the process, the catch-up         | 4       |
| A dealer cheats                | A failing C2a proof, the accusation, the votes, the slash       | 10      |
| The key publisher stalls       | The outbox holds its call; the next member takes over           | 8, 9    |
| A member is down through a DKG | Lost gossip, a roster without it, its catch-up                  | 7, 8    |
| The requester never computes   | Failure in turns, settlement, and every node letting the E3 go  | 11      |
| A lossy Micro committee        | Re-sends that make up for lost and duplicated messages          | 7       |
| A node reads the chain late    | A reader that lags the chain by 30 s                            | 13      |

## What is real

| Part                    | In the playground                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| Protocol rules          | Real: `e3_protocol::node::Node`                                                                        |
| Durability              | Real `Engine` on `MemoryStore`: journal, snapshots and outbox; a restart replays them                  |
| The runtime's behaviour | Copied: classify before the journal, stop what is no longer owed, run recovered work after a catch-up |
| Jobs                    | `e3_sim::MockJobs`: results of the right shape, no cryptography                                        |
| Signatures              | Real operator signatures, with the test keys of `e3_protocol::testing`                                 |
| Contracts               | A model: ranked tickets, the first key and plaintext, failure, settlement, slashing at H votes         |
| Network                 | A model: each gossip message to every peer (shares only to their recipient), with delay and loss       |

The default world is the one of [Appendix E](../docs/book/appendix-e-one-e3.md): four operators, a
Minimum committee and seed 7. A test checks that the aggregator's steps match that appendix up to
the key's publication, second for second.

The contract model counts deadlines from each request. Tickets close 99 s after the request. The DKG
deadline is the ticket deadline plus a 10,000 s window. The requester has an hour from the key's
publication to publish the ciphertext, and the committee an hour from then to publish the plaintext.

## How it differs from `e3-sim`

`e3-sim` tests properties of whole committees, with random faults. The playground's world takes one
delivery at a time. It records what caused each one, and lets you pick the faults. It reuses the
simulator's mock jobs. The world is in `src/world.rs`, what the page sees of it in
`src/world/report.rs`, the contract model in `src/contracts.rs`, and the page in `web/`. A debug
build serves the page from `web/` on each request, so a reload shows an edit; a release build serves
the copy it was built with.

```sh
cargo test -p e3-playground
```

## Safety

The server listens only on `127.0.0.1`. It answers only requests addressed to its own host and port.
It takes commands only as JSON, and only from its own page's origin.
