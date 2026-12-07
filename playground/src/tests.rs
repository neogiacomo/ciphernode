// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! What the playground's world does: the same committee as the book's Appendix E, and the faults
//! the page offers, each still ending the E3 everywhere.

use crate::{
    contracts::Contracts,
    settings::{Link, Network, Setup, Size, Span, Terms, Timing},
    world::{Body, Move, Recipe, TxView, Until, World},
};
use alloy_primitives::{Address, Bytes, B256};
use e3_protocol::{
    accusation::{SignedVote, Vote},
    node::{Stage, Transaction},
    proof::ProofType,
    testing::{address, e3, proof},
    UnixSecs,
};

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
        let start = world.events().len();
        ended(&mut world);
        assert_eq!(world.stage(1), Some(Stage::Complete), "crash at {at}");
        if at == 112 {
            // Op 4 crashed while it folded its proofs. Its catch-up runs the fold again, and the
            // result comes back to op 4: the others' work alone did not end the E3.
            let owed = world.events()[start..]
                .iter()
                .find_map(|event| match &event.body {
                    Body::CaughtUp { owed, .. } if event.lane == 4 => Some(owed.clone()),
                    _ => None,
                })
                .expect("op 4 caught up");
            let fold = owed
                .iter()
                .find(|effect| effect.label.name == "FoldProofs")
                .expect("the fold, still owed");
            assert!(!fold.items.is_empty());
            for item in &fold.items {
                let back = world
                    .events()
                    .iter()
                    .find(|event| event.item == Some(*item));
                assert_eq!(back.map(|event| event.lane), Some(4), "item {item}");
            }
        }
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
        terms: Terms {
            compute: None,
            ..Terms::default()
        },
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
        terms: Terms {
            size: Size::Micro,
            ..Terms::default()
        },
        ..Setup::default()
    });
    let network = Network {
        latency: Span { min: 1, max: 5 },
        drop: 0.1,
        duplicate: 0.2,
        links: Vec::new(),
    };
    world.set_network(network).expect("a valid network");
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

#[test]
fn a_small_committee_decrypts_with_operators_left_out() {
    let mut world = world(Setup {
        operators: 22,
        terms: Terms {
            size: Size::Small,
            ..Terms::default()
        },
        ..Setup::default()
    });
    stage(&mut world, "KeyPublished");
    // N 19 of the 22 operators, and a roster of H 14 dealers.
    assert_eq!(
        world.committee(1).map(|committee| committee.len()),
        Some(19)
    );
    assert_eq!(world.roster(1).len(), 14);
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

#[test]
fn two_e3s_run_side_by_side() {
    let mut world = world(Setup::default());
    until(&mut world, Until::Time { at: 50 });
    let terms = Terms {
        compute: Some(100),
        ..Terms::default()
    };
    world.request(terms).expect("valid terms");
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
    for event in world.events() {
        let inspection = world.inspect(event.id);
        if matches!(event.body, Body::Step(_)) {
            let inspection = inspection.expect("every step has an inspection");
            serde_json::to_string(&inspection).expect("an inspection serializes");
        }
    }
}

#[test]
fn a_member_cut_off_from_the_others_is_left_out_of_the_roster() {
    let mut world = world(Setup::default());
    stage(&mut world, "CommitteeFinalized");
    let cut = party(&world, 2);
    let network = Network {
        links: vec![Link {
            operator: cut,
            cut: true,
            ..Link::default()
        }],
        ..Network::default()
    };
    world.set_network(network).expect("a valid network");
    stage(&mut world, "KeyPublished");
    let roster = world.roster(1);
    assert_eq!(roster.len(), 2);
    assert!(!roster.contains(&cut));
    let split = world.events().iter().any(|event| {
        matches!(&event.body, Body::Lost { reason, .. } if reason == "the network is split")
    });
    assert!(split);
}

#[test]
fn slower_proofs_publish_the_key_later() {
    let at = |timing: Timing| {
        let mut world = world(Setup {
            timing,
            ..Setup::default()
        });
        stage(&mut world, "KeyPublished");
        world.reached(1, "KeyPublished").expect("the key")
    };
    let quick = at(Timing::default());
    let slow = at(Timing {
        proving: Span { min: 30, max: 30 },
        ..Timing::default()
    });
    assert_eq!(quick, 121);
    assert!(slow > quick + 4 * 29, "{slow}");
}

#[test]
fn a_dkg_window_too_short_for_the_keys_fails_the_e3() {
    let mut world = world(Setup {
        terms: Terms {
            dkg: 10,
            ..Terms::default()
        },
        ..Setup::default()
    });
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Failed));
    assert!(world.reached(1, "KeyPublished").is_none());
}

