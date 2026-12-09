// Reading paths and concept relationships are editorial. Cargo supplies the crate edges.
const crateGuide = {
  "e3-protocol": ["Protocol rules", 3],
  "e3-engine": ["Durable execution", 2],
  "e3-journal": ["Disk journal", 2],
  "e3-blobs": ["Blob storage", 2],
  "e3-chain": ["Chain adapter", 5],
  "e3-p2p": ["Peer network", 6],
  "e3-jobs": ["Cryptographic jobs", 4],
  "e3-node": ["Node runtime", 2],
  "e3-sim": ["Committee simulator", 7],
  "e3-playground": ["Interactive playground", 7],
};

const concepts = {
  machine: {
    title: "State machine",
    description:
      "An input and its recorded time advance the node by one step. The result is a list of effects for the runtime to carry out.",
    chapter: 2,
    section: "a-machine-that-only-decides",
    source: "crates/protocol/src/machine.rs",
    crates: ["e3-protocol", "e3-engine", "e3-node", "e3-sim"],
  },
  outbox: {
    title: "Outbox",
    description:
      "The engine commits new effects with the input that caused them. After a restart and chain catch-up, the runtime retries the effects it still owes.",
    chapter: 2,
    section: "write-it-down-then-act",
    source: "crates/state/journal/src/lib.rs",
    crates: ["e3-engine", "e3-journal", "e3-node", "e3-sim"],
  },
  blobs: {
    title: "Blobs",
    description:
      "Keys, shares and proofs live outside the machine state. A reference names the bytes by hash and length; only the public space can serve bytes to committee peers.",
    chapter: 2,
    section: "large-data-and-secrets-stay-out-of-the-state",
    source: "crates/state/blobs/src/lib.rs",
    crates: ["e3-blobs", "e3-p2p", "e3-jobs", "e3-chain"],
  },
  selection: {
    title: "Selection",
    description:
      "Operators score their tickets against the request’s seed. The registry finalizes a committee only when all N seats are filled.",
    chapter: 3,
    section: "selection",
    source: "crates/protocol/src/selection.rs",
    crates: ["e3-protocol", "e3-chain"],
  },
  messages: {
    title: "Peer messages",
    description:
      "A signed envelope announces a member’s contribution. The receiving node decides whether to hold, fetch, deliver or drop it before it writes to the journal.",
    chapter: 6,
    section: "one-rule-decides-what-happens-to-a-message",
    source: "crates/protocol/src/wire.rs",
    crates: ["e3-p2p", "e3-protocol", "e3-node"],
  },
  dkg: {
    title: "Key generation",
    description:
      "In distributed key generation (DKG), committee members exchange and check contributions. An aggregator publishes one BFV public key and its proof.",
    chapter: 3,
    section: "the-dkg",
    source: "crates/protocol/src/dkg/mod.rs",
    crates: ["e3-protocol", "e3-jobs", "e3-p2p", "e3-chain", "e3-sim"],
  },
  roster: {
    title: "Roster",
    description:
      "The roster is the H dealers whose contributions make the key. Decryption uses the roster in the published key proof; a local DKG proposal alone does not establish it.",
    chapter: 3,
    section: "4-the-roster",
    source: "crates/protocol/src/dkg/roster.rs",
    crates: ["e3-protocol", "e3-chain"],
  },
  decryption: {
    title: "Decryption",
    description:
      "Once the ciphertext is available, the aggregator combines T + 1 valid shares from non-expelled members of the published roster and submits the plaintext and proof.",
    chapter: 3,
    section: "decryption",
    source: "crates/protocol/src/decryption/mod.rs",
    crates: ["e3-protocol", "e3-jobs", "e3-chain", "e3-sim"],
  },
  accusations: {
    title: "Accusations",
    description:
      "A failing signed proof gives committee members evidence to check. H votes can establish local conviction; a slash proposal and on-chain expulsion are separate steps.",
    chapter: 3,
    section: "accusations",
    source: "crates/protocol/src/accusation/cases.rs",
    crates: ["e3-protocol", "e3-jobs", "e3-chain"],
  },
  endings: {
    title: "E3 endings",
    description:
      "Completion or failure changes what the node still owes. Open evidence work, settlement or release obligations can keep an E3 after its computation has ended.",
    chapter: 3,
    section: "endings",
    source: "crates/protocol/src/e3.rs",
    crates: ["e3-protocol", "e3-node", "e3-blobs"],
  },
};

// Each triple is a sentence: subject → relationship → object.
const conceptEdges = [
  ["machine", "emits effects recorded in", "outbox"],
  ["machine", "runs", "selection"],
  ["selection", "names the committee for", "dkg"],
  ["dkg", "exchanges", "messages"],
  ["messages", "can reference", "blobs"],
  ["dkg", "forms a", "roster"],
  ["dkg", "publishes the key for", "decryption"],
  ["roster", "defines eligible senders for", "decryption"],
  ["dkg", "can supply evidence for", "accusations"],
  ["decryption", "can supply evidence for", "accusations"],
  ["decryption", "can lead to", "endings"],
  ["accusations", "can delay", "endings"],
];
