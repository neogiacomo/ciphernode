# 15. The jobs

> **Part IV · The shell.** A job opens the member's sealed secrets, runs the threshold cryptography
> and makes or checks proofs. A retry must reproduce the key material the member has already
> committed to.

## Where it starts

Every `Run` effect of chapters 8 to 10 ends here. A [`Job`] is an E3, the cryptographic parameters
its request fixed, and one piece of [`Work`], and [`JobRunner::run`] turns it into a result. Both
sides are small: inputs and results are references into the blob store (chapter 5), and the job
reads and writes the bytes itself. Each run gets a view of its world ([`Jobs`]): the blobs of its
E3, the node's cipher, the prover, and the job's hash, which is the same for every attempt and after
a restart.

In the earlier node a job request was a durable event, and a 1,288-line gate removed the requests
that a replay sent again. Here a job is an effect like any other (chapter 4), and the rules below
make running it twice harmless.

## What the node has to decide

- **What a second run may change.** A crash can run a job twice, and a DKG must not end with two
  different keys from one member.
- **What to keep of a stopped job.** A job can make many proofs, and one proof can take very long.
- **What a check proves.** A valid proof says nothing about bytes that merely travel beside it, and
  a fault must be the member's, never this node's own trouble.
- **How much to run at once.** One prover can take 13 GiB.

## The design

### The work

| Step             | Made by                                      | Checked by                                    |
| ---------------- | -------------------------------------------- | --------------------------------------------- |
| Encryption key   | [`make_encryption_key`] (C0)                 | [`check_encryption_key`]                      |
| Shares           | [`make_shares`] (C1, C2, C3)                 | [`check_shares`], and [`check_keyshare`] (C1) |
| Decryption key   | [`make_decryption_key`] (C4)                 | [`check_decryption_key`]                      |
| Node fold        | [`fold_proofs`], of the member's C0 to C4    | —                                             |
| Committee key    | [`fold_roster`], then [`aggregate_key`] (C5) | the chain                                     |
| Decryption share | [`decryption_shares`] (C6)                   | [`check_decryption_shares`]                   |
| Plaintext        | [`plaintext`] (C7)                           | the chain                                     |
| An accused proof | —                                            | [`run_accusation`]                            |

The threshold cryptography itself (sharing, summing, decryption shares, combining) is in the shared
crate `e3-trbfv`, on top of the BFV library `fhe.rs`. The jobs call it, and add the proofs and the
checks.

### A job that runs again has the same inputs

A DKG must not end up with two different keys from one member, so a job draws the randomness for its
BFV keys, shares and encryptions from one saved seed ([`Jobs::rng`], D5). The first time, the seed
is drawn from the operating system, sealed, and saved under the job's hash, the operator and the
release **before** any of it is used. Every later run under the same release finds the saved seed,
and each use ("encryption key", "shares", …) derives its own ChaCha20 stream from it. A run under
another release finds no seed and draws a new one, so a job's inputs repeat only within one release.

This reproduces the cryptographic inputs, not the bytes of the result: sealing the same secret uses
a fresh [AES-GCM nonce], and proving the same statement again can give other proof bytes.

### Finished proofs are kept

[`Jobs::prove`] looks for a proof under the job's hash and a name before it proves, and saves each
proof it finishes (D41). A job stopped after its tenth proof starts again at the eleventh, and
because of the seed, those ten are still proofs of the right statements. This covers the proofs of
single statements, C0 to C4 and C6; the recursive folds, C5 and C7 are proved again. Kept proofs are
scoped to the node's operator and release, so a proof made by a release with other circuits is not
taken.

### A check verifies, then binds

A circuit-backed check of a member's contribution has two parts ([`Jobs::checked`], D27). First it
**verifies** every signed proof. The first one that fails is the verdict, `Fails`, which leads to an
accusation when accusations are enabled (chapter 10); a verifier that errs gives a job error, never
evidence against the member. Then it **binds**: it compares what it received with what the proofs
commit to in their public inputs. A mismatch is `Invalid`, and the member is left out without an
accusation. Verifying always comes first, so a mismatch cannot hide a failing proof (D47).

