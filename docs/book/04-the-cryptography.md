# 4. The cryptography

> **Part II · The mechanisms.** What the cryptography gives the protocol and what it asks in return:
> a key that nobody holds, proofs that make every contribution checkable, and work that takes hours
> and has to come out the same if it is done twice.

## A key that nobody holds

The encryption is BFV, a fully homomorphic scheme, used in a threshold form. The arithmetic behind
it is simple enough to follow, and it is worth following, because most of the rules of chapter 3
come straight out of it.

Each dealer starts with a secret of its own, and it never sends that secret to anyone. It splits the
secret into shares, one for each member, with Shamir's secret sharing: T + 1 of the shares are
enough to use the secret, and T of them are not.

The committee's secret key is the sum of the secrets of the dealers in the roster. Nobody ever
computes that sum. Each roster member adds up the shares that it received, one from each roster
dealer, and what it gets is a share of the sum. That is its key share. The public key, on the other
hand, is put together in the open, by adding up the dealers' shares of it.

To decrypt, a roster member applies its key share to the ciphertext and gets a decryption share. T +
1 decryption shares combine into the plaintext, and combining them needs no secret.

This is why a committee has three numbers and not two. All N members deal. H is the number of
members that the scheme counts on, and the roster is exactly H dealers, so a DKG can lose N − H
members and still finish. T is the threshold of the sharing, so decryption needs T + 1 of the H
roster members.

| Size    | N   | H   | T   | A DKG can lose | Decryption can lose |
| ------- | --- | --- | --- | -------------- | ------------------- |
| Minimum | 3   | 2   | 1   | 1              | 0                   |
| Micro   | 9   | 5   | 4   | 4              | 0                   |
| Small   | 19  | 14  | 9   | 5              | 4                   |

Minimum is for tests. The last column is H − (T + 1), the number of roster members that can be
missing when the ciphertext arrives.

There are two sets of BFV parameters in play, which is easy to miss. The threshold parameters are
for the committee's key and for the ciphertext. The DKG parameters are for the members' own
encryption keys, the ones they announce in the first step and use to send each other shares. Both
come from the **profile** of the request. A request names its profile by a configuration ID, because
two profiles can share a parameter set (D63). Each release of the node admits a fixed list of
profiles, and its chain reader skips a request for any other.

### What it costs

The first cost is an assumption. Any T + 1 members of a roster can decrypt whatever was encrypted
under the committee's key, whether or not anyone asked them to. The privacy of an E3 rests on that
not happening. The design has no mechanism that would detect it: an accusation needs a signed proof
that fails, and members that decrypt in private sign nothing.

The second is the slack in the table. Two of the three sizes can lose no roster member at all
between the key and the plaintext.

## What every contribution proves

Everything that a member contributes in chapter 3 comes with a zero-knowledge proof. The circuits
are written in Noir, and their exact statements live with them in the main repository. What matters
for the design is which proof travels with which contribution, and what a check ties it to.

| Proof | Comes with                         | A check ties it to                                                                     |
| ----- | ---------------------------------- | -------------------------------------------------------------------------------------- |
| C0    | a member's encryption key          | the bytes of the key                                                                   |
| C1    | a dealer's share of the public key | the bytes of that share                                                                |
| C2    | a dealer's shares                  | the shares that the recipient decrypted                                                |
| C3    | each encrypted share               | the recipient's own key, and what the dealer committed to in C2                        |
| C4    | a roster member's key share        | what the roster's dealers committed to, in C2, for that member                         |
| C5    | the committee's public key         | nothing at the node: the chain verifies it                                             |
| C6    | a decryption share                 | the ciphertext, the share, the decryption domain, and the anchors that the chain keeps |
| C7    | the plaintext                      | nothing at the node: the chain verifies it                                             |

Two more proofs are recursive. Each roster member folds its own C0 to C4 into one **node fold**. The
aggregator folds the roster's node folds together and adds C5. The result is the single proof that
the chain verifies for a whole DKG.

## A check verifies, then binds

A valid proof says nothing about bytes that merely travel next to it. So a check has two halves, and
they always come in the same order (D27, D47).

