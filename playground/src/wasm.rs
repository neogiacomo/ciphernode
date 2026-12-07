// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! The world in the browser. The published site has no server: each page starts a worker that
//! runs a world of its own, built from this crate, and asks it what the page would ask the server.
//! Two pages, or two people, never share one.

use crate::{api, settings::Setup, world::World};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Playground {
    world: World,
}

impl Default for Playground {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
impl Playground {
    /// A new world, as the server starts with.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            world: World::new(Setup::default(), 1),
        }
    }

    /// What the server would answer: `url` is the page's request, as `api/state?since=0&run=1`.
    pub fn answer(&mut self, method: &str, url: &str, body: &str) -> Answer {
        let (path, query) = url.split_once('?').unwrap_or((url, ""));
        let path = format!("/{}", path.trim_start_matches('/'));
        let answer = api::answer(&mut self.world, method, &path, query, body.as_bytes());
        Answer {
            status: answer.status,
            body: String::from_utf8(answer.body).expect("JSON is UTF-8"),
        }
    }
}

/// An answer, which the worker posts back to the page.
#[wasm_bindgen]
pub struct Answer {
    status: u16,
    body: String,
}

#[wasm_bindgen]
impl Answer {
    #[wasm_bindgen(getter)]
    pub fn status(&self) -> u16 {
        self.status
    }

    #[wasm_bindgen(getter)]
    pub fn body(&self) -> String {
        self.body.clone()
    }
}
