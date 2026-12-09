# The Ciphernode v2 Book

A short book about the design of the v2 ciphernode: the problems that it has to solve, the
mechanisms that solve them, what each mechanism costs, and where the code is.

It is written for software and system engineers who have to judge the design, and say either "we go
with this" or "this is the part we want to change". It does not assume that you know the codebase,
and it explains the cryptography and the contracts only as far as the design needs them.

The [decision log](../architecture/node-v2-decisions.md) records what was decided, one decision at a
time. This book explains the design that those decisions add up to, in an order in which it can be
learned.

## How to read it

Read chapters 1 and 2 first, in order. Chapter 1 gives the problem and the vocabulary, and chapter 2
gives the structure that everything else stands on. Chapters 3 to 6 then look at the node from four
sides. They can be read in any order, although chapter 3 is the one that the others refer to most.
Chapter 7 is about running a node and trusting it, and chapter 8 puts the costs of the whole design
side by side.

| If you want                    | Read                                                          |
| ------------------------------ | ------------------------------------------------------------- |
| The design, in one sitting     | Chapters 1 and 2                                              |
| What a node does during one E3 | Chapter 3, with [Appendix E](appendix-e-one-e3.md)            |
| To judge the design            | Chapter 8, then the chapters that it points to                |
| To run a node                  | Chapter 7                                                     |
| To change the code             | The part of chapter 7 on tests, then the chapter of your area |
| One fact                       | The appendices                                                |

Each chapter starts from a difficulty, explains the mechanism that answers it, with an example, and
says what the mechanism costs. Each one ends with a short list of code to read, and with scenarios
of the playground that show the mechanism at work.

## Contents

**Part I · The design**

1. [The problem](01-the-problem.md). What the Interfold does, the life of one E3, what can go wrong
   around a node, and what the node must guarantee anyway.
2. [The architecture](02-the-architecture.md). A machine that decides, an engine that records and a
   shell that acts: each decision with its reasons and what it costs.

**Part II · The mechanisms**

3. [The protocol](03-the-protocol.md). Selection, the DKG, decryption, accusations and endings: how
   the members agree with nobody in charge.
4. [The cryptography](04-the-cryptography.md). A key that nobody holds, what every proof is tied to,
   and work that comes out the same when it is done twice.
5. [The blockchain](05-the-blockchain.md). Confirmed logs in as facts, calls out until the chain
   says that they are finished, and the one endpoint that the node believes.
6. [The network](06-the-network.md). Small signed messages, the rule that judges each one before
   anything is written, blobs fetched on demand, and senders that repeat themselves.

**Part III · Running it**

7. [Operating and testing](07-operating-and-testing.md). Starting, the data directory, upgrades,
   what the node tells its operator, and how the design is tested.
8. [Deciding](08-deciding.md). The bets of the design with their costs, the limits that it accepts,
   what is not built, and the open points.

**Appendices**

- [A. Decisions](appendix-a-decisions.md). Every decision of the log, with its chapters.
- [B. Glossary](appendix-b-glossary.md).
- [C. Numbers](appendix-c-numbers.md). The main time limits and bounds, with their sources.
- [D. Dependencies](appendix-d-dependencies.md). The crates, inside and outside.
- [E. One E3, step by step](appendix-e-one-e3.md). A recorded simulator run, seen by the aggregator,
  a member outside the roster and an operator that did not get a seat.

## Conventions

- **Links into the code** look like [`Node::step`] and go to the line where that name is defined. CI
  checks that each line still names it (chapter 7). In the chapters they are gathered at the end,
  under "Read the code".
- **Links into the playground** look like
  [A dealer cheats](https://theinterfold.github.io/ciphernode/playground/#scenario/dealer-cheats).
  Each opens the playground published with this book, which runs in the browser, sets up one
  scenario and pauses. In the explorer that a local playground serves (`cargo run -p e3-playground`,
  then its `/explorer/`), they open that playground instead.
- **`D44`** means decision 44 of the decision log. Appendix A lists them all. A cost that has no
  decision number beside it is this book's own reading of the code.
- **N, H and T** are a committee's size, its roster's size and its threshold.
- **"The chain"** means the confirmed logs that this node has read, in order, together with the
  contract reads that complete them.
- **"This node"** is the one whose code you are reading. **"A member"** is any node on the E3's
  committee, this one included.

## What this book is not

It does not restate the circuits' statements, the contracts or the CLI. Those live in
[`theinterfold/interfold`](https://github.com/theinterfold/interfold/tree/31cd408ea5131de7e700ae3438aecea9000b45bf),
and the book links to them where they matter. And it is not the authority: where the book and the
code disagree, the code is right, and a test probably says so.

[`Node::step`]: ../../crates/protocol/src/node.rs#L1322
