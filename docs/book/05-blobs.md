# 5. Blobs

> **Part II · The core.** Keys, shares and proofs are large. They live in files named by their hash,
> one folder per E3. The machine holds references rather than the payloads.

## Why

A Small committee's DKG handles hundreds of proofs. Inline, they would put megabytes into every
snapshot. The machine does not need the bytes anyway: it can check a member's proof signature
without them, because the signed payload binds the proof's Keccak-256 hash, its public inputs, the
chain, the E3 and the proof type. Only the verifier needs the bytes.

So a large payload is a [`BlobRef`]: the Keccak-256 hash of the bytes and their length. A proof in
the machine's state is a [`ZkProof`]: a `BlobRef` to the proof bytes, plus the public inputs (D17).
Only the jobs, the network and the chain writer ever read the bytes.

## Three spaces

One store, [`BlobStore`], has three spaces ([`Space`]) that do not mix:

| Space      | Holds                                                                                                  | Who can read it                                         |
| ---------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| **public** | Public keys, encrypted shares, proofs, decryption shares, the fetched ciphertext and the plaintext     | Jobs, the chain writer, and peers on the E3's committee |
| **sealed** | This node's secrets, encrypted with its cipher: its BFV secret key, its own shares, its decryption key | Jobs only                                               |
| **kept**   | A job's sealed seed and cached references to finished C0–C4 and C6 proofs                              | Jobs only                                               |

A sealed secret has its own reference type, [`SealedRef`]. It has the same two fields as a
`BlobRef`, and it is a different type on purpose: no peer message has a field of that type, so no
message can name a secret. The only way out of the store for the network, [`BlobStore::serve`],
reads the public space alone (D42), and the network also checks that the requester is on the E3's
committee (chapter 14).

[`FileBlobs`] stores the spaces on disk for a node; [`MemoryBlobs`] keeps them in memory for tests,
the simulator and bootstrap nodes.

## When a reference means the bytes are here

[`FileBlobs::write`] writes a partial file, syncs it, renames it and syncs the folder. A job returns
its result only after its blobs are written. A peer announcement has the opposite order: the node
can journal `Announced` with a reference it has never downloaded. `Peer` is the input that says the
blobs are here; `Fetched` does the same for the ciphertext.

A public or sealed read checks the bytes against their hash ([`FileBlobs::read_named`]). On a
mismatch the store removes the file and reports corruption; the next read reports it missing.

## One folder per E3

Every method takes the E3 the bytes belong to, and each E3 has its own folder:

```text
<data dir>/blobs/
└── <chain id>-<E3 number>/
    ├── public/<hash>
    ├── sealed/<hash>
    └── kept/<key>
```

Two E3s with the same bytes keep two copies. That costs disk and buys a simple rule: when the node
no longer needs an E3's work, its folder can go on its own (D22).

[`BlobStore::close`] does that in three steps: it refuses every later write for that E3 for as long
as the process runs, waits for the writes under way, and deletes the folder ([`Closing`]). A write
that comes during the wait is refused, so none lands after the deletion. The refusal matters because
a job or a fetch can finish after its E3 ended, and its bytes must not come back. The runtime closes
an E3 right after the step in which its work ended ([`Node::working`] no longer lists it), and at a
start it deletes what is left of E3s the machine no longer works on ([`sweep`]). Deleting the folder
also removes the node's stored key share, a sealed blob of that E3. A deletion that fails is only
logged, as a warning, and the node goes on: until a later start's sweep deletes the folder, the
sealed share stays on disk.

## Read the code

1. [`BlobRef`] and [`SealedRef`]: two types with the same fields, and the comment that says why.
2. [`BlobStore`]: the comments on `serve` and `close`.
3. [`FileBlobs::write`] and [`FileBlobs::read_named`].
4. [`Closing`]: how a close refuses new writes, then waits for those under way.

## See it run

- [`a_sealed_secret_cannot_be_served_even_by_its_hash`]
- [`a_blob_whose_file_changed_reads_as_corrupt_then_missing_until_put_again`]
- [`closing_waits_for_a_write_under_way`]
- [`an_ended_e3_s_blobs_go_and_another_e3_keeps_the_same_bytes`]

---

Previous: [4. Durability](04-durability.md) · [Contents](README.md) · Next:
[6. Selection](06-selection.md)

[`BlobRef`]: ../../crates/protocol/src/ids.rs#L27
[`SealedRef`]: ../../crates/protocol/src/ids.rs#L44
[`ZkProof`]: ../../crates/protocol/src/proof.rs#L38
[`BlobStore`]: ../../crates/state/blobs/src/lib.rs#L39
[`BlobStore::serve`]: ../../crates/state/blobs/src/lib.rs#L45
[`BlobStore::close`]: ../../crates/state/blobs/src/lib.rs#L54
[`Closing`]: ../../crates/state/blobs/src/lib.rs#L116
[`Space`]: ../../crates/state/blobs/src/lib.rs#L181
[`MemoryBlobs`]: ../../crates/state/blobs/src/lib.rs#L201
[`FileBlobs`]: ../../crates/state/blobs/src/lib.rs#L288
[`FileBlobs::write`]: ../../crates/state/blobs/src/lib.rs#L327
[`FileBlobs::read_named`]: ../../crates/state/blobs/src/lib.rs#L347
[`Node::working`]: ../../crates/protocol/src/node.rs#L817
[`sweep`]: ../../crates/ciphernode/node/src/runtime.rs#L457
[`a_sealed_secret_cannot_be_served_even_by_its_hash`]: ../../crates/state/blobs/src/lib.rs#L493
[`a_blob_whose_file_changed_reads_as_corrupt_then_missing_until_put_again`]:
  ../../crates/state/blobs/src/lib.rs#L561
[`closing_waits_for_a_write_under_way`]: ../../crates/state/blobs/src/lib.rs#L619
[`an_ended_e3_s_blobs_go_and_another_e3_keeps_the_same_bytes`]:
  ../../crates/state/blobs/src/lib.rs#L653