| Check              | What must match                                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| A key              | The key's bytes, and the key commitment in its C0                                                                          |
| A dealer's shares  | The shares this node decrypted, and the dealer's C2 rows for this node's slot; each C3, and this node's key and those rows |
| A decryption key   | A member's C4, and the roster dealers' C2 rows for that member's slot                                                      |
| A keyshare         | The public-key share's bytes, and the commitment in its C1                                                                 |
| A decryption share | The share, the ciphertext and the domain, and the C6; the C6's key commitments, and the member's anchors                   |

The second row matters most. BFV decryption under the wrong key does not fail, it gives noise, so
"the shares decrypt" proves nothing. The check compares commitments of what it decrypted with what
the dealer committed to ([`dealt_as_committed`]).

### Parameters and profiles

Two sets of BFV parameters are in play: the **threshold** parameters, for the committee's key and
the ciphertext ([`threshold_params`]), and the **DKG** parameters, for the members' C0 keys, under
which they encrypt shares to each other ([`dkg_params`]). Both come from the request's profile,
which a request names by its crypto configuration ID, because two profiles can share a parameter set
([`profile`], D63). The configurations a build admits ([`crypto_configs`]) are also what the chain
decoder uses to skip requests it cannot serve (chapter 13).

### Proving

A node proves with **circuits**: Noir circuits, whose witnesses the shared crate `e3-zk-prover`
computes before it runs `bb`, the Barretenberg binary, as a child process to prove and to verify
([`Proofs`]). Test builds can use **placeholders** instead: simple commitments with stand-in input
layouts, which only the mock verifiers of a test deployment accept ([`placeholder.rs`]). With
placeholders there is no circuit verification and no `Fails` verdict, though a mismatch can still
make a contribution `Invalid`.

Proving is bounded three ways. Every job runs on one thread pool, sized to the machine's cores less
those kept for the node's own loops. Proofs also take a place in a smaller pool: as many at once as
the operator asked for and the machine's memory holds, at 13 GiB per prover with 4 GiB kept for the
node ([`capacity`]). A known memory limit too small for one prover stops the start, and after a
failed attempt `bb` runs in a slower mode with a smaller memory peak ([`Circuits::for_attempt`]).
And when the machine no longer owes a job, the runtime sets its cancel flag, which can stop a
running `bb` child (chapter 12).

### Secrets

A job seals a secret with the node's cipher before it stores it ([`Jobs::seal`]): AES-256-GCM, under
a key derived with Argon2id (the shared crate `e3-crypto`). The C0 secret key, the dealer's own
share rows and the decryption key are sealed blobs, for which the machine and the journal hold only
a [`SealedRef`]; none is served to peers. A job's seed is sealed too, and stays in the store's
private `kept` space.

## Read the code

1. [`JobRunner::run`] and [`Jobs`]: the frame around every job.
2. [`Jobs::rng`]: the seed rule, in 20 lines.
3. [`Jobs::prove`], [`Jobs::checked`] and [`settle`]: keep, verify, bind.
4. [`dealt_as_committed`] and [`c3_names_this_node`]: what binding means for real data.

## See it run

The playground runs the simulator's mock jobs, which give results of the right shape and do no
cryptography:

