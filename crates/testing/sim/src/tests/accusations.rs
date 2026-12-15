// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

use super::*;
use alloy_primitives::{Bytes, B256};
use e3_protocol::{
    accusation::{SignedVote, Vote},
    node::{Submission, Transaction},
    proof::ProofType,
    testing::{proof, TIMING},
    UnixSecs,
};

/// A dealer that signs a C2a proof that fails is left out of the roster, accused by the members
/// that check it, and slashed out of the committee, which publishes its key without it.
#[test]
fn a_dealer_whose_signed_proof_fails_is_slashed_and_the_others_publish_the_key() {
    let size = CiphernodesCommitteeSize::Minimum;
    for seed in 0..8 {
        let mut honest = committee(size, seed);
        honest.run_until(TIMING.deadline - 1);
        let faulty = honest.committee(&e3(1)).expect("a finalized committee")[0];

        let mut sim = committee_with(size, seed, MockJobs::with_faulty(seed, faulty));
        sim.run_until(TIMING.deadline - 1);
        let case = format!("seed {seed}");
        let expelled = sim.expelled(&e3(1)).expect("the request");
        assert_eq!(expelled.iter().collect::<Vec<_>>(), [&faulty], "{case}");
        assert!(sim.key_published(&e3(1)), "{case}");
    }
}

/// The slashing manager expels a member only with H votes whose window is still open, and the
/// simulated chain holds the same rule: a node that proposed with fewer votes, or too late, would
/// expel no one here either.
#[test]
fn the_chain_expels_a_member_only_with_h_votes_in_an_open_window() {
    let size = CiphernodesCommitteeSize::Minimum;
    let mut sim = committee(size, 0);
    sim.run_until(COMMITTEE_DEADLINE + 600);
    let members = sim
        .committee(&e3(1))
        .expect("a finalized committee")
        .to_vec();
    let (accused, voters) = (members[0], &members[1..]);
    let (h, now) = (size.values().h, sim.now);
    let slash = |count: usize, deadline: UnixSecs| Submission {
        e3: e3(1),
        transaction: Transaction::ProposeSlash {
            manager: Address::repeat_byte(0x5a),
            accused,
            proof_type: ProofType::C2aSkShareComputation,
            proof: proof(0xc2),
            votes: voters
                .iter()
                .take(count)
                .map(|&voter| SignedVote {
                    vote: Vote {
                        e3: e3(1),
                        accusation_id: B256::repeat_byte(0xac),
                        voter,
                        data_hash: B256::repeat_byte(0xda),
                        issued_at: now,
                        deadline,
                    },
                    signature: Bytes::new(),
                })
                .collect(),
        },
    };
    sim.submit(voters[0], slash(h - 1, now + 600));
    sim.submit(voters[0], slash(h, now - 1));
    let expelled = sim.expelled(&e3(1)).expect("the request");
    assert!(
        expelled.is_empty(),
        "fewer than H votes, or a closed window"
    );
    sim.submit(voters[0], slash(h, now + 600));
    let expelled = sim.expelled(&e3(1)).expect("the request");
    assert_eq!(expelled.iter().collect::<Vec<_>>(), [&accused]);
}