First it **verifies** every proof that the member signed. The first one that fails is the verdict,
`Fails`, and it is evidence. Then it **binds**: it compares what it actually received with what the
proofs commit to in their public inputs. A mismatch gives `Invalid`, and the member is left out with
no accusation. The right-hand column of the table above is the list of what gets compared.

The second half matters most for shares, for a reason that belongs to this kind of encryption.
Decrypting a BFV ciphertext with the wrong key does not fail. It produces noise. So the fact that
the shares decrypted proves nothing at all, and the check has to compare commitments of what it
decrypted with what the dealer committed to.

Verifying always comes first so that a mismatch can never be used to hide a failing proof. And a
check that cannot run, because the verifier itself failed, is an error. It is never a verdict
against the member.

## Signed, and folded

Two more things are done to proofs, each for a reason of its own.

They are **signed**. A member signs a payload that holds the hash of the proof's bytes, its public
inputs, the chain, the E3 and the type of the proof. This is what turns a failing proof into
evidence, because it ties the proof to the operator that sent it. It is also what lets the machine
work without ever holding the bytes of a proof (chapter 2). All the hashes of one step are signed in
a single request (D14).

And they are **folded**, as the last section said. Without folding, the chain would have to verify
every proof of every member of the roster. With it, the chain verifies one.

Folding creates one awkward case. A fold needs a proof for every slot, including the slot of a
member that never produced a valid key and therefore receives no share. The dealer proves that slot
against its own key, and it does not sign the proof. Nobody will ever check that proof on its own,
so a signature on it would be evidence of nothing. If the dealer gets it wrong, its own fold fails,
and its contribution is missing in the same way as if it had stayed silent (D36).

## The same answer twice

Chapter 2 promised that a job can run twice without harm. For cryptography that is a real demand,
because a key made twice from fresh randomness is two different keys.

So a job never uses fresh randomness directly. The first time it runs, it draws a seed from the
operating system, seals it, and saves it before it uses any of it. Everything random that the job
needs, for its keys, its shares and its encryptions, is derived from that seed. A second run finds
the saved seed and derives the same values (D5, D41).

What repeats is the cryptographic input, not every byte of the output. Sealing the same secret again
uses a new nonce, and proving the same statement again can give different proof bytes. That does no
harm, because nothing leaves the node before the first result is recorded.

Proofs are slow, so a job also keeps each proof that it finishes. A job that is stopped after its
tenth proof starts again at the eleventh, and because of the seed the first ten still prove the
right statements. This covers the proofs of single statements, C0 to C4 and C6. The folds, C5 and C7
are made again.

### What it costs

Both the seed and the kept proofs belong to one operator and one release. A job that runs again
under another release finds neither and starts afresh. So the promise holds within a release, and
not across an upgrade, which is one more reason why an upgrade is a procedure (chapter 2).

## Proving is slow and large

A shared crate computes the witness of each circuit and then runs `bb`, the Barretenberg prover, as
a separate process, both to prove and to verify.

One prover can need 13 GiB of memory, and that number shapes how the node runs its jobs. All jobs
share a pool of threads that is sized to the machine. A proof also needs a place in a second and
smaller pool: as many proofs at once as the operator allowed and as the machine's memory can hold,
counting 13 GiB for each and keeping 4 GiB back for the node itself. A machine whose memory is known
to be too small for even one prover is refused at the start. After a failed attempt, the prover runs
in a slower mode that needs less memory at its peak. And when the machine no longer owes a job, the
shell sets a flag that stops a prover even while it is running.

Test builds can replace all of this with **placeholders**: simple commitments that only the mock
verifiers of a test deployment accept. With placeholders nothing is really verified, so no check can
return `Fails`, and a node without a prover never accuses anyone.

## Secrets

A job seals a secret with the node's own cipher before it stores it: AES-256-GCM, under a key
derived with Argon2id. The secret half of the member's encryption key, the shares that it dealt, and
its key share are all sealed blobs. The machine and the journal hold only references to them, of the
kind that no message can carry (chapter 2). The job's seed is sealed too.

## Bytes that a contract checks

Some of what the node computes is computed again by a contract, in Solidity: the score of a ticket,
the hash of a committee, the decryption domain that every C6 names, the hash that a vote signs, the
payload under a signed proof. If the node's encoding differs by one byte, the contract rejects the
result. The rewrite had to keep every one of these identical to what the earlier node produced, and
chapter 7 shows how they are pinned down (D7).