#[test]
fn a_draining_operator_submits_no_ticket() {
    let mut world = world(Setup::default());
    world.set_draining(4, true).expect("op 4 runs");
    stage(&mut world, "CommitteeFinalized");
    assert!(!world.tickets(1).contains(&4));
    assert!(!world.committee(1).expect("a committee").contains(&4));
}

#[test]
fn an_operator_without_tickets_takes_no_seat_in_later_e3s() {
    let mut world = world(Setup::default());
    until(&mut world, Until::Time { at: 10 });
    world.set_registry(4, Some(0), None).expect("op 4");
    until(&mut world, Until::Time { at: 20 });
    world.request(Terms::default()).expect("valid terms");
    until(
        &mut world,
        Until::Stage {
            e3: 2,
            stage: "CommitteeFinalized".into(),
        },
    );
    assert!(world.committee(1).expect("a committee").contains(&4));
    assert!(!world.tickets(2).contains(&4));
    assert!(!world.committee(2).expect("a committee").contains(&4));
    // The page reads the operator's balance from the chain's copy.
    let state = world.state(0);
    let op = state.operators.iter().find(|op| op.number == 4);
    assert_eq!(op.map(|op| (op.tickets, op.active)), Some((0, true)));
}

/// Where operator `number` is with E3 1, on its card's track.
fn track(world: &World, number: u64) -> Option<(u8, bool)> {
    let state = world.state(0);
    let op = state.operators.into_iter().find(|op| op.number == number)?;
    let mine = op.e3s.into_iter().find(|mine| mine.e3 == 1)?;
    mine.progress
        .map(|progress| (progress.step, progress.failed))
}

#[test]
fn each_member_moves_along_its_track() {
    let mut world = world(Setup::default());
    until(&mut world, Until::Time { at: 5 });
    assert_eq!(track(&world, 4), Some((0, false)));
    stage(&mut world, "CommitteeFinalized");
    let aggregator = party(&world, 0);
    let roster = Until::Step {
        input: "Roster".into(),
        source: Some("announced".into()),
    };
    until(&mut world, roster);
    let dkg = track(&world, aggregator).expect("a member holds the E3");
    assert!((1..=4).contains(&dkg.0), "{dkg:?}");
    stage(&mut world, "CiphertextReady");
    assert_eq!(track(&world, aggregator), Some((5, false)));
    // The operator the lottery left out holds nothing for the E3 any more.
    assert_eq!(track(&world, 2), None);
    ended(&mut world);
    assert_eq!(track(&world, aggregator), None);
}

#[test]
fn a_run_stops_at_the_first_step_of_a_kind() {
    let mut world = world(Setup::default());
    let roster = Until::Step {
        input: "Roster".into(),
        source: Some("announced".into()),
    };
    until(&mut world, roster);
    let last = world
        .events()
        .iter()
        .rev()
        .find_map(|event| match &event.body {
            Body::Step(step) => Some(format!("{} {}", step.input.kind, step.input.name)),
            _ => None,
        });
    assert_eq!(last.as_deref(), Some("announced Roster"));
}

#[test]
fn every_event_tells_what_happened() {
    let mut world = world(Setup::default());
    ended(&mut world);
    assert!(world.events().iter().all(|event| !event.summary.is_empty()));
    // The aggregator's step at 111, as Appendix E tells it.
    let aggregator = world
        .events()
        .iter()
        .find(|event| {
            event.lane == 4
                && event.at == 111
                && matches!(&event.body, Body::Step(step) if step.input.name == "Ready")
        })
        .expect("op 4's Ready at 111");
    assert!(
        aggregator.summary.contains("proposed the roster"),
        "{}",
        aggregator.summary
    );
}

