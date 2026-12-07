// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! A run as a recipe: the setup it started from, then every move since, in order. The world is
//! deterministic, so the same playground replays a recipe to the same world, at the same moment.
//! That is how a run is shared.

use super::{Ran, Until, World, MAX_RUN};
use crate::settings::{Network, Setup, Terms, Timing};
use e3_protocol::UnixSecs;
use serde::{Deserialize, Serialize};

/// The playground that records a recipe. Another version may replay it to a different world.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// The most a recipe may ask of a replay, and so the most a run may record. A Small committee's
/// whole E3 is about 8,000 steps.
const MAX_MOVES: usize = 10_000;
pub(super) const MAX_STEPS: usize = 1_000_000;
/// The most a recipe's moves may take as JSON. A run's file, and its link once inflated, then stay
/// well within what the server reads, 16 MiB, and what a page inflates, 8 MiB. Ten thousand
/// changes of a network with a link for each of 24 operators would take about 19 MB.
const MAX_BYTES: usize = 4 << 20;
/// The most a step or a wait takes in a recipe's JSON, with its comma.
const RUN_BYTES: usize = 40;

/// One change to a world after its setup.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Move {
    /// Deliver the next `count` things in flight, as Step, Play and Run to do.
    Steps {
        count: usize,
    },
    /// Deliver everything due until `at`, and let the clock reach it.
    Wait {
        at: UnixSecs,
    },
    Request {
        terms: Terms,
    },
    Crash {
        operator: u64,
    },
    Down {
        operator: u64,
    },
    Up {
        operator: u64,
    },
    Stall {
        operator: u64,
        on: bool,
    },
    Cheat {
        operator: u64,
        on: bool,
    },
    Lag {
        operator: u64,
        secs: UnixSecs,
    },
    Drain {
        operator: u64,
        on: bool,
    },
    Registry {
        operator: u64,
        #[serde(default)]
        tickets: Option<u64>,
        #[serde(default)]
        active: Option<bool>,
    },
    Network {
        network: Network,
    },
    Timing {
        timing: Timing,
    },
    Act {
        item: u64,
        action: String,
        #[serde(default)]
        secs: UnixSecs,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Recipe {
    /// The playground that recorded it.
    pub version: String,
    pub setup: Setup,
    pub moves: Vec<Move>,
}

/// What a move did, for the page.
#[derive(Debug, Default)]
pub struct Made {
    pub ran: Option<Ran>,
    /// The E3 a request asked for.
    pub requested: Option<u64>,
}

impl World {
    /// The recipe of this world so far.
    pub fn recipe(&self) -> Recipe {
        Recipe {
            version: VERSION.into(),
            setup: self.setup.clone(),
            moves: self.moves.clone(),
        }
    }

    /// Whether the recipe has room for one more change, of `size` bytes, or for a run.
    pub(super) fn room(&self, size: usize) -> Result<(), String> {
        let full = |what: String| Err(format!("{what}: save or share it, then start over"));
        if self.moves.len() >= MAX_MOVES {
            return full(format!("a run holds at most {MAX_MOVES} changes"));
        }
        if self.recorded + size.max(RUN_BYTES) > MAX_BYTES {
            return full(format!(
                "a run's changes take at most {} MiB",
                MAX_BYTES >> 20
            ));
        }
        Ok(())
    }

    /// Makes a move, and records it in the world's recipe.
    pub fn make(&mut self, change: Move) -> Result<Made, String> {
        // What the change takes in the recipe, with its comma. A run records itself.
        let size = match &change {
            Move::Steps { .. } | Move::Wait { .. } => 0,
            _ => serde_json::to_string(&change).map_or(0, |json| json.len()) + 1,
        };
        self.room(size)?;
        let mut made = Made::default();
        match &change {
            // A run records what it delivered itself.
            Move::Steps { count } => {
                made.ran = Some(self.steps(*count)?);
                return Ok(made);
            }
            Move::Wait { at } => {
                made.ran = Some(self.run(&Until::Time { at: *at })?);
                return Ok(made);
            }
            Move::Request { terms } => made.requested = Some(self.request(*terms)?),
            Move::Crash { operator } => self.crash(*operator)?,
            Move::Down { operator } => self.set_online(*operator, false)?,
            Move::Up { operator } => self.set_online(*operator, true)?,
            Move::Stall { operator, on } => self.set_stalled(*operator, *on)?,
            Move::Cheat { operator, on } => self.set_faulty(*operator, *on)?,
            Move::Lag { operator, secs } => self.set_lag(*operator, *secs)?,
            Move::Drain { operator, on } => self.set_draining(*operator, *on)?,
            Move::Registry {
                operator,
                tickets,
                active,
            } => self.set_registry(*operator, *tickets, *active)?,
            Move::Network { network } => self.set_network(network.clone())?,
            Move::Timing { timing } => self.set_timing(*timing)?,
            Move::Act { item, action, secs } => self.act(*item, action, *secs)?,
        }
        self.recorded += size;
        self.moves.push(change);
        Ok(made)
    }

    /// Delivers the next `count` things, a run's worth at a time.
    fn steps(&mut self, count: usize) -> Result<Ran, String> {
        let mut ran = Ran {
            steps: 0,
            reached: true,
        };
        while ran.steps < count {
            let chunk = (count - ran.steps).min(MAX_RUN);
            let delivered = self.run(&Until::Steps { count: chunk })?.steps;
            ran.steps += delivered;
            if delivered < chunk {
                ran.reached = false;
                break;
            }
        }
        Ok(ran)
    }

    /// Records what a run did: steps join the steps before them, and a run to a time that the
    /// clock reached is a wait, which a replay repeats the same way.
    pub(super) fn record_run(&mut self, until: &Until, ran: &Ran, before: UnixSecs) {
        self.delivered += ran.steps;
        if let Until::Time { at } = until {
            if ran.reached && (ran.steps > 0 || *at > before) {
                self.recorded += RUN_BYTES;
                self.moves.push(Move::Wait { at: *at });
                return;
            }
        }
        if ran.steps == 0 {
            return;
        }
        match self.moves.last_mut() {
            Some(Move::Steps { count }) => *count += ran.steps,
            _ => {
                self.recorded += RUN_BYTES;
                self.moves.push(Move::Steps { count: ran.steps });
            }
        }
    }

    /// The world a recipe makes, as run `run`.
    pub fn replay(recipe: &Recipe, run: u64) -> Result<World, String> {
        recipe.setup.check()?;
        if recipe.moves.len() > MAX_MOVES {
            return Err(format!("a run holds at most {MAX_MOVES} changes"));
        }
        let too_many = || format!("a run delivers at most {MAX_STEPS} things");
        let steps = recipe
            .moves
            .iter()
            .try_fold(0usize, |sum, change| match change {
                Move::Steps { count } => sum.checked_add(*count).filter(|sum| *sum <= MAX_STEPS),
                _ => Some(sum),
            });
        steps.ok_or_else(too_many)?;
        let mut world = World::new(recipe.setup.clone(), run);
        let total = recipe.moves.len();
        let failed = |index: usize, error: String| {
            format!(
                "this run cannot be rebuilt: change {} of {total}: {error}",
                index + 1
            )
        };
        // Steps and waits draw on one budget, and neither delivers past what is left of it.
        let mut left = MAX_STEPS;
        for (index, change) in recipe.moves.iter().enumerate() {
            let ran = match change {
                Move::Steps { count } if *count > left => return Err(too_many()),
                Move::Wait { at } => {
                    let limit = left.min(MAX_RUN);
                    let ran = world
                        .run_within(&Until::Time { at: *at }, limit)
                        .map_err(|error| failed(index, error))?;
                    if !ran.reached && ran.steps == limit && limit < MAX_RUN {
                        return Err(too_many());
                    }
                    Some(ran)
                }
                _ => {
                    let made = world.make(change.clone());
                    made.map_err(|error| failed(index, error))?.ran
                }
            };
            if let Some(ran) = ran {
                // A recipe records what each run delivered, so here each one gets as far.
                if !ran.reached {
                    let error = "it stopped before it got as far as the run did".to_owned();
                    return Err(failed(index, error));
                }
                left = left.checked_sub(ran.steps).ok_or_else(too_many)?;
            }
        }
        Ok(world)
    }
}
