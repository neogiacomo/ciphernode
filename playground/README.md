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

A Small committee takes thousands of deliveries. A debug build runs one from its request to its
plaintext in about 10 s, a release build (`cargo run --release -p e3-playground`) in about 2.

## On the web

The playground is also published, with the book, at
<https://theinterfold.github.io/ciphernode/playground/>. There it has no server: the page starts a
worker that runs a world of its own, the same Rust built to WebAssembly, so each visitor, and each
tab, starts with a fresh world, and saved runs stay in that visitor's browser. A Small committee
runs from its request to its key in about 4 s there.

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
  committee, the operators follow its party order, party 0 first. Time runs down. Each row is one
  thing delivered. In an operator's lane it is an input that the engine applied in one step. In the
  chain lane it is a call that landed on the contracts. A mark's shape and color say what the input
  was. After the arrow, a row lists what the step asked for, one label for each kind: two
  `Run CheckShares` read `Run CheckShares ×2`. **How to read this** in the page has the full key.
- **Wires.** A wire joins a row to the row that sent what it delivered. Messages run between lanes.
  Jobs and signatures loop back into their own lane. Chain logs fan out from the chain lane. A
  dashed wire is still in flight: it ends in the band below the lanes.
- **The band.** What is in flight for each lane, in delivery order. Click an item to deliver it
  next, delay it, duplicate it, drop it, or fail a blob fetch.
- **Lane heads.** One card per operator. Its badge is its party in the focused E3 (P0 aggregates;
  a dash when the lottery left it out), a dot says whether it is up, and a track shows where it is:
  ticket, key, shares, roster, keyshare, decryption, done. Below are its journal, outbox and next
  deadline, and flags for its faults and what it published. **+ E3** in the chain's lane requests
  another E3; the page follows it once its request lands.
- **The console.** At the bottom, every control. A screen shows the virtual time, how much is in
  flight, and what Step delivers next. Beside it, three groups of keys: **Deliver** (Step, Play and
  its speed, Run to), **View** (the focused E3, the phase it is in, which opens its timeline, and
  Follow) and **World** (Scenarios, Settings, and Start over, which runs the same world again from
  time 0 after a second click). With Follow on, the board scrolls to each delivery, however far
  you have scrolled, and the card of the node that took it flashes. A key that can do nothing now
  is greyed out, and says why on hover.
- **The inspector.** **Step** tells the selected row in one sentence, then folds the details: what
  came in, what the node did and where each effect went, what the engine committed with the outbox
  after it, and the node's state, rebuilt from its journal. **E3** has the focused E3's phases on
  chain, with how long each took: Requested, until its committee is chosen; DKG, until its key is
  published; FHE Computation, until the ciphertext is published; and Decryption, until the result is
  published. Complete is the four together. Then come its committee in party order and its terms.
  **In flight** lists everything still on the way, with one bar of actions for the item you pick.
  Each part links to its section of the book.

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

**Scenarios ▴** sets up a scenario and pauses. So does a link to `/#scenario/<id>`, and every such
link opens in the same playground tab. The book's See it run sections use them;
`docs/explorer/generate.py` fails if the book names an id that `web/app.js` does not define.

| Scenario                          | Link               | What it shows                                                       | Book          |
| --------------------------------- | ------------------ | ------------------------------------------------------------------- | ------------- |
| A quiet E3                        | `quiet`            | Selection, the eight DKG steps and decryption, as Appendix E        | 3, 6, 8, 9, E |
| Crash the aggregator              | `aggregator-crash` | Replay, results that die with the process, the catch-up             | 4, 12         |
| A dealer cheats                   | `dealer-cheats`    | A failing C2a proof, the accusation, the votes, the slash           | 10, 15        |
| The key publisher's writer stalls | `writer-stalls`    | The outbox holds its call; the next member takes over               | 8, 13         |
| A member is down through the DKG  | `member-down`      | Lost gossip, a roster without it, its catch-up                      | 7, 8          |
| The network splits                | `network-split`    | A member that runs but cannot reach the others; a roster without it | 7, 14         |
| An operator drains                | `operator-drains`  | No ticket from a draining operator; another takes its seat          | 6, 16         |
| Slow proofs                       | `slow-proofs`      | Proofs that take minutes, and a DKG that stretches over its window  | 8, 15         |
| The requester never computes      | `no-ciphertext`    | Failure in turns, settlement, and every node letting the E3 go      | 11            |
| A lossy Micro committee           | `lossy-micro`      | Re-sends that make up for lost and duplicated messages              | 7, 17         |
| A Small committee                 | `small-committee`  | 19 of 22 operators, a roster of 14 dealers, 10 shares to decrypt    | 8             |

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
the same world at the same moment, with the E3 and the row you had selected. The server keeps it as
you go, at `/api/recipe`.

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