#[test]
fn a_recipe_replays_to_the_same_world() {
    let mut world = world(Setup::default());
    world.make(Move::Steps { count: 3 }).expect("steps");
    // The tickets are in by 50, and nothing is due until the ticket deadline: the clock still
    // moves to 50, which a recipe keeps as a wait.
    until(&mut world, Until::Time { at: 50 });
    stage(&mut world, "CommitteeFinalized");
    world.make(Move::Steps { count: 3 }).expect("steps");
    world.make(Move::Crash { operator: 4 }).expect("a crash");
    let cut = Network {
        links: vec![Link {
            operator: 1,
            cut: true,
            ..Link::default()
        }],
        ..Network::default()
    };
    world.make(Move::Network { network: cut }).expect("a split");
    let state = world.state(0);
    let item = state
        .flights
        .iter()
        .find(|flight| flight.actions.contains(&"delay"))
        .map(|flight| flight.id)
        .expect("something to delay");
    drop(state);
    let delay = Move::Act {
        item,
        action: "delay".into(),
        secs: 60,
    };
    world.make(delay).expect("a delay");
    let requested = world.make(Move::Request {
        terms: Terms::default(),
    });
    assert_eq!(requested.expect("a request").requested, Some(2));
    stage(&mut world, "KeyPublished");
    world.make(Move::Steps { count: 300 }).expect("steps");

    // As a link carries it: through JSON.
    let json = serde_json::to_string(&world.recipe()).expect("the recipe serializes");
    let recipe: Recipe = serde_json::from_str(&json).expect("the recipe parses");
    assert!(recipe.moves.contains(&Move::Wait { at: 50 }));
    let replayed = World::replay(&recipe, 1).expect("the recipe replays");
    let state = |world: &World| serde_json::to_string(&world.state(0)).expect("the state");
    assert_eq!(state(&replayed), state(&world));
    assert_eq!(replayed.recipe(), world.recipe());
}

#[test]
fn a_recipe_with_a_bad_change_names_it() {
    let mut recipe = world(Setup::default()).recipe();
    recipe.moves = vec![Move::Steps { count: 5 }, Move::Crash { operator: 9 }];
    let error = World::replay(&recipe, 1)
        .err()
        .expect("op 9 does not exist");
    assert_eq!(
        error,
        "this run cannot be rebuilt: change 2 of 2: there is no operator 9"
    );
}

/// Delivers one thing at a time until `found` finds what a test waits for. Each step must deliver
/// something: a world that runs dry fails the test, as one that takes too long does.
fn step_until<T>(world: &mut World, what: &str, mut found: impl FnMut(&World) -> Option<T>) -> T {
    for _ in 0..5_000 {
        if let Some(found) = found(world) {
            return found;
        }
        let made = world.make(Move::Steps { count: 1 }).expect("a step");
        let delivered = made.ran.map_or(0, |ran| ran.steps);
        assert_eq!(delivered, 1, "the world ran dry before {what}");
    }
    panic!("no {what} after 5,000 steps");
}

/// The first item in flight whose actions `wanted` picks, stepping until there is one.
fn in_flight(world: &mut World, wanted: impl Fn(&[&str]) -> bool) -> u64 {
    step_until(world, "item of the kind in flight", |world| {
        let state = world.state(0);
        let found = state.flights.iter().find(|f| wanted(&f.actions));
        found.map(|f| f.id)
    })
}

#[test]
fn a_fetch_fails_once() {
    let mut world = world(Setup::default());
    let fetch = in_flight(&mut world, |actions| actions.contains(&"fail"));
    world.act(fetch, "fail", 0).expect("a fetch fails");
    let actions = world
        .state(0)
        .flights
        .iter()
        .find(|flight| flight.id == fetch)
        .map(|flight| flight.actions.clone())
        .expect("the failure is still in flight, for the node to take");
    assert!(!actions.contains(&"fail"));
    let again = world
        .act(fetch, "fail", 0)
        .expect_err("it has failed already");
    assert!(again.contains("does not apply"), "{again}");
}

#[test]
fn a_ciphertext_after_the_compute_deadline_is_refused_and_the_e3_fails() {
    // The requester computes a second longer than the hour in which its ciphertext is due.
    let terms = Terms {
        compute: Some(3_601),
        compute_window: 3_600,
        ..Terms::default()
    };
    let mut world = world(Setup {
        terms,
        ..Setup::default()
    });
    ended(&mut world);
    let publication = world
        .events()
        .iter()
        .find_map(|event| match &event.body {
            Body::Tx(tx) if tx.name == "PublishCiphertext" => Some(tx),
            _ => None,
        })
        .expect("the requester published");
    assert!(!publication.accepted);
    assert_eq!(publication.reason, Some("after the compute deadline"));
    assert_eq!(world.reached(1, "CiphertextReady"), None);
    assert_eq!(world.stage(1), Some(Stage::Failed));
}

