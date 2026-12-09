# Ciphernode playground

A committee makes a public key together, then decrypts a result without any one member holding the
whole secret key. One such requested computation is an **E3**. Deliver a message, a job result or a
chain fact and see what the receiving node does next. You can stop an operator, split the network
or stall a writer and follow the same E3 through recovery.

```sh
cargo run -p e3-playground            # then open http://127.0.0.1:4747/
cargo run -p e3-playground -- --open  # or let it open the browser
```

`--port PORT` picks another port. Without it, the playground takes 4747, or any free port if 4747 is
taken. The first build compiles the workspace's shared crates (see the main README).

A Small committee takes thousands of deliveries. Use **Run to** for a milestone;
`cargo run --release -p e3-playground` runs long scenarios faster than a debug build.

## On the web

The playground is also published, with the book, at
<https://theinterfold.github.io/ciphernode/playground/>. There it has no server: the page starts a
worker that runs a world of its own, the same Rust built to WebAssembly, so each visitor, and each
tab, starts with a fresh world, and saved runs stay in that visitor's browser.

`python3 docs/site.py` builds the published site into `target/site`: the explorer with the book, the
playground's page, and its world, built with `wasm-pack` for the `wasm32-unknown-unknown` target
that `rust-toolchain.toml` installs. Install `wasm-pack` first, the version CI uses, with
`cargo install wasm-pack --version 0.13.1 --locked`. Serve it with any static server, such as
`python3 -m http.server -d target/site`. CI builds it for every pull request, and publishes it from
`main`.

## What you see

**Take the tour** in the page's header walks through it in two parts. The first points at each part
of the page. The second starts a new world and follows one E3 from its request to its plaintext,
stopping at each phase on the row where it happens. A first visit offers the tour once.

- **Lanes.** The chain is on the left, then one column per operator. Once the focused E3 has a
  committee, the operators follow its party order, party 0 first. Time runs down. Each row shows
  one event name. For example, select `EncryptionKeyProof` in an operator's lane to read how it
  received its signature and announced its encryption key.
- **Headings.** Fold Selection, any of the eight steps of distributed key generation (DKG), or
  Decryption. Each heading starts at its first delivery. Steps overlap: if DKG 5 continues after
  DKG 7 starts, its later rows still sit at their own times. Operators that read the same chain
  fact share one heading, even when one reads it late. Open it for individual reads and wires.
  The inspector's links, lane arrows and **J/K** open the exact delivery, including a folded one.
  A read during catch-up links to both the restart and the original chain fact.
- **Wires.** A wire joins a row to the row that sent what it delivered. Messages run between lanes.
  Jobs and signatures loop back into their own lane. Chain logs fan out from the chain lane. A
  dashed wire is still in flight: it ends in the band below the lanes.
- **The band.** What is in flight for each lane, in delivery order. Click an item to deliver it
  next, delay it, duplicate it, drop it, or fail a blob fetch.
- **Lane heads.** One card per operator. Its badge is its place in the focused E3's committee:
  P0 is first to aggregate; a dash means the lottery left it out. A dot says whether it is up, and a track shows where it is:
  from its ticket through key generation to decryption. Below are its journal, outbox and next
  deadline, and flags for its faults and what it published. **+ E3** in the chain's lane requests
  another E3; the page follows it once its request lands.
- **The console.** At the bottom, every control. A screen shows the virtual time, how much is in
  flight, and what Step delivers next. Beside it, three groups of keys: **Deliver** (Step, Play and
  its speed, Run to), **View** (the focused E3, the phase it is in, which opens its timeline, and
  Follow) and **World** (Scenarios, Settings, and Start over, which runs the same world again from
  time 0 after a second click). With Follow on, the board scrolls to each delivery, however far
  you have scrolled, and the card of the node that took it flashes. A key that can do nothing now
  is greyed out, and says why on hover.
- **The inspector.** **Step** shows what came in and why the node acted. Its state card is for
  that instant, rebuilt from that operator's journal: what it was doing, what it held, the work
  still in its outbox, its next wake-up, and which facts changed. If that delivery also passed
  another E3's deadline, **State for** lets you inspect either E3 at the same journal entry.
  **Show raw state** opens the selected E3's full tree. Open **What survives a restart** for
  the journal entry, snapshot and outbox write.
  **E3** shows the committee, its terms, and the time spent in selection, key generation, encrypted
  computation and decryption. **In flight** lists what is still on the way.

Click an operator's name for its faults and its own settings: crash and restart it, take it down,
have it deal shares whose proof fails, drain it, stall its chain writer, make it read the chain
late, cut it off from the network, or change its tickets for the next request.

**Settings** holds the rest:

| Tab      | What it sets                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------- |
| Network  | How long gossip takes, how much is lost or arrives twice; each operator's own delay, loss and cut |
| Timing   | How long a proof, a check, a fetch and a call's inclusion take, each as a span of seconds         |
| E3 terms | The committee size (Minimum, Micro or Small) and the timeouts of the E3s you request next         |
| World    | The operators (up to 24), the seed, the snapshot interval and the tickets of a new world          |
| View     | Lane order, and whether to show refused messages, idle timers and animations                      |

The network and the timing apply at once to what is sent from then on. The rest is kept in the
browser.

**Scenarios ▴** sets the scene, pauses and opens **Watch**. Each checklist item links to the book.
It gets a check and a link to a particular row only when that run records the observation. A writer
holding a call to publish the key, for example, leaves the publication unchecked until the chain
actually accepts a key. A link to `/#scenario/<id>` starts the same scenario in the playground
tab. The book's See it run sections use these links;
`docs/explorer/generate.py` fails if the book names an id that `web/app.js` does not define.

