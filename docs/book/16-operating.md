# 16. Starting, stopping, operating

> **Part IV · The shell.** A node starts only from a configuration that the chain, the prover and
> the host have confirmed. Its folder says whose it is. And the node explains what it does.

## Where it starts

Two programs start the same node, through [`launch`]. **`interfold start`** is the operator's CLI,
which lives upstream
([`crates/cli/src/start.rs`](https://github.com/theinterfold/interfold/blob/31cd408ea5131de7e700ae3438aecea9000b45bf/crates/cli/src/start.rs)).
It maps one enabled chain, its availability service, and the operator and network keys that
`interfold wallet set` stored into a [`Config`] ([`node_v2::config`], D29); `start --bootstrap` runs
the network alone. **`e3-node <config.json>`** is this repository's test binary ([`bin/node.rs`]).
It is built only with `--features testing`, and may use placeholder proofs. `launch` is three calls:
verify the configuration, build the node from the result, run it.

## What the node has to decide

- **Whether to start at all.** A wrong URL, contract address or release gives a node that runs and
  does nothing, or does the wrong thing.
- **Whose data its folder holds.** An update must not misread an old journal, a rollback must not
  reset newer data, and no node may delete another's blobs as leftovers.
- **How to stop for an upgrade**, without dropping work it owes or leaving a journal that only the
  old binary can replay.
- **What to tell its operator**, who cannot read the journal.

## The design

### Verify, then start

[`preflight::verify`] returns a [`Verified`], and a node can be built from nothing else (D38), so no
code path starts a node on an unchecked configuration. It checks, in order:

1. the configuration's own numbers, such as a positive poll interval ([`positive`]);
2. that the RPC node answers and serves a chain this release runs on ([`SUPPORTED_CHAINS`]);
3. that the Interfold contract uses the configured bonding and ciphernode registries, and the
   registry has a randomness provider;
4. that the chain accepts this node's protocol version and node generation ([`standing`]);
5. that the folder holds no node state, or state of this layout and identity ([`NodeDir::open`]);
6. the prover and the host: proof concurrency sized from detectable memory, the prover installed and
   ready ([`proofs`]).

A chain node that does not answer yet is asked again until the startup deadline ([`retry_until`]). A
chain that says the configuration is wrong ends the start at once ([`Refused`]).

[`start`] then builds the parts in a fixed order. One step is worth knowing: the registries count an
operator as active only once it has acknowledged a release the chain accepts. So if the chain does
not hold the operator's acknowledgement of this release, or holds it and still counts the operator
inactive, the node sends `acknowledgeNodeRelease` and waits for it before anything else runs.

### The data directory

```text
<data dir>/
├── manifest.json     the layout's versions, and whose data this is
├── journal.redb      the journal, the snapshot and the outbox           chapter 4
├── blobs/            per E3: public, sealed and kept                    chapter 5
├── unmined.json      transactions sent and not mined yet                chapter 13
├── notes/            the node's notes for its operator
├── ingestion/        the chain reader's heartbeat
├── proving/          the prover's working files, emptied on a circuit-backed start
└── listening         the addresses peers can dial this node at
```

The **manifest** names two layout versions, one for the journal and snapshots and one for the blob
folders and the wallet file, and the identity the data belongs to: chain, Interfold contract and
operator ([`Manifest`], D26). [`NodeDir::state`] gives one of six answers ([`State`]):

| State        | Meaning                                                   | A start…          |
| ------------ | --------------------------------------------------------- | ----------------- |
| `Absent`     | Nothing of a node is here                                 | writes a manifest |
| `Current`    | This binary's layout, this node's data                    | goes on           |
| `Older`      | Written by an earlier release, in a layout it cannot read | is refused        |
| `Newer`      | Written by a later release: this is a rollback            | is refused        |
| `Foreign`    | Another chain, deployment or operator                     | is refused        |
| `Unreadable` | Node files with no readable manifest                      | is refused        |

The versions count released layouts, and both are 1. There are no migrations before the first
release: a layout change means an empty directory. The program that launches the node holds a lock
on the folder for as long as the node runs, so two nodes never share one.

The maintenance commands (`interfold node reset-data`, `nodes purge`) live upstream with the CLI.
They
[inspect the folder](https://github.com/theinterfold/interfold/blob/31cd408ea5131de7e700ae3438aecea9000b45bf/crates/cli/src/node_state.rs#L33)
through the same [`NodeDir`], so they agree with the node about what it holds. Purge deletes data,
never keys (D56): a key may be the only one that can claim a bond. For a read-only look at a stopped
node, [`Journal::read_existing`] reads the store without writing, and [`restore`] rebuilds the
machine from it.

### Upgrades

A clean stop (chapter 12) leaves one snapshot and the outbox, and no journal past them (D61). A
release that changes their encoding then needs one conversion of the two, not a replay of old
inputs. To let its E3s end first, the operator restarts the node with `interfold start --drain`,
which sets [`Config::drain`]: the node takes no new E3 (chapter 6), and the log says when none it
takes part in still runs ([`Node::drained`]). Draining many nodes at once can leave requests without
a committee.

A start also refuses to go on if a held E3 is live, or still has protocol work, under a BFV profile
this release no longer runs ([`retired_profile`], D63). It checks before the first new input is
applied, and the message says what to do: run the release that runs the profile until the E3 ends,
then upgrade. Settlement alone needs no profile.

### What the node tells its operator

When a transition is worth explaining, the machine emits a typed **note** ([`Noted`], D49): why a
DKG failed and which members it waited for, each Ready report with the committee's progress, the
accepted roster, a member's failing proof. A note goes to the log and to a bounded feed on disk
([`NoteFeed`]), which `interfold node events` reads. Only admitted steps make notes, so a flood of
refused messages writes nothing.

With a status port set, the node serves a read-only **status page** on `127.0.0.1`
([`status::serve`]): `/` for people, `/status.json` for tools. It shows the chain head and how far
the node has read, the peer count, the operator's standing, and each E3 the node holds with what
would be lost if its state were deleted ([`E3::owes`]). And every successful poll updates a
**heartbeat** file ([`Heartbeat`]) with the last read time and the last time the chain head or the
reader's position changed, so a health check can tell an unresponsive RPC from a reader that is
catching up to a head that does not move.

### Calls the node makes for itself

Beside the release acknowledgement, the node makes one call outside the protocol. Under a required
identity policy, a bond owner's capacity reads zero from the start of each 30-day window until its
operators refresh. The chain offers no view of that policy, so the node refreshes its operator in
every window, whatever the policy ([`refresh_each_window`], D25).

## Read the code

1. [`launch`] and [`start`]: the composition of a node, top to bottom.
2. [`preflight::verify`]: the six checks.
3. [`State`] and [`NodeDir::open`], with the error messages below them: each tells the operator what
   to do.
4. [`Noted`]: what the node thinks is worth telling.

## See it run

In the playground:

- [An operator drains](https://theinterfold.github.io/ciphernode/playground/#scenario/operator-drains):
  operator 4 drains before the seed arrives, so it submits no ticket and another operator gets its
  seat.

In the tests:

- [`a_chain_that_fits_is_verified`]
- [`another_chain_behind_the_rpc_url_is_refused`]
- [`state_of_another_chain_deployment_or_operator_is_refused`]
- [`a_held_e3_under_a_profile_this_release_does_not_run_stops_the_start`]
- [`a_machine_too_small_for_one_prover_is_refused`]

---

Previous: [15. The jobs](15-jobs.md) · [Contents](README.md) · Next: [17. Testing](17-testing.md)

[`Config`]: ../../crates/ciphernode/node/src/launch.rs#L35
[`node_v2::config`]:
  https://github.com/theinterfold/interfold/blob/31cd408ea5131de7e700ae3438aecea9000b45bf/crates/cli/src/node_v2.rs#L21
[`Config::drain`]: ../../crates/ciphernode/node/src/launch.rs#L69
[`launch`]: ../../crates/ciphernode/node/src/launch.rs#L138
[`start`]: ../../crates/ciphernode/node/src/launch.rs#L149
[`bin/node.rs`]: ../../crates/ciphernode/node/src/bin/node.rs
[`SUPPORTED_CHAINS`]: ../../crates/ciphernode/node/src/preflight.rs#L29
[`Verified`]: ../../crates/ciphernode/node/src/preflight.rs#L35
[`Refused`]: ../../crates/ciphernode/node/src/preflight.rs#L49
[`preflight::verify`]: ../../crates/ciphernode/node/src/preflight.rs#L75
[`positive`]: ../../crates/ciphernode/node/src/preflight.rs#L135
[`proofs`]: ../../crates/ciphernode/node/src/preflight.rs#L213
[`retry_until`]: ../../crates/ciphernode/node/src/preflight.rs#L261
[`Manifest`]: ../../crates/ciphernode/node/src/dir.rs#L38
[`State`]: ../../crates/ciphernode/node/src/dir.rs#L57
[`NodeDir`]: ../../crates/ciphernode/node/src/dir.rs#L73
[`NodeDir::state`]: ../../crates/ciphernode/node/src/dir.rs#L100
[`NodeDir::open`]: ../../crates/ciphernode/node/src/dir.rs#L134
[`standing`]: ../../crates/ciphernode/chain/src/release.rs#L48
[`retired_profile`]: ../../crates/ciphernode/node/src/runtime.rs#L392
[`refresh_each_window`]: ../../crates/ciphernode/node/src/runtime.rs#L433
[`NoteFeed`]: ../../crates/ciphernode/node/src/notes.rs#L33
[`status::serve`]: ../../crates/ciphernode/node/src/status.rs#L139
[`Heartbeat`]: ../../crates/ciphernode/node/src/heartbeat.rs#L21
[`Noted`]: ../../crates/protocol/src/node.rs#L580
[`Node::drained`]: ../../crates/protocol/src/node.rs#L841
[`E3::owes`]: ../../crates/protocol/src/e3.rs#L328
[`restore`]: ../../crates/ciphernode/engine/src/lib.rs#L76
[`Journal::read_existing`]: ../../crates/state/journal/src/lib.rs#L42
[`a_chain_that_fits_is_verified`]: ../../crates/ciphernode/node/src/preflight/tests.rs#L221
[`another_chain_behind_the_rpc_url_is_refused`]:
  ../../crates/ciphernode/node/src/preflight/tests.rs#L276
[`state_of_another_chain_deployment_or_operator_is_refused`]:
  ../../crates/ciphernode/node/src/dir.rs#L261
[`a_held_e3_under_a_profile_this_release_does_not_run_stops_the_start`]:
  ../../crates/ciphernode/node/src/runtime/tests.rs#L258
[`a_machine_too_small_for_one_prover_is_refused`]: ../../crates/ciphernode/node/src/memory.rs#L167