#[test]
fn the_next_fact_is_one_of_the_e3_s_own() {
    let mut world = world(Setup::default());
    stage(&mut world, "CommitteeFinalized");
    for _ in 0..2 {
        world
            .make(Move::Request {
                terms: Terms::default(),
            })
            .expect("another E3");
    }
    let start = world.events().len();
    until(&mut world, Until::Fact { e3: 3 });
    let facts: Vec<u64> = world.events()[start..]
        .iter()
        .filter(|event| matches!(&event.body, Body::Tx(tx) if !tx.facts.is_empty()))
        .filter_map(|event| event.e3)
        .collect();
    assert_eq!(facts.last(), Some(&3), "{facts:?}");
    assert!(facts.contains(&2), "E3 2's fact came first: {facts:?}");
}

#[test]
fn a_replay_refuses_what_its_world_cannot_do() {
    let mut recipe = world(Setup::default()).recipe();
    // The world runs dry long before: the run it records went less far.
    recipe.moves = vec![Move::Steps { count: 900_000 }];
    let error = World::replay(&recipe, 1)
        .err()
        .expect("more than the world delivers");
    assert!(error.contains("stopped before"), "{error}");
    // Counts that add up past the budget, or past what a number holds.
    recipe.moves = vec![Move::Steps { count: usize::MAX }, Move::Steps { count: 2 }];
    let error = World::replay(&recipe, 1)
        .err()
        .expect("too many deliveries");
    assert!(error.contains("at most"), "{error}");
    // A time past where the clock can go.
    recipe.moves = vec![Move::Wait { at: UnixSecs::MAX }];
    let error = World::replay(&recipe, 1).err().expect("too late");
    assert!(error.contains("the clock goes up to"), "{error}");
}

#[test]
fn a_wait_delivers_no_more_than_its_limit() {
    let mut world = world(Setup::default());
    let ran = world
        .run_within(&Until::Time { at: 1_000 }, 3)
        .expect("a wait");
    assert_eq!((ran.steps, ran.reached), (3, false));
}

/// The call named `name` that the chain saw, as it took it or refused it.
fn call<'a>(world: &'a World, name: &str) -> &'a TxView {
    world
        .events()
        .iter()
        .find_map(|event| match &event.body {
            Body::Tx(tx) if tx.name == name => Some(tx),
            _ => None,
        })
        .unwrap_or_else(|| panic!("no {name} call"))
}

/// The call named `name` in flight, stepping until there is one.
fn call_in_flight(world: &mut World, name: &str) -> u64 {
    step_until(world, &format!("{name} call in flight"), |world| {
        let state = world.state(0);
        let call = state
            .flights
            .iter()
            .find(|f| f.kind == "tx" && f.name == name);
        call.map(|flight| flight.id)
    })
}

/// Steps until the item `item` has landed.
fn landed(world: &mut World, item: u64) {
    step_until(world, "the item landing", |world| {
        let state = world.state(0);
        (!state.flights.iter().any(|flight| flight.id == item)).then_some(())
    });
}

#[test]
fn a_key_that_lands_after_the_dkg_deadline_is_refused() {
    // The key is on its way at 120, due at 121. A 100 s DKG window ends at 200: delayed by 80 s,
    // the key lands at 201, before any node can mark the E3 failed.
    let terms = Terms {
        dkg: 100,
        ..Terms::default()
    };
    let mut world = world(Setup {
        terms,
        ..Setup::default()
    });
    let key = call_in_flight(&mut world, "PublishCommittee");
    world.act(key, "delay", 80).expect("a delay");
    ended(&mut world);
    let landed = world
        .events()
        .iter()
        .find_map(|event| match &event.body {
            Body::Tx(tx) if event.item == Some(key) => Some(tx),
            _ => None,
        })
        .expect("the key landed");
    assert!(!landed.accepted);
    assert_eq!(landed.reason, Some("after the DKG deadline"));
    assert_eq!(world.reached(1, "KeyPublished"), None);
    assert_eq!(world.stage(1), Some(Stage::Failed));
}

#[test]
fn a_plaintext_that_lands_after_the_decryption_deadline_is_refused() {
    // The plaintext is due at 428. A 10 s decryption window from the ciphertext at 421 ends at
    // 431: delayed by 4 s, the plaintext lands at 432, before any node can mark the E3 failed.
    let terms = Terms {
        decryption_window: 10,
        ..Terms::default()
    };
    let mut world = world(Setup {
        terms,
        ..Setup::default()
    });
    let plaintext = call_in_flight(&mut world, "PublishPlaintext");
    world.act(plaintext, "delay", 4).expect("a delay");
    ended(&mut world);
    let publication = call(&world, "PublishPlaintext");
    assert!(!publication.accepted);
    assert_eq!(publication.reason, Some("after the decryption deadline"));
    assert_eq!(world.stage(1), Some(Stage::Failed));
}