## What a cheat can do

It helps to end with the protocol seen from the other side, by a member that wants to cheat.

It can send a key or shares that are wrong. The check either fails or does not bind, and the member
is left out of the roster.

It can sign a proof that fails. That is the one thing it can be punished for: the others accuse it,
convict it, and propose a slash.

It can send a valid proof next to the wrong bytes, or copy another member's valid proof. Neither
counts for anything, and neither is punished.

It can stall when it is the aggregator. The others wait out its budget and move on.

After the roster is fixed, one bad share of the public key blocks aggregation: the aggregator needs
every roster member's valid `Keyshare` and fold (D27). Without a published key, the E3 can be marked
failed after its deadline. A roster member that finds a bad decryption key records it as invalid.
Once it has checked every other roster member's C4 proofs, it counts the valid decryption keys,
including its own. If more than T are valid, it sends its share of the public key; with T or fewer,
its DKG stops. A signed proof that fails can also lead to an accusation. The accusation does not
itself end the E3.

And T + 1 roster members acting together can decrypt whatever they like, which is the assumption
that the first section named.

## Read the code

1. [`JobRunner::run`] and [`Jobs`]: the frame around every job.
2. [`Jobs::rng`]: the rule of the seed, in 20 lines.
3. [`Jobs::prove`], [`Jobs::checked`] and [`settle`]: keep, verify, bind.
4. [`dealt_as_committed`] and [`c6_binds`]: what binding means for real data.
5. [`Verdict`]: the three outcomes, and the comments that tell them apart.

## See it run

The playground runs mock jobs, which give results of the right shape and do no cryptography:

- [Slow proofs](https://theinterfold.github.io/ciphernode/playground/#scenario/slow-proofs): every
  job that makes a proof takes 2 to 10 minutes, and checks take seconds.
- [A dealer cheats](https://theinterfold.github.io/ciphernode/playground/#scenario/dealer-cheats):
  the check of one dealer's shares comes back `Fails`.

In the tests:

- [`a_committee_s_jobs_decrypt_what_its_key_encrypts`]: every job of a three-member committee, from
  the keys to the plaintext, with real threshold BFV and placeholder proofs.
- [`a_repeated_job_has_the_same_random_inputs`]
- [`c3_proofs_must_name_this_node_s_key_and_its_rows`]
- [`a_node_runs_at_most_its_limit_of_proofs_at_once`]
- [`a_cancelled_job_does_not_run`]

---

Previous: [3. The protocol](03-the-protocol.md) · [Contents](README.md) · Next:
[5. The blockchain](05-the-blockchain.md)

[`JobRunner::run`]: ../../crates/ciphernode/jobs/src/lib.rs#L146
[`Jobs`]: ../../crates/ciphernode/jobs/src/lib.rs#L186
[`Jobs::rng`]: ../../crates/ciphernode/jobs/src/lib.rs#L221
[`settle`]: ../../crates/ciphernode/jobs/src/proofs.rs#L117
[`Jobs::prove`]: ../../crates/ciphernode/jobs/src/proofs.rs#L142
[`Jobs::checked`]: ../../crates/ciphernode/jobs/src/proofs.rs#L198
[`dealt_as_committed`]: ../../crates/ciphernode/jobs/src/dkg.rs#L558
[`c6_binds`]: ../../crates/ciphernode/jobs/src/decryption.rs#L247
[`Verdict`]: ../../crates/protocol/src/accusation/mod.rs#L33
[`a_repeated_job_has_the_same_random_inputs`]: ../../crates/ciphernode/jobs/src/tests.rs#L89
[`a_cancelled_job_does_not_run`]: ../../crates/ciphernode/jobs/src/tests.rs#L137
[`a_committee_s_jobs_decrypt_what_its_key_encrypts`]: ../../crates/ciphernode/jobs/src/tests.rs#L147
[`a_node_runs_at_most_its_limit_of_proofs_at_once`]: ../../crates/ciphernode/jobs/src/tests.rs#L442
[`c3_proofs_must_name_this_node_s_key_and_its_rows`]: ../../crates/ciphernode/jobs/src/tests.rs#L481
