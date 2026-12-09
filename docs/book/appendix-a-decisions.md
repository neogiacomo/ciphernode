# Appendix A. Decisions

The [decision log](../architecture/node-v2-decisions.md) is the authority on why the node is the way
it is. This index gives each decision in one line, with the chapters that explain it. To read a
decision in full, search the log for its number, for example `**D44.`

| #   | Decision                                                                                  | Chapters                                                                              |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| D1  | A rewrite beside the earlier node                                                         | [1](01-the-problem.md)                                                                |
| D2  | One embedded transactional store (redb)                                                   | [2](02-the-architecture.md)                                                           |
| D3  | tokio tasks and bounded channels; no actix                                                | [2](02-the-architecture.md)                                                           |
| D4  | Time is an input                                                                          | [2](02-the-architecture.md)                                                           |
| D5  | Randomness is an input                                                                    | [2](02-the-architecture.md), [4](04-the-cryptography.md)                              |
| D6  | Identity by source, not by clock                                                          | [2](02-the-architecture.md)                                                           |
| D7  | Contract-verified bytes are locked by golden tests first                                  | [1](01-the-problem.md), [4](04-the-cryptography.md), [7](07-operating-and-testing.md) |
| D8  | One pure `Node` machine, one journal                                                      | [2](02-the-architecture.md)                                                           |
| D9  | Machines are deterministic                                                                | [2](02-the-architecture.md)                                                           |
| D10 | Peer messages wait in the bounded hold until the chain fact that lets the node judge them | [6](06-the-network.md)                                                                |
| D11 | Every input first applies the deadlines that have passed                                  | [2](02-the-architecture.md)                                                           |
| D12 | Ready reports only grow                                                                   | [3](03-the-protocol.md)                                                               |
| D13 | One verification job per dealer                                                           | [3](03-the-protocol.md)                                                               |
| D14 | Signatures are requested in batches                                                       | [4](04-the-cryptography.md)                                                           |
| D15 | Only roster members make a decryption key (C4) and send a keyshare                        | [3](03-the-protocol.md)                                                               |
| D16 | Accepting a roster fixes it                                                               | [3](03-the-protocol.md)                                                               |
| D17 | Proof bytes are blobs                                                                     | [2](02-the-architecture.md)                                                           |
| D18 | Decryption takes its authority from the chain                                             | [3](03-the-protocol.md)                                                               |
| D19 | One re-send rule for every message a node sends                                           | [6](06-the-network.md)                                                                |
| D20 | Selection reads the node's own registry history                                           | [3](03-the-protocol.md)                                                               |
| D21 | No history sync                                                                           | [2](02-the-architecture.md), [6](06-the-network.md)                                   |
| D22 | Blobs travel from their publisher, not through DHT records                                | [2](02-the-architecture.md), [6](06-the-network.md)                                   |
| D23 | A ciphertext is fetched, not read from the log                                            | [3](03-the-protocol.md)                                                               |
| D24 | Nodes fail stalled E3s and settle failed ones, in turns                                   | [2](02-the-architecture.md), [3](03-the-protocol.md)                                  |
| D25 | The node refreshes its operator in each owner capacity window                             | [5](05-the-blockchain.md)                                                             |
| D26 | A data directory says what it is                                                          | [2](02-the-architecture.md), [7](07-operating-and-testing.md)                         |
| D27 | Jobs prove with the circuits directly, and a check binds what it received to the proof    | [3](03-the-protocol.md), [4](04-the-cryptography.md)                                  |
| D28 | An accusation carries the failing proof; H votes are the quorum for a slash proposal      | [2](02-the-architecture.md), [3](03-the-protocol.md)                                  |
| D29 | `interfold start` runs this node, from the operator's configuration and keys              | [7](07-operating-and-testing.md)                                                      |
| D30 | The reader waits for the RPC node to announce logs, and the wallet sends over HTTP        | [5](05-the-blockchain.md)                                                             |
| D31 | H votes against a member move aggregation off it before the chain does                    | [3](03-the-protocol.md)                                                               |
| D32 | A completed E3 ends unless a pending check, accusation fetch or open window needs it      | [2](02-the-architecture.md), [3](03-the-protocol.md)                                  |
| D33 | The network keeps the earlier node's admission limits; delivery stays best effort         | [2](02-the-architecture.md), [6](06-the-network.md)                                   |
| D34 | Writer retries do not jitter                                                              | [5](05-the-blockchain.md)                                                             |
| D35 | A losing key's chunks still go out                                                        | [5](05-the-blockchain.md)                                                             |
| D36 | A dealer signs the C3 proofs of the shares it sends, not its placeholders                 | [4](04-the-cryptography.md)                                                           |
| D37 | The reader keeps the facts the machine acts on                                            | [5](05-the-blockchain.md)                                                             |
| D38 | A node starts only from a verified configuration                                          | [7](07-operating-and-testing.md)                                                      |
| D39 | The chain says when a call is finished                                                    | [5](05-the-blockchain.md)                                                             |
| D40 | One builder for chain connections, and a provider's limit is learned once                 | [5](05-the-blockchain.md)                                                             |
| D41 | An effect says how long it is owed                                                        | [2](02-the-architecture.md), [3](03-the-protocol.md), [4](04-the-cryptography.md)     |
| D42 | A blob store has three spaces                                                             | [2](02-the-architecture.md)                                                           |
| D43 | Folding follows arrivals                                                                  | [3](03-the-protocol.md)                                                               |
| D44 | Admission is one read-only rule, before the journal                                       | [2](02-the-architecture.md), [6](06-the-network.md)                                   |
| D45 | Fetching is fair and bounded                                                              | [6](06-the-network.md)                                                                |
| D46 | One owner decides who to dial                                                             | [6](06-the-network.md)                                                                |
| D47 | A vote is a vote, and a check verifies before it compares                                 | [3](03-the-protocol.md), [4](04-the-cryptography.md)                                  |
| D48 | A convicted member is left out of the roster a node chooses                               | [3](03-the-protocol.md)                                                               |
| D49 | The node explains itself                                                                  | [7](07-operating-and-testing.md)                                                      |
| D50 | An accusation window must have a reason to stay open                                      | [3](03-the-protocol.md)                                                               |
| D51 | Who carried a message does not matter; who signed it does                                 | [6](06-the-network.md)                                                                |
| D52 | The deployment's name is the Interfold address alone                                      | [6](06-the-network.md)                                                                |
| D53 | The operator's RPC is inside the node's trust boundary                                    | [5](05-the-blockchain.md)                                                             |
| D54 | Recovered work waits for the chain                                                        | [2](02-the-architecture.md)                                                           |
| D55 | A blob goes only to its E3's committee, in the order asked                                | [6](06-the-network.md)                                                                |
| D56 | Purge deletes data, never keys                                                            | [7](07-operating-and-testing.md)                                                      |
| D57 | Whether a call goes out follows the reader; its gas follows where it will run             | [5](05-the-blockchain.md)                                                             |
| D58 | A call that only writes a log is finished when its log says so                            | [2](02-the-architecture.md), [5](05-the-blockchain.md)                                |
| D59 | A node shows that it read the whole registry                                              | [5](05-the-blockchain.md)                                                             |
| D60 | The account frees a nonce that no call drives                                             | [5](05-the-blockchain.md)                                                             |
| D61 | A clean stop leaves a snapshot, and a node can drain                                      | [2](02-the-architecture.md), [7](07-operating-and-testing.md)                         |
| D62 | The machine reads no availability layer's coordinates                                     | [2](02-the-architecture.md)                                                           |
| D63 | A request names its BFV profile by its configuration ID                                   | [4](04-the-cryptography.md), [7](07-operating-and-testing.md)                         |

[Chapter 8](08-deciding.md) puts the costs of these decisions side by side, and lists the limits
that the design accepts.

---

Previous: [8. Deciding](08-deciding.md) · [Contents](README.md) · Next:
[Appendix B. Glossary](appendix-b-glossary.md)