- [Slow proofs](https://theinterfold.github.io/ciphernode/playground/#scenario/slow-proofs): every
  job that makes a proof takes 2 to 10 minutes, and checks take seconds.
- [A dealer cheats](https://theinterfold.github.io/ciphernode/playground/#scenario/dealer-cheats):
  the check of party 1's shares comes back `Fails`.

In the tests:

- [`a_committee_s_jobs_decrypt_what_its_key_encrypts`]: every job of a three-member committee, from
  the keys to the plaintext, with real threshold BFV and placeholder proofs.
- [`a_repeated_job_has_the_same_random_inputs`]
- [`c3_proofs_must_name_this_node_s_key_and_its_rows`]
- [`a_node_runs_at_most_its_limit_of_proofs_at_once`]
- [`a_cancelled_job_does_not_run`]

---

Previous: [14. The network adapter](14-network.md) · [Contents](README.md) · Next:
[16. Starting, stopping, operating](16-operating.md)

[`Job`]: ../../crates/protocol/src/node.rs#L342
[`Work`]: ../../crates/protocol/src/node.rs#L349
[`SealedRef`]: ../../crates/protocol/src/ids.rs#L44
[`JobRunner::run`]: ../../crates/ciphernode/jobs/src/lib.rs#L146
[`Jobs`]: ../../crates/ciphernode/jobs/src/lib.rs#L186
[`Jobs::seal`]: ../../crates/ciphernode/jobs/src/lib.rs#L197
[`Jobs::rng`]: ../../crates/ciphernode/jobs/src/lib.rs#L221
[AES-GCM nonce]:
  https://github.com/theinterfold/interfold/blob/31cd408ea5131de7e700ae3438aecea9000b45bf/crates/crypto/src/cipher.rs#L59
[`Proofs`]: ../../crates/ciphernode/jobs/src/proofs.rs#L26
[`Circuits::for_attempt`]: ../../crates/ciphernode/jobs/src/proofs.rs#L56
[`settle`]: ../../crates/ciphernode/jobs/src/proofs.rs#L117
[`Jobs::prove`]: ../../crates/ciphernode/jobs/src/proofs.rs#L142
[`Jobs::checked`]: ../../crates/ciphernode/jobs/src/proofs.rs#L198
[`placeholder.rs`]: ../../crates/ciphernode/jobs/src/placeholder.rs
[`crypto_configs`]: ../../crates/ciphernode/jobs/src/trbfv.rs#L27
[`profile`]: ../../crates/ciphernode/jobs/src/trbfv.rs#L42
[`threshold_params`]: ../../crates/ciphernode/jobs/src/trbfv.rs#L53
[`dkg_params`]: ../../crates/ciphernode/jobs/src/trbfv.rs#L57
[`make_encryption_key`]: ../../crates/ciphernode/jobs/src/dkg.rs#L159
[`check_encryption_key`]: ../../crates/ciphernode/jobs/src/dkg.rs#L189
[`make_shares`]: ../../crates/ciphernode/jobs/src/dkg.rs#L219
[`check_shares`]: ../../crates/ciphernode/jobs/src/dkg.rs#L507
[`dealt_as_committed`]: ../../crates/ciphernode/jobs/src/dkg.rs#L558
[`make_decryption_key`]: ../../crates/ciphernode/jobs/src/dkg.rs#L597
[`fold_proofs`]: ../../crates/ciphernode/jobs/src/dkg.rs#L755
[`check_decryption_key`]: ../../crates/ciphernode/jobs/src/dkg.rs#L823
[`check_keyshare`]: ../../crates/ciphernode/jobs/src/dkg.rs#L873
[`fold_roster`]: ../../crates/ciphernode/jobs/src/dkg.rs#L898
[`aggregate_key`]: ../../crates/ciphernode/jobs/src/dkg.rs#L944
[`c3_names_this_node`]: ../../crates/ciphernode/jobs/src/dkg.rs#L1063
[`decryption_shares`]: ../../crates/ciphernode/jobs/src/decryption.rs#L91
[`check_decryption_shares`]: ../../crates/ciphernode/jobs/src/decryption.rs#L199
[`plaintext`]: ../../crates/ciphernode/jobs/src/decryption.rs#L290
[`run_accusation`]: ../../crates/ciphernode/jobs/src/accusation.rs#L16
[`capacity`]: ../../crates/ciphernode/node/src/memory.rs#L45
[`a_repeated_job_has_the_same_random_inputs`]: ../../crates/ciphernode/jobs/src/tests.rs#L89
[`a_cancelled_job_does_not_run`]: ../../crates/ciphernode/jobs/src/tests.rs#L137
[`a_committee_s_jobs_decrypt_what_its_key_encrypts`]: ../../crates/ciphernode/jobs/src/tests.rs#L147
[`a_node_runs_at_most_its_limit_of_proofs_at_once`]: ../../crates/ciphernode/jobs/src/tests.rs#L442
[`c3_proofs_must_name_this_node_s_key_and_its_rows`]: ../../crates/ciphernode/jobs/src/tests.rs#L481
