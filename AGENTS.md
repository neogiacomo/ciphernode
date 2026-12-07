# Notes for agents

## Keep the docs in step with the code

A code change is done when everything that explains the code agrees with it:

- **The book** (`docs/book/`). Update the text that describes the changed behavior, names and
  numbers. Its code links name a line, such as `../../crates/protocol/src/node.rs#L1052`. When code
  moves, move those line numbers with it.
- **Concepts and crates.** The explorer's concepts, their links, and each crate's role and chapter
  are in `docs/explorer/guide.js`. A crate's description comes from its `Cargo.toml`; the crate
  table is in `README.md`.
- **The playground** (`playground/` and its README), where the change affects what it runs or shows.
  Its page runs in two modes, which `data-world` on its `<html>` names: `server` when
  `e3-playground` serves it, and `browser` on the published site, where a worker runs the crate
  built to WebAssembly (`playground/src/wasm.rs`). Keep the page's paths relative, and keep what the
  crate builds in free of what does not build for `wasm32-unknown-unknown`. `python3 docs/site.py`
  builds the site, and CI builds it for every pull request.

Then run `python3 docs/explorer/generate.py`. It refreshes the explorer's crate graph, its copy of
the book, and the code the book shows beside its links. It fails and lists each book link whose line
no longer names its symbol or is not in its file, or whose playground scenario (`#scenario/<id>`,
defined in `playground/web/app.js`) no longer exists. Scenario links go to the published playground,
`https://theinterfold.github.io/ciphernode/playground/`, which the explorer swaps for the one beside
it. It also lists each link to a page or a section of the book that the book no longer has: from the
book itself, from the playground (`link(...)` in `playground/src/view.rs`, `BOOK` in
`playground/web/app.js`) and from `guide.js`. So a reworded heading needs its links updated with it.
And it lists two reference labels on one page that differ only in case, which Markdown takes for
one. CI runs it with `--check`.
