// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! What the playground's world does: the same committee as the book's Appendix E, and the faults
//! the page offers, each still ending the E3 everywhere.

use crate::world::{Body, Network, Setup, Size, Until, World};
use e3_protocol::{node::Stage, testing::e3};

fn world(setup: Setup) -> World {
    World::new(setup, 1)
}

fn until(world: &mut World, until: Until) {
    let ran = world.run(&until).expect("a valid wait");
    assert!(
        ran.reached,
        "{until:?} not reached after {} steps",
        ran.steps
    );
}

fn stage(world: &mut World, stage: &str) {
    until(
        world,
        Until::Stage {
            e3: 1,
            stage: stage.into(),
        },
    );
}

fn ended(world: &mut World) {
    until(world, Until::Ended { e3: 1 });
}

/// The operator `party` of E3 1's committee, which the chain orders by address.
fn party(world: &World, party: usize) -> u64 {
    world.committee(1).expect("a finalized committee")[party]
}

/// Operator `lane`'s steps for E3 1 up to `last` inclusive, as `input name` pairs.
fn steps(world: &World, lane: u64, last: u64) -> Vec<(u64, String)> {
    world
        .events()
        .iter()
        .filter(|event| event.lane == lane && !event.setup && event.at <= last)
        .filter_map(|event| match &event.body {
            Body::Step(step) => {
                Some((event.at, format!("{} {}", step.input.kind, step.input.name)))
            }
            _ => None,
        })
        .collect()
}