#[test]
fn an_e3_has_not_ended_while_a_node_has_yet_to_read_it() {
    let mut world = world(Setup::default());
    // Op 2 reads the chain a day late: the others are done with E3 1 long before it sees it.
    world
        .make(Move::Lag {
            operator: 2,
            secs: 86_400,
        })
        .expect("a lag");
    ended(&mut world);
    assert!(world.state(0).now > 86_400);
}

#[test]
fn gossip_in_flight_across_a_new_split_is_lost() {
    let mut world = world(Setup::default());
    let (item, to) = step_until(&mut world, "gossip in flight", |world| {
        let state = world.state(0);
        let gossip = state.flights.iter().find(|flight| flight.kind == "gossip");
        gossip.map(|flight| (flight.id, flight.lane))
    });
    // Cut its recipient off before it lands.
    let split = Network {
        links: vec![Link {
            operator: to,
            cut: true,
            ..Link::default()
        }],
        ..Network::default()
    };
    world
        .make(Move::Network { network: split })
        .expect("a split");
    landed(&mut world, item);
    let landed = world
        .events()
        .iter()
        .find(|event| event.item == Some(item))
        .expect("it landed");
    assert!(
        matches!(&landed.body, Body::Lost { reason, .. } if reason.contains("split")),
        "{:?}",
        landed.summary
    );
}

#[test]
fn a_delayed_timer_keeps_its_time_while_its_deadline_holds() {
    let mut world = world(Setup::default());
    stage(&mut world, "Requested");
    let timer = |world: &World| {
        let state = world.state(0);
        let tick = state
            .flights
            .iter()
            .find(|f| f.kind == "tick" && f.lane == 4);
        tick.map(|flight| (flight.id, flight.due))
    };
    let (tick, due) = step_until(&mut world, "op 4's timer", &timer);
    world.act(tick, "delay", 60).expect("a delay");
    // Op 4's drain setting reaches it, and leaves its deadline as it was.
    world
        .make(Move::Drain {
            operator: 4,
            on: true,
        })
        .expect("a drain");
    let setting = |world: &World| {
        let state = world.state(0);
        state
            .flights
            .iter()
            .any(|f| f.kind == "setting" && f.lane == 4)
    };
    step_until(&mut world, "op 4's drain setting landing", |world| {
        (!setting(world)).then_some(())
    });
    assert_eq!(timer(&world).map(|(_, due)| due), Some(due + 60));
}

#[test]
fn a_run_records_no_more_than_a_replay_takes() {
    let mut world = world(Setup::default());
    for secs in 0..10_000 {
        world
            .make(Move::Lag {
                operator: 1,
                secs: secs % 2,
            })
            .expect("a change");
    }
    let full = world.make(Move::Lag {
        operator: 1,
        secs: 5,
    });
    let Err(error) = full else {
        panic!("the recipe is full");
    };
    assert!(error.contains("at most 10000 changes"), "{error}");
    assert!(World::replay(&world.recipe(), 1).is_ok());
}

#[test]
fn a_setup_names_each_link_once_and_holds_its_seed_exactly() {
    let twice = Network {
        links: vec![
            Link {
                operator: 1,
                latency: 5,
                ..Link::default()
            },
            Link {
                operator: 1,
                cut: true,
                ..Link::default()
            },
        ],
        ..Network::default()
    };
    let error = twice.check(4).expect_err("two links for op 1");
    assert!(error.contains("more than one link"), "{error}");
    let seed = Setup {
        seed: 1 << 53,
        ..Setup::default()
    };
    assert!(seed.check().is_err());
}

#[test]
fn an_e3_has_not_ended_while_a_node_that_is_down_has_yet_to_read_it() {
    let mut world = world(Setup::default());
    // Op 2 is down before the request lands, and takes no seat: it reads the request as it starts.
    world
        .make(Move::Down { operator: 2 })
        .expect("op 2 goes down");
    let ran = world.run(&Until::Ended { e3: 1 }).expect("a valid wait");
    assert!(!ran.reached, "the E3 ended while op 2 had yet to read it");
    assert_eq!(world.stage(1), Some(Stage::Complete));
    world.make(Move::Up { operator: 2 }).expect("op 2 starts");
    ended(&mut world);
}

