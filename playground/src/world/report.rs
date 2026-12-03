// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! What the browser sees of the world: one event for each row it draws, the state of each lane
//! and of the chain, and what is in flight.

use super::{
    input_e3, key_name, Call, Flight, Item, Network, Operator, Party, Setup, Slot, What, World,
};
use crate::view::{self, e3_number, Label, Link};
use alloy_primitives::Address;
use e3_engine::{EffectKey, Store};
use e3_protocol::{
    node::{Effect, Node},
    E3Id, Machine, UnixSecs,
};
use serde::Serialize;

/// One thing that happened, as the browser draws it: a row in one lane.
#[derive(Clone, Debug, Serialize)]
pub struct Event {
    pub id: u64,
    pub at: UnixSecs,
    /// 0 is the chain; n is operator n.
    pub lane: u64,
    pub e3: Option<u64>,
    /// The event whose step sent what this one delivers.
    pub cause: Option<u64>,
    /// The item in flight this event delivered.
    pub item: Option<u64>,
    pub sent: Option<UnixSecs>,
    /// Part of the registry's setup at time 0.
    pub setup: bool,
    #[serde(flatten)]
    pub body: Body,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Body {
    /// The node applied an input: one engine step.
    Step(Box<StepView>),
    /// The node's admission dropped an announcement before the journal.
    Refused {
        input: Label,
        verdict: String,
    },
    /// A message that reached no running node.
    Lost {
        input: Label,
        reason: String,
    },
    /// A call reached the contracts.
    Tx(TxView),
    Restart(RestartView),
    /// The reader caught up after a start: the outbox's recovered effects run or end.
    CaughtUp {
        owed: Vec<EffectView>,
        over: Vec<EffectView>,
    },
    Offline {
        abandoned: Vec<String>,
    },
    Note {
        text: String,
    },
}

#[derive(Clone, Debug, Serialize)]
pub struct StepView {
    /// The step's number in the node's journal.
    pub seq: u64,
    pub input: Label,
    /// The outbox entry this input answers, which ends in the same commit.
    pub answers: Option<String>,
    /// What admission decided, for an announcement.
    pub admission: Option<String>,
    /// The effects of the deadlines that had passed, which every step applies first.
    pub deadlines: Vec<EffectView>,
    /// The effects of the input itself.
    pub effects: Vec<EffectView>,
    /// Outbox entries the node no longer owes after this step, which the runtime stops.
    pub stopped: Vec<String>,
    pub snapshot: bool,
    /// Journal entries after the latest snapshot.
    pub since_snapshot: usize,
    pub outbox: Vec<OutboxEntry>,
    pub before: Option<String>,
    pub after: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct EffectView {
    pub key: String,
    #[serde(flatten)]
    pub label: Label,
    /// The items in flight it sent.
    pub items: Vec<u64>,
    /// The operators a gossip message did not reach.
    pub lost: Vec<u64>,
    /// `sent`: something is in flight for it; `done`: it finished at once; `held`: it waits in
    /// the outbox.
    pub status: &'static str,
}

#[derive(Clone, Debug, Serialize)]
pub struct OutboxEntry {
    pub key: String,
    pub kind: &'static str,
    pub name: String,
    pub detail: String,
    /// `running`, `held` by a stalled writer, or `recovered` and waiting for the catch-up.
    pub state: &'static str,
}

#[derive(Clone, Debug, Serialize)]
pub struct TxView {
    pub from: String,
    /// The operator that sent it, if one did.
    pub from_lane: Option<u64>,
    pub name: String,
    pub detail: String,
    pub link: Option<Link>,
    pub accepted: bool,
    pub reason: Option<&'static str>,
    pub facts: Vec<FactView>,
}

#[derive(Clone, Debug, Serialize)]
pub struct FactView {
    pub name: String,
    pub detail: String,
    pub link: Option<Link>,
    /// The reads it sent, one per operator.
    pub items: Vec<u64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct RestartView {
    pub why: &'static str,
    /// The step the snapshot was taken after.
    pub snapshot: Option<u64>,
    /// Journal entries replayed after it.
    pub replayed: usize,
    /// Whether the rebuilt state equals the state the node stopped in.
    pub matches: Option<bool>,
    pub pending: Vec<OutboxEntry>,
    /// Results in flight that died with the process; the outbox runs their effects again.
    pub abandoned: Vec<String>,
    /// Chain logs the reader reads again now.
    pub catch_up: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct FlightView {
    pub id: u64,
    pub due: UnixSecs,
    pub sent: UnixSecs,
    /// Where it goes: 0 is the chain.
    pub lane: u64,
    /// Where it comes from, if from a lane.
    pub from: Option<u64>,
    pub cause: Option<u64>,
    pub kind: &'static str,
    pub name: String,
    pub detail: String,
    pub e3: Option<u64>,
    pub actions: Vec<&'static str>,
}

#[derive(Clone, Debug, Serialize)]
pub struct OperatorView {
    pub number: u64,
    pub address: String,
    pub short: String,
    pub up: bool,
    pub recovering: bool,
    pub stalled: bool,
    pub faulty: bool,
    pub lag: UnixSecs,
    pub steps: usize,
    pub snapshot: Option<u64>,
    pub since_snapshot: usize,
    pub outbox: Vec<OutboxEntry>,
    pub next_deadline: Option<UnixSecs>,
    pub e3s: Vec<OperatorE3>,
}

#[derive(Clone, Debug, Serialize)]
pub struct OperatorE3 {
    pub e3: u64,
    pub phase: Option<String>,
    /// It held the E3, and has let it go.
    pub ended: bool,
    pub party: Option<usize>,
    pub roster: bool,
    pub expelled: bool,
    pub ticket: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct RequestView {
    pub e3: u64,
    pub size: String,
    pub n: usize,
    pub h: usize,
    pub t: usize,
    pub requested_at: UnixSecs,
    pub stage: String,
    pub stages: Vec<(String, UnixSecs)>,
    pub deadline: UnixSecs,
    pub committee: Vec<u64>,
    pub roster: Vec<u64>,
    pub expelled: Vec<u64>,
    pub tickets: Vec<u64>,
    pub key_by: Option<u64>,
    pub plaintext_by: Option<u64>,
    pub failed: Option<String>,
    pub settled: bool,
    pub released: bool,
    pub compute: Option<UnixSecs>,
    /// Operators that still hold the E3.
    pub holders: Vec<u64>,
}

#[derive(Serialize)]
pub struct State<'a> {
    pub run: u64,
    pub now: UnixSecs,
    pub next: Option<UnixSecs>,
    pub cursor: u64,
    pub setup: &'a Setup,
    pub network: Network,
    pub operators: Vec<OperatorView>,
    pub chain: Vec<RequestView>,
    pub flights: Vec<FlightView>,
    pub events: &'a [Event],
}

#[derive(Serialize)]
pub struct Inspection {
    pub operator: u64,
    pub seq: u64,
    pub e3: Option<u64>,
    /// The node's state for the E3 after the step, as `Debug` prints it.
    pub state: String,
}

impl World {
    pub fn state(&self, since: u64) -> State<'_> {
        let since = usize::try_from(since).unwrap_or(usize::MAX);
        State {
            run: self.run,
            now: self.now,
            next: self.next_due(),
            cursor: self.events.len() as u64,
            setup: &self.setup,
            network: self.network,
            operators: self
                .operators
                .iter()
                .map(|op| self.operator_view(op))
                .collect(),
            chain: self.request_views(),
            flights: self
                .queue
                .iter()
                .map(|(slot, item)| self.flight(slot, item))
                .collect(),
            events: self.events.get(since..).unwrap_or_default(),
        }
    }

    /// The node's state for the E3 of an event, rebuilt from its journal up to that step.
    pub fn inspect(&self, event: u64) -> Option<Inspection> {
        let (to, index) = *self.steps.get(&event)?;
        let operator = &self.operators[to];
        let mut node = Node::new(operator.address);
        for (now, input) in &operator.journal[..=index] {
            node.step(*now, input.clone());
        }
        let e3 = self.events[event as usize - 1].e3;
        let printed = match e3.map(e3_protocol::testing::e3) {
            Some(id) => match node.e3(&id) {
                Some(state) => format!("{state:#?}"),
                None => format!("The node holds no state for E3 {}.", e3_number(&id)),
            },
            None => format!("{node:#?}"),
        };
        Some(Inspection {
            operator: operator.number,
            seq: index as u64 + 1,
            e3,
            state: self.names.readable(&printed),
        })
    }

    pub(super) fn operator_view(&self, op: &Operator) -> OperatorView {
        let stored = op.store.read().expect("a memory store reads");
        let node = op.node().or(op.stopped_as.as_ref());
        let e3s = self
            .contracts
            .requests
            .values()
            .map(|request| {
                let phase = op.node().and_then(|node| view::phase(node, &request.e3));
                let party = request
                    .committee
                    .as_ref()
                    .and_then(|members| members.iter().position(|m| *m == op.address));
                OperatorE3 {
                    e3: e3_number(&request.e3),
                    ended: op.held_e3s.contains(&request.e3)
                        && node.is_some_and(|node| node.e3(&request.e3).is_none()),
                    phase,
                    party,
                    roster: request
                        .key
                        .as_ref()
                        .is_some_and(|key| key.roster.contains(&op.address)),
                    expelled: request.expelled.contains(&op.address),
                    ticket: request.tickets.contains_key(&op.address),
                }
            })
            .collect();
        OperatorView {
            number: op.number,
            address: format!("{}", op.address),
            short: view::short(&op.address),
            up: op.engine.is_some(),
            recovering: op.recovering.is_some(),
            stalled: op.stalled,
            faulty: op.faulty,
            lag: op.lag,
            steps: op.journal.len(),
            snapshot: stored.snapshot.as_ref().map(|(seq, _)| *seq),
            since_snapshot: stored.journal.len(),
            outbox: self.outbox(op),
            next_deadline: op.node().and_then(Machine::next_deadline),
            e3s,
        }
    }

    pub(super) fn outbox(&self, op: &Operator) -> Vec<OutboxEntry> {
        let stored = op.store.read().expect("a memory store reads");
        stored
            .outbox
            .iter()
            .filter_map(|(key, bytes)| {
                let effect: Effect = bincode::deserialize(bytes).ok()?;
                Some(self.outbox_entry(op, *key, &effect))
            })
            .collect()
    }

    pub(super) fn outbox_entry(
        &self,
        op: &Operator,
        key: EffectKey,
        effect: &Effect,
    ) -> OutboxEntry {
        let label = view::effect(effect, &self.names);
        let state = if op.held.iter().any(|(held, _)| *held == key) {
            "held"
        } else if op
            .recovering
            .as_ref()
            .is_some_and(|pending| pending.iter().any(|p| p.key == key))
        {
            "recovered"
        } else if op.engine.is_none() {
            "stopped"
        } else {
            "running"
        };
        OutboxEntry {
            key: key_name(key),
            kind: label.kind,
            name: label.name,
            detail: label.detail,
            state,
        }
    }

    pub(super) fn request_views(&self) -> Vec<RequestView> {
        let numbers = |addresses: &mut dyn Iterator<Item = &Address>| -> Vec<u64> {
            addresses.filter_map(|a| self.names.number(a)).collect()
        };
        self.contracts
            .requests
            .values()
            .map(|request| {
                let values = request.size().values();
                RequestView {
                    e3: e3_number(&request.e3),
                    size: format!("{:?}", request.size()),
                    n: values.n,
                    h: values.h,
                    t: values.threshold,
                    requested_at: request.requested_at,
                    stage: format!("{:?}", request.stage),
                    stages: request
                        .stages
                        .iter()
                        .map(|(stage, at)| (format!("{stage:?}"), *at))
                        .collect(),
                    deadline: request.timeout.0,
                    committee: request
                        .committee
                        .as_ref()
                        .map(|c| numbers(&mut c.iter()))
                        .unwrap_or_default(),
                    roster: request
                        .key
                        .as_ref()
                        .map(|key| numbers(&mut key.roster.iter()))
                        .unwrap_or_default(),
                    expelled: numbers(&mut request.expelled.iter()),
                    tickets: numbers(&mut request.tickets.keys()),
                    key_by: request.key.as_ref().and_then(|k| self.names.number(&k.by)),
                    plaintext_by: request
                        .plaintext
                        .as_ref()
                        .and_then(|p| self.names.number(&p.by)),
                    failed: request.failed.map(|reason| format!("{reason:?}")),
                    settled: request.settled,
                    released: request.released,
                    compute: request.compute,
                    holders: self.holders(&request.e3),
                }
            })
            .collect()
    }

    pub(super) fn flight(&self, slot: &Slot, item: &Item) -> FlightView {
        let lane_of = |to: &usize| self.operators[*to].number;
        let (lane, from, kind, name, detail, e3, actions): (
            u64,
            Option<u64>,
            &'static str,
            String,
            String,
            Option<E3Id>,
            Vec<&'static str>,
        ) = match &item.what {
            What::Input {
                to, input, flight, ..
            } => {
                let label = view::input(input, &self.names);
                let lane = lane_of(to);
                let (kind, from, actions) = match flight {
                    Flight::Chain => ("chain", Some(0), vec![]),
                    Flight::Gossip => (
                        "gossip",
                        label.from,
                        vec!["expedite", "delay", "duplicate", "drop"],
                    ),
                    Flight::Job => ("job", Some(lane), vec!["expedite", "delay"]),
                    Flight::Signature => ("signature", Some(lane), vec![]),
                    Flight::Blobs { .. } => {
                        ("blobs", label.from, vec!["expedite", "delay", "fail"])
                    }
                    Flight::Ciphertext => ("ciphertext", None, vec!["expedite", "delay"]),
                    Flight::Eligibility => ("eligibility", Some(0), vec!["expedite", "delay"]),
                };
                (
                    lane,
                    from,
                    kind,
                    label.name,
                    label.detail,
                    input_e3(input),
                    actions,
                )
            }
            What::Tick { to } => (
                lane_of(to),
                Some(lane_of(to)),
                "tick",
                "Tick".into(),
                "the machine's next deadline".into(),
                None,
                vec!["delay"],
            ),
            What::CaughtUp { to } => (
                lane_of(to),
                Some(0),
                "caught_up",
                "Caught up".into(),
                "the reader has read every confirmed log".into(),
                None,
                vec!["delay"],
            ),
            What::Tx { from, call } => {
                let (name, detail) = self.call_label(call);
                let from_lane = match from {
                    Party::Operator(index) => Some(lane_of(index)),
                    _ => None,
                };
                (
                    0,
                    from_lane,
                    "tx",
                    name,
                    format!("from {}: {detail}", self.party_name(*from)),
                    Some(call.e3()),
                    vec!["expedite", "delay", "drop"],
                )
            }
        };
        FlightView {
            id: item.id,
            due: slot.0,
            sent: item.sent,
            lane,
            from,
            cause: item.cause,
            kind,
            name,
            detail,
            e3: e3.as_ref().map(e3_number),
            actions,
        }
    }

    pub(super) fn party_name(&self, party: Party) -> String {
        match party {
            Party::Operator(index) => format!("op {}", self.operators[index].number),
            Party::Requester => "requester".into(),
            Party::Randomness => "randomness".into(),
            Party::Governance => "governance".into(),
        }
    }

    pub(super) fn call_label(&self, call: &Call) -> (String, String) {
        match call {
            Call::Operator(submission) => {
                let (name, detail, _) = view::transaction(&submission.transaction, &self.names);
                (name, detail)
            }
            Call::Request { e3, size, .. } => (
                "RequestE3".into(),
                format!("E3 {} with a {size:?} committee", e3_number(e3)),
            ),
            Call::Seed { e3 } => (
                "FulfillRandomness".into(),
                format!("the seed of E3 {}", e3_number(e3)),
            ),
            Call::Ciphertext { e3, .. } => (
                "PublishCiphertext".into(),
                format!("the output of E3 {}'s computation", e3_number(e3)),
            ),
            Call::Release { e3 } => (
                "ReleaseDependencies".into(),
                format!("close E3 {} in the slashing manager", e3_number(e3)),
            ),
        }
    }
}