#[test]
fn the_default_committee_is_the_one_of_appendix_e() {
    let mut world = world(Setup::default());
    stage(&mut world, "KeyPublished");
    // Operators 4, 3 and 1 are parties 0, 1 and 2; party 0 aggregates.
    assert_eq!(world.committee(1), Some(vec![4, 3, 1]));
    assert_eq!(world.key_publisher(1), Some(4));
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

#[test]
fn the_aggregator_steps_as_appendix_e_shows_until_the_key() {
    let mut world = world(Setup::default());
    stage(&mut world, "KeyPublished");
    until(&mut world, Until::Steps { count: 8 });
    let expected: Vec<(u64, &str)> = vec![
        (1, "chain E3Requested"),
        (5, "chain SeedReady"),
        (101, "tick Tick"),
        (102, "chain CommitteeFinalized"),
        (103, "job EncryptionKeyMade"),
        (103, "signed EncryptionKeyProof"),
        (104, "announced EncryptionKey"),
        (104, "announced EncryptionKey"),
        (105, "peer EncryptionKey"),
        (105, "peer EncryptionKey"),
        (106, "job EncryptionKeyChecked"),
        (106, "job EncryptionKeyChecked"),
        (107, "job SharesMade"),
        (107, "signed DealerProofs"),
        // The network hands op 4 only the shares addressed to it.
        (108, "announced Shares"),
        (108, "announced Shares"),
        (109, "peer Shares"),
        (109, "peer Shares"),
        (110, "job SharesChecked"),
        (110, "job SharesChecked"),
        (111, "announced Ready"),
        (111, "announced Ready"),
        (112, "job DecryptionKeyMade"),
        (112, "signed DecryptionKeyProofs"),
        (113, "job ProofsFolded"),
        (113, "signed FoldAttestation"),
        (114, "announced DecryptionKey"),
        (115, "peer DecryptionKey"),
        (115, "announced NodeFold"),
        (116, "announced Keyshare"),
        (116, "job DecryptionKeyChecked"),
        (116, "peer NodeFold"),
        (117, "peer Keyshare"),
        (118, "job KeyshareChecked"),
        (118, "job KeyshareChecked"),
        (118, "job RosterFolded"),
        (119, "job RosterFolded"),
        (120, "job KeyAggregated"),
        (121, "chain KeyPublished"),
    ];
    let mut actual = steps(&world, 4, 121);
    let mut expected: Vec<(u64, String)> = expected
        .into_iter()
        .map(|(at, s)| (at, s.to_owned()))
        .collect();
    // Within one second the order of independent deliveries is the simulator's own.
    actual.sort();
    expected.sort();
    assert_eq!(actual, expected);
}

#[test]
fn a_crashed_node_rebuilds_the_state_it_stopped_in_and_the_e3_still_ends() {
    for at in [103, 108, 112, 117] {
        let mut world = world(Setup::default());
        until(&mut world, Until::Time { at });
        world.crash(4).expect("op 4 runs");
        let restart = world
            .events()
            .iter()
            .rev()
            .find_map(|event| match &event.body {
                Body::Restart(restart) => Some(restart.clone()),
                _ => None,
            })
            .expect("a restart");
        assert_eq!(restart.matches, Some(true), "crash at {at}");
        ended(&mut world);
        assert_eq!(world.stage(1), Some(Stage::Complete), "crash at {at}");
    }
}

#[test]
fn a_cheating_dealer_is_expelled_and_the_others_publish_the_key() {
    let mut world = world(Setup::default());
    stage(&mut world, "CommitteeFinalized");
    let cheat = party(&world, 1);
    world.set_faulty(cheat, true).expect("an operator");
    stage(&mut world, "KeyPublished");
    assert_eq!(world.expelled(1), vec![cheat]);
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

#[test]
fn a_stalled_key_publisher_hands_over_to_the_next_member() {
    let mut world = world(Setup::default());
    stage(&mut world, "CommitteeFinalized");
    let aggregator = party(&world, 0);
    world.set_stalled(aggregator, true).expect("an operator");
    stage(&mut world, "KeyPublished");
    let publisher = world.key_publisher(1).expect("a key");
    assert_ne!(publisher, aggregator);
    world.set_stalled(aggregator, false).expect("an operator");
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

#[test]
fn a_silent_requester_fails_the_e3_which_is_settled_and_let_go() {
    let mut world = world(Setup {
        compute: None,
        ..Setup::default()
    });
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Failed));
}

#[test]
fn a_member_down_through_the_dkg_catches_up_and_lets_the_e3_go() {
    let mut world = world(Setup::default());
    stage(&mut world, "CommitteeFinalized");
    let member = party(&world, 2);
    world.set_online(member, false).expect("up");
    stage(&mut world, "KeyPublished");
    world.set_online(member, true).expect("down");
    let caught_up = world
        .events()
        .iter()
        .any(|event| matches!(&event.body, Body::Restart(restart) if restart.catch_up > 0));
    assert!(caught_up);
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

#[test]
fn too_few_operators_fail_the_committee() {
    let mut world = world(Setup {
        operators: 2,
        ..Setup::default()
    });
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Failed));
}

#[test]
fn a_micro_committee_decrypts_under_loss_duplicates_and_delays() {
    let mut world = world(Setup {
        operators: 10,
        size: Size::Micro,
        ..Setup::default()
    });
    let network = Network {
        delay: 5,
        drop: 0.1,
        duplicate: 0.2,
    };
    world.set_network(network).expect("a valid network");
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

#[test]
fn two_e3s_run_side_by_side() {
    let mut world = world(Setup::default());
    until(&mut world, Until::Time { at: 50 });
    world.request(Size::Minimum, Some(100));
    until(&mut world, Until::Ended { e3: 1 });
    until(&mut world, Until::Ended { e3: 2 });
    assert_eq!(world.stage(2), Some(Stage::Complete));
    assert!(world.holders(&e3(2)).is_empty());
}

#[test]
fn every_state_and_step_serializes() {
    let mut world = world(Setup::default());
    ended(&mut world);
    let state = serde_json::to_string(&world.state(0)).expect("the state serializes");
    assert!(state.contains("\"type\":\"step\""));
    let last = world.events().len() as u64;
    for event in 1..=last {
        if let Some(inspection) = world.inspect(event) {
            serde_json::to_string(&inspection).expect("an inspection serializes");
        }
    }
}
