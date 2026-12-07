// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! The ciphernode playground: a committee of simulated operators, each running the v2 node's
//! machine and engine, drawn and steered in the browser. On a desktop the world runs in the server
//! that `e3-playground` starts. On the published site each page runs its own, built to
//! WebAssembly.

mod api;
mod contracts;
#[cfg(not(target_arch = "wasm32"))]
mod server;
mod settings;
mod view;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod world;

#[cfg(test)]
mod tests;

#[cfg(not(target_arch = "wasm32"))]
pub use server::serve;
pub use settings::Setup;
pub use world::World;