#[test]
fn a_member_outside_the_roster_collects_shares_once_it_has_the_ciphertext() {
    let mut world = world(Setup::default());
    stage(&mut world, "KeyPublished");
    // Party 2 is outside the roster of two.
    let outside = party(&world, 2);
    let label = |world: &World| {
        let state = world.state(0);
        let op = state.operators.iter().find(|op| op.number == outside);
        let e3 = op.and_then(|op| op.e3s.iter().find(|e3| e3.e3 == 1));
        e3.and_then(|e3| e3.progress.as_ref())
            .map(|p| p.label.clone())
    };
    let fetch = |world: &World| {
        let state = world.state(0);
        let flight = state
            .flights
            .iter()
            .find(|f| f.kind == "ciphertext" && f.lane == outside);
        flight.map(|flight| flight.id)
    };
    // Its node reads the ciphertext's publication, and fetches its bytes: they are on their way.
    let item = step_until(&mut world, "the ciphertext's fetch", &fetch);
    assert_eq!(
        label(&world).as_deref(),
        Some("9 · waiting for the ciphertext")
    );
    landed(&mut world, item);
    assert_eq!(
        label(&world).as_deref(),
        Some("9 · no key: collecting shares")
    );
}

#[test]
fn a_full_committee_waits_its_dkg_window_for_a_mark_made_before_the_seed() {
    let mut world = world(Setup::default());
    // Op 4, first in turn, reads the chain 98 s late: it marks the E3 failed at the ticket
    // deadline, before it reads the seed, while the others' N tickets are in.
    world
        .make(Move::Lag {
            operator: 4,
            secs: 98,
        })
        .expect("a lag");
    stage(&mut world, "CommitteeFinalized");
    let mark = call(&world, "MarkFailed");
    assert!(!mark.accepted);
    assert_eq!(mark.reason, Some("the stage's deadline has not passed"));
    ended(&mut world);
    assert_eq!(world.stage(1), Some(Stage::Complete));
}

/// A proposal to slash `accused`, with the H votes of a Minimum committee, whose window ends at
/// `deadline`.
fn slash(accused: Address, deadline: UnixSecs) -> Transaction {
    let vote = |voter: u64| SignedVote {
        vote: Vote {
            e3: e3(1),
            accusation_id: B256::ZERO,
            voter: address(voter),
            data_hash: B256::ZERO,
            issued_at: 110,
            deadline,
        },
        signature: Bytes::new(),
    };
    Transaction::ProposeSlash {
        manager: Address::ZERO,
        accused,
        proof_type: ProofType::C0PkBfv,
        proof: proof(1),
        votes: vec![vote(1), vote(2)],
    }
}

#[test]
fn a_slash_counts_its_votes_until_their_deadline_and_not_after() {
    for (at, refusal) in [(3_710, None), (3_711, Some("after the votes' deadline"))] {
        let mut contracts = Contracts::default();
        contracts.request(e3(1), Terms::default(), 1);
        let landed = contracts.execute(address(4), e3(1), &slash(address(3), 3_710), at);
        assert_eq!(landed.err(), refusal, "landing at {at}");
    }
}

#[test]
fn a_slash_after_the_release_is_refused() {
    let mut contracts = Contracts::default();
    contracts.request(e3(1), Terms::default(), 1);
    contracts.release(e3(1)).expect("a release");
    let landed = contracts.execute(address(4), e3(1), &slash(address(3), 3_710), 200);
    assert_eq!(landed.err(), Some("already released"));
}

#[test]
fn a_run_at_its_delivery_limit_can_still_move_the_clock() {
    let mut world = world(Setup::default());
    until(&mut world, Until::Idle);
    world.delivered_already(1_000_000);
    // Nothing is in flight: the clock moves, and nothing needs delivering.
    let at = world.state(0).now + 60;
    let ran = world.run(&Until::Time { at }).expect("a wait");
    assert!(ran.reached);
    assert_eq!(ran.steps, 0);
    assert_eq!(world.state(0).now, at);
    // A run that needs a delivery says why it cannot have one.
    world
        .make(Move::Request {
            terms: Terms::default(),
        })
        .expect("a request");
    let Err(error) = world.make(Move::Steps { count: 1 }) else {
        panic!("a delivery past the limit");
    };
    assert!(error.contains("at most 1000000 things"), "{error}");
}