| Scenario                          | Link               | What it shows                                                       | Book          |
| --------------------------------- | ------------------ | ------------------------------------------------------------------- | ------------- |
| A quiet E3                        | `quiet`            | Selection, the eight DKG steps and decryption, as Appendix E        | 1, 2, 3, E    |
| Crash the aggregator              | `aggregator-crash` | Replay, results that die with the process, the catch-up             | 2             |
| A dealer cheats                   | `dealer-cheats`    | A failing C2a proof, the accusation, the votes, the slash           | 3, 4          |
| The key publisher's writer stalls | `writer-stalls`    | The outbox holds its call; the next member takes over               | 3, 5          |
| A member is down through the DKG  | `member-down`      | Lost gossip, a roster without it, its catch-up                      | 3             |
| The network splits                | `network-split`    | A member that runs but cannot reach the others; a roster without it | 6             |
| An operator drains                | `operator-drains`  | No ticket from a draining operator; another takes its seat          | 7             |
| Slow proofs                       | `slow-proofs`      | Proofs that take minutes, and a DKG that stretches over its window  | 4             |
| The requester never computes      | `no-ciphertext`    | Failure in turns, settlement, and every node letting the E3 go      | 1, 3          |
| A lossy Micro committee           | `lossy-micro`      | Re-sends that make up for lost and duplicated messages              | 6, 7          |
| A Small committee                 | `small-committee`  | 19 of 22 operators, a roster of 14 dealers, 10 shares to decrypt    | 3             |

## What is real

| Part                    | In the playground                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Protocol rules          | Real: `e3_protocol::node::Node`                                                                                                             |
| Durability              | Real `Engine` on `MemoryStore`: journal, snapshots and outbox; a restart replays them                                                       |
| The runtime's behaviour | Copied: classify before the journal, stop what is no longer owed, run recovered work after a catch-up                                       |
| Jobs                    | `e3_sim::MockJobs`: results of the right shape, no cryptography                                                                             |
| Signatures              | Real operator signatures, with the test keys of `e3_protocol::testing`                                                                      |
| Contracts               | A model: ranked tickets, the first key and plaintext, failure, settlement, slashing at H votes                                              |
| Network                 | A model: each gossip message to every peer (shares only to their recipient), with delay, loss, duplicates, each operator's link, and splits |

The default world is the one of [Appendix E](../docs/book/appendix-e-one-e3.md): four operators, a
Minimum committee and seed 7. A test checks that the aggregator's steps match that appendix up to
the key's publication, second for second, but for the two Shares addressed to other parties: the
network here sends shares only to their recipient.

The contract model counts deadlines from each request's terms. By default, tickets close 99 s after
the request. The DKG deadline is the ticket deadline plus a 10,000 s window. Once N tickets are in,
the committee can form until then, and a request fails for its formation only after it, as the
contract has it. Votes to slash count until their window ends, and not once governance has released
the E3. The requester computes for 300 s once the key is published, and has an hour to publish the
ciphertext. The committee then has an hour to publish the plaintext. Every proof, check, fetch,
gossip message and call takes a second. **Settings** changes all of these.

## Saving and sharing a run

**Save or share**, at the top of the page, keeps a run or hands it on. A run travels as its recipe:
the setup it started from, then each move since, such as how many things were delivered, a crash, a
network change, or a delay on one item in flight. The world is deterministic, so the recipe rebuilds
the same world at the same moment, with the E3 and the row you had selected. When you share a
scenario, the checklist is rebuilt from the replayed events. The server keeps the recipe as you
go, at `/api/recipe`.

A run carries everything that belongs to the world: its operators and seed, the terms of each E3
requested, the network and timing settings and every change to them, and every fault and action. It
does not carry what this browser keeps for you: the terms of new E3s, the world to start, the view
(what the lanes show, the speed, Follow), and the theme.

**Save** keeps the run under a name in this browser's storage until you delete it, one at a time or
all at once. Storage belongs to the page's address, so a playground on another port, or in another
browser, keeps a list of its own.

**Copy link** makes a link that rebuilds the run in a colleague's playground. The link,
`http://127.0.0.1:4747/#run=1.…`, carries the recipe compressed in its address, so it needs nothing
from your playground: it still opens once you have replaced or deleted the run there. It opens in a
playground running on the usual port; on another port, paste it in that playground's Save or share.
A long run can go as a file instead, which the dialog also opens. Opening a run, saved or shared,
replaces the world you have. A run recorded by another version of the playground opens with a
warning, since it may not replay to the same world.

## How it differs from `e3-sim`

`e3-sim` tests properties of whole committees, with random faults. The playground's world takes one
delivery at a time. It records what caused each one, and lets you pick the faults. It reuses the
simulator's mock jobs. The world is in `src/world.rs`, what the page sees of it in
`src/world/report.rs`, its settings in `src/settings.rs`, and the contract model in
`src/contracts.rs`. The page is in `web/`: `app.js` draws the lanes, `inspector.js` the panel on the
right, `settings.js` the settings, and `tour.js` the tour. A debug build serves the page from `web/`
on each request, so a reload shows an edit; a release build serves the copy it was built with.

```sh
cargo test -p e3-playground
```

## Safety

The server listens only on `127.0.0.1`. It answers only requests addressed to its own host and port.
It takes commands only as JSON, and refuses a command whose `Origin` header names another origin
than its own. It takes a command without that header, as a program such as `curl` sends it.
