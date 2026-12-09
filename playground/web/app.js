"use strict";

// The playground's page. The world lives elsewhere; this page draws it and sends commands.
// Each column is a lane. Time runs down, including when two steps of the protocol overlap.
// Wires join individual deliveries, which keep their IDs when a heading hides their rows.
//
// The page's scripts share one scope: this one draws the lanes and holds the state,
// inspector.js fills the panel on the right, settings.js the settings drawer, tour.js the tour.

const $ = (id) => document.getElementById(id);

/// Where the world runs: "server" when e3-playground serves this page and holds the world, or
/// "browser" on the published site, where a worker in this page runs a world of its own.
const WORLD = document.documentElement.dataset.world ?? "server";

/// Asks the world what `fetch` would ask the server: `world("api/state?…")`. In the browser the
/// worker answers, from the same Rust, built to WebAssembly.
const world = WORLD === "browser" ? inPage() : (url, init) => fetch(url, init);

function inPage() {
  const worker = new Worker("worker.js", { type: "module" });
  const waiting = new Map();
  let asked = 0;
  let broken = null;
  worker.addEventListener("message", ({ data }) => {
    const reply = waiting.get(data.id);
    waiting.delete(data.id);
    const headers = { "Content-Type": "application/json" };
    reply?.resolve(new Response(data.body, { status: data.status, headers }));
  });
  // A world that cannot start, or that stopped, answers nothing more: what was asked, and what
  // is asked later, fails at once.
  worker.addEventListener("error", (event) => {
    event.preventDefault();
    broken = new Error(event.message || "the world in this page could not start");
    for (const reply of waiting.values()) reply.reject(broken);
    waiting.clear();
  });
  return (url, init = {}) =>
    new Promise((resolve, reject) => {
      if (broken) return reject(broken);
      const id = ++asked;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, method: init.method ?? "GET", url, body: init.body ?? "" });
    });
}

/// How many commands the world refused or did not answer. The tour checks its own got through.
let failures = 0;

/// What the page says when its world does not answer.
const SILENT =
  WORLD === "browser"
    ? "The world in this page stopped. Reload the page to start a new one."
    : "The playground does not answer. Is e3-playground still running?";
const GAP_H = 18;
const TIME_W = 66;
const MIN_LANE = 150;
const MAX_LANE = 250;
/// With more operators than this, lanes narrow down to `DENSE_LANE` to fit more on screen.
const DENSE_AFTER = 12;
const DENSE_LANE = 118;
/// Time jumps longer than this get a marker between rows.
const GAP_SECS = 60;
/// An E3's life on chain in four phases, each from one of its stages to the next. Complete is not
/// a phase: Decryption ends with the result published, and the E3's total is the four together.
const PHASES = [
  { name: "Selection", from: "Requested", to: "CommitteeFinalized", ends: "committee chosen" },
  { name: "Key generation", from: "CommitteeFinalized", to: "KeyPublished", ends: "key published" },
  {
    name: "Encrypted computation",
    from: "KeyPublished",
    to: "CiphertextReady",
    ends: "ciphertext published",
  },
  { name: "Decryption", from: "CiphertextReady", to: "Complete", ends: "result published" },
];
const PHASE_NAMES = PHASES.map((phase) => phase.name);

const PART_NAMES = {
  selection: "Selection",
  "dkg-1": "DKG 1 · Encryption keys",
  "dkg-2": "DKG 2 · Dealing shares",
  "dkg-3": "DKG 3 · Ready reports",
  "dkg-4": "DKG 4 · The roster",
  "dkg-5": "DKG 5 · Each member’s secret key share",
  "dkg-6": "DKG 6 · Shares of the public key",
  "dkg-7": "DKG 7 · Folding each member’s proofs into one",
  "dkg-8": "DKG 8 · The committee key",
  decryption: "Decryption",
  accusation: "Accusations",
  end: "Letting go",
};

/// Sections of the book that explain what the page shows, beside the ones the server sends with
/// each value.
const BOOK = {
  step: ["02-the-architecture", "a-machine-that-only-decides", "2 · A machine that only decides"],
  effects: ["02-the-architecture", "a-machine-that-only-decides", "2 · A machine that only decides"],
  commit: ["02-the-architecture", "write-it-down-then-act", "2 · Write it down, then act"],
  outbox: ["02-the-architecture", "write-it-down-then-act", "2 · Write it down, then act"],
  restart: ["02-the-architecture", "recovery-is-replay", "2 · Recovery is replay"],
  crash: ["02-the-architecture", "recovery-is-replay", "2 · Recovery is replay"],
  selection: ["03-the-protocol", "from-request-to-ticket", "3 · From request to ticket"],
  finalize: ["03-the-protocol", "after-the-ticket-deadline", "3 · After the ticket deadline"],
  draining: ["07-operating-and-testing", "upgrades", "7 · Upgrades"],
  registry: ["03-the-protocol", "the-nodes-copy-of-the-registry", "3 · The node's registry"],
  rule: ["06-the-network", "one-rule-decides-what-happens-to-a-message", "6 · One rule decides"],
  admission: ["06-the-network", "who-may-say-what", "6 · Who may say what"],
  hold: ["06-the-network", "the-hold", "6 · The hold"],
  fetching: ["06-the-network", "fetching-the-blobs", "6 · Fetching the blobs"],
  resend: ["06-the-network", "sending-again", "6 · Sending again"],
  dkg: ["03-the-protocol", "the-eight-steps", "3 · The eight steps"],
  keys: ["03-the-protocol", "1-encryption-key", "3 · DKG 1 · Encryption key"],
  shares: ["03-the-protocol", "2-shares", "3 · DKG 2 · Shares"],
  ready: ["03-the-protocol", "3-ready", "3 · DKG 3 · Ready"],
  roster: ["03-the-protocol", "4-the-roster", "3 · DKG 4 · The roster"],
  committeeKey: ["03-the-protocol", "8-the-committee-key", "3 · DKG 8 · The committee key"],
  failover: ["03-the-protocol", "failover", "3 · Failover"],
  decryption: ["03-the-protocol", "decryption", "3 · Decryption"],
  plaintext: ["03-the-protocol", "what-the-aggregator-checks", "3 · What the aggregator checks"],
  accusations: ["03-the-protocol", "from-a-fault-to-a-slash", "3 · From a fault to a slash"],
  owed: ["03-the-protocol", "how-long-an-effect-is-owed", "3 · How long an effect is owed"],
  turns: ["03-the-protocol", "duties-and-turns", "3 · Duties and turns"],
  leaving: ["03-the-protocol", "leaving", "3 · Leaving"],
  stages: ["01-the-problem", "the-life-of-an-e3", "1 · The life of an E3"],
  chain: [
    "05-the-blockchain",
    "the-chain-says-when-a-call-is-finished",
    "5 · The chain says when a call is finished",
  ],
  sim: ["07-operating-and-testing", "the-simulator", "7 · The simulator"],
  proving: ["04-the-cryptography", "proving-is-slow-and-large", "4 · Proving is slow and large"],
  clock: ["03-the-protocol", "the-clock", "3 · The clock"],
  fails: ["03-the-protocol", "when-the-chain-fails-an-e3", "3 · When the chain fails an E3"],
  voters: ["03-the-protocol", "the-voters", "3 · The voters"],
  expulsion: ["03-the-protocol", "expulsion", "3 · Expulsion"],
};

const LEGEND = [
  ["chain", "a chain log the node read"],
  ["tx", "a call that landed on chain; hollow when it logged nothing, red when refused"],
  ["announced", "a peer's message, as gossip announced it"],
  ["peer", "the same message, once its blobs are fetched"],
  ["job", "a job's result"],
  ["signed", "the operator key's signatures"],
  ["fetched", "the ciphertext's bytes, from the availability layer"],
  ["tick", "the node's timer, at its next deadline"],
  ["refused", "dropped by admission, before the journal"],
  ["lost", "lost on the way"],
  ["restart", "a restart: replay the journal, then catch up with the chain"],
];

const store = {
  run: null,
  cursor: 0,
  now: 0,
  next: null,
  setup: null,
  network: null,
  timing: null,
  operators: [],
  chain: [],
  flights: [],
  events: [],
  byId: new Map(),
  /// The event that delivered each item.
  consumer: new Map(),
  /// Each chain fact and the steps that read it, regardless of board folds or reader restarts.
  logs: new Map(),
};

const view = {
  focus: null,
  /// An E3 requested from the page and not on chain yet.
  awaiting: null,
  selected: null,
  tab: "step",
  rows: [],
  rowOf: new Map(),
  rowEls: new Map(),
  parts: new Map(),
  reads: new Map(),
  folded: new Set(),
  openReads: new Set(),
  height: 0,
  width: 0,
  laneW: 170,
  rowH: 0,
  /// The operators in lane order.
  order: [],
  lastTime: null,
  follow: true,
  playing: false,
  speed: 2,
  seenFlights: new Set(),
  selectedFlight: null,
  panelKey: null,
  inspection: null,
  /// The inspector's sections that are open.
  sections: new Set(),
  scenario: null,
  observations: [],
};

// ---- Small helpers ------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function svg(tag, className) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (className) node.setAttribute("class", className);
  return node;
}

function fmt(n) {
  return Number(n).toLocaleString("en-US");
}

function seconds(n) {
  if (n < 120) return `${fmt(n)} s`;
  if (n < 7200) return `${fmt(Math.round(n / 60))} min`;
  if (n < 172800) return `${fmt(Math.round(n / 360) / 10)} h`;
  return `${fmt(Math.round(n / 8640) / 10)} days`;
}

function book(link) {
  if (!link) return null;
  const [page, section, title] = Array.isArray(link) ? link : [link.page, link.section, link.title];
  const anchor = el("a", "book", title);
  anchor.href = `../explorer/#book/${page}/${section}`;
  // One tab for the book, which its scenario links can name this tab back from.
  anchor.target = "e3-book";
  return anchor;
}

function p(text, className) {
  return el("p", className, text);
}

function line(...parts) {
  const node = el("p");
  node.append(...parts.filter((part) => part !== null && part !== undefined && part !== false));
  return node;
}

function goto(id, text) {
  const button = el("button", "goto", text);
  button.type = "button";
  button.addEventListener("click", () => select(id, { scroll: true }));
  return button;
}

let toastTimer = null;
function toast(text, error = false) {
  const node = $("toast");
  node.textContent = text;
  node.classList.toggle("error", error);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), error ? 6000 : 4200);
}

function operatorName(lane) {
  return lane === 0 ? "the chain" : `op ${lane}`;
}

// ---- Talking to the server ----------------------------------------------------------------

let queue = Promise.resolve();

/// Commands go one at a time, in order; each reply brings the world as it now is.
function send(command, options = {}) {
  // The run the page shows as the command is asked for. One asked for while a new world is on its
  // way names this run's operators and items: the world refuses it, not apply it to the new one.
  const run = store.run ?? 0;
  queue = queue.then(() => post(command, { ...options, run })).catch(() => null);
  return queue;
}

let busy = 0;
let busyTimer = null;

/// A command that takes a while says so where the next delivery is shown: a Small committee's
/// run to its key is thousands of steps.
function working(on) {
  busy += on ? 1 : -1;
  clearTimeout(busyTimer);
  if (busy > 0) {
    busyTimer = setTimeout(() => {
      document.body.classList.add("busy");
      renderControls();
      $("next").textContent = "working…";
    }, 300);
  } else if (document.body.classList.contains("busy")) {
    document.body.classList.remove("busy");
    renderControls();
  }
}

/// A command has been running long enough to say so: the console waits for it.
function blocked() {
  return document.body.classList.contains("busy");
}

async function post(command, options) {
  working(true);
  try {
    return await deliver(command, options);
  } finally {
    working(false);
  }
}

async function deliver(command, { animate = false, quiet = false, run = store.run ?? 0 } = {}) {
  let reply;
  try {
    const response = await world("api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ since: store.cursor, run, command }),
    });
    // A world that stopped, as one whose WebAssembly panicked, answers nothing useful again.
    if (response.status >= 500) throw new Error(`the world answered ${response.status}`);
    reply = await response.json();
  } catch {
    failures += 1;
    toast(SILENT, true);
    stopPlaying();
    return null;
  }
  if (!reply.ok) failures += 1;
  if (reply.state) absorb(reply.state, animate);
  if (!reply.ok && !quiet) toast(reply.error ?? "That did not work.", true);
  return reply;
}

async function load() {
  try {
    const response = await world(`api/state?since=${store.cursor}&run=${store.run ?? 0}`);
    if (response.status >= 500) throw new Error(`the world answered ${response.status}`);
    const state = await response.json();
    if (!response.ok) return toast(state.error ?? SILENT, true);
    absorb(state, false);
  } catch {
    toast(SILENT, true);
  }
}

function absorb(state, animate) {
  const fresh = state.run !== store.run;
  if (fresh) {
    store.events = [];
    store.byId.clear();
    store.consumer.clear();
    store.logs.clear();
    view.selected = null;
    view.focus = null;
    view.awaiting = null;
    view.seenFlights.clear();
    view.selectedFlight = null;
    view.inspection = null;
    view.panelKey = null;
    view.folded.clear();
    view.openReads.clear();
    view.scenario = null;
    view.observations = [];
    closePopover();
  }
  Object.assign(store, {
    run: state.run,
    cursor: state.cursor,
    now: state.now,
    next: state.next,
    setup: state.setup,
    network: state.network,
    timing: state.timing,
    operators: state.operators,
    chain: state.chain,
    flights: state.flights,
  });
  const added = [];
  for (const event of state.events) {
    if (store.byId.has(event.id)) continue;
    store.events.push(event);
    store.byId.set(event.id, event);
    if (event.item !== null && event.item !== undefined) store.consumer.set(event.item, event.id);
    if (event.type === "tx") {
      for (const fact of event.facts) store.logs.set(readKey(fact), { source: event, reads: [] });
    } else if (event.log) {
      store.logs.get(readKey(event)).reads.push(event);
    }
    added.push(event);
  }
  observe(added);
  const focus = view.focus;
  // An E3 just requested gets the focus once its request is on chain.
  if (view.awaiting !== null && store.chain.some((r) => r.e3 === view.awaiting)) {
    view.focus = view.awaiting;
    view.awaiting = null;
  }
  if (view.focus === null || !store.chain.some((r) => r.e3 === view.focus)) {
    view.focus = store.chain.length ? store.chain[store.chain.length - 1].e3 : null;
  }
  if (view.selectedFlight !== null && !store.flights.some((f) => f.id === view.selectedFlight)) {
    view.selectedFlight = null;
  }
  const moved = layout();
  // Rows of the E3 in focus stand out, so a new focus redraws them.
  if (fresh || moved || view.focus !== focus) {
    renderRows();
  } else {
    appendRows(added, animate && prefs.view.motion && added.length <= 8);
  }
  renderHeads();
  renderBand(animate);
  renderControls();
  renderPanel();
  renderSettingsLive();
  if (added.length) followDelivery(added, animate);
  document.dispatchEvent(new CustomEvent("world", { detail: { added } }));
}

// ---- Layout -------------------------------------------------------------------------------

function focusRequest() {
  return store.chain.find((request) => request.e3 === view.focus) ?? null;
}

/// The operators in lane order: the focused E3's committee in party order, then the others.
function laneOrder() {
  const numbers = store.operators.map((op) => op.number);
  const request = focusRequest();
  if (prefs.view.order !== "party" || !request || !request.committee.length) return numbers;
  const members = request.committee.filter((n) => numbers.includes(n));
  return [...members, ...numbers.filter((n) => !members.includes(n))];
}

function laneIndex(lane) {
  if (lane === 0) return 0;
  const index = view.order.indexOf(lane);
  return index < 0 ? 0 : index + 1;
}

function laneX(lane) {
  return TIME_W + (laneIndex(lane) + 0.5) * view.laneW;
}

/// Fits the lanes to the board. Whether the geometry or the lane order changed.
function layout() {
  const board = $("board");
  const order = laneOrder();
  const lanes = order.length + 1;
  const available = board.clientWidth - TIME_W;
  // Leave room for the mark, its gap and the margins when bringing the label into view.
  board.style.setProperty("--label-room", `${Math.max(1, available - 42)}px`);
  const narrowest = order.length > DENSE_AFTER ? DENSE_LANE : MIN_LANE;
  const laneW = Math.max(narrowest, Math.min(MAX_LANE, Math.floor(available / lanes)));
  board.classList.toggle("dense", laneW < MIN_LANE);
  const width = Math.max(TIME_W + lanes * laneW, board.clientWidth);
  const rowH = parseFloat(getComputedStyle(board).getPropertyValue("--row-h"));
  const changed =
    laneW !== view.laneW || rowH !== view.rowH || width !== view.width || order.join() !== view.order.join();
  view.laneW = laneW;
  view.rowH = rowH;
  view.width = width;
  view.order = order;
  document.documentElement.style.setProperty("--lane-w", `${laneW}px`);
  return changed;
}

function scrollToEnd() {
  cancelGlide();
  const board = $("board");
  board.scrollTop = board.scrollHeight;
}

/// The board's own glide. The browser's smooth scroll stops when the lane cards or what is in
/// flight are redrawn, which every delivery does; this one sets the position each frame.
let glide = null;

function cancelGlide() {
  if (glide) cancelAnimationFrame(glide);
  glide = null;
}

/// Scrolls the board to `left` and `top`, gliding there over a quarter second unless `smooth` is
/// false or the reader prefers less motion.
function scrollBoard(left, top, smooth) {
  cancelGlide();
  const board = $("board");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!smooth || still) {
    board.scrollTo(Math.max(0, left), Math.max(0, top));
    return;
  }
  const from = { left: board.scrollLeft, top: board.scrollTop, at: performance.now() };
  const frame = (now) => {
    const t = Math.min(1, (now - from.at) / 260);
    const ease = 1 - (1 - t) ** 3;
    board.scrollLeft = from.left + (Math.max(0, left) - from.left) * ease;
    board.scrollTop = from.top + (Math.max(0, top) - from.top) * ease;
    glide = t < 1 ? requestAnimationFrame(frame) : null;
  };
  glide = requestAnimationFrame(frame);
}

/// Shows what was just delivered, wherever the board is scrolled: brings its row into view, and
/// flashes the card of the node that took it. With Follow off, the view stays where it is, unless
/// it was already at the newest row.
function followDelivery(added, animate) {
  const last = added.findLast(visible);
  if (!last) return;
  if (!prefs.view.track) {
    if (view.follow) scrollToEnd();
    return;
  }
  view.follow = true;
  const quick = tourActive() || !prefs.view.motion || (view.playing && view.speed > 4);
  bringIntoView(last.id, quick ? "auto" : "smooth");
  if (animate && prefs.view.motion) flashCard(last.lane);
}

/// Scrolls the board as little as it takes to show a row: its mark and its words, and the mark of
/// the row that sent it when both fit on screen.
function bringIntoView(id, behavior = "smooth") {
  const index = view.rowOf.get(id);
  const event = store.byId.get(id);
  if (!event) return;
  const heading = view.folded.has(partKey(event))
    ? view.parts.get(partKey(event))
    : view.reads.get(readKey(event));
  const row = index === undefined ? heading : view.rows[index];
  if (!row) return;
  const board = $("board");
  const margin = 12;
  // Vertically, rows show between the cards and what is in flight.
  const heads = $("heads").offsetHeight;
  const band = $("band").offsetHeight;
  const y = heads + row.top;
  let top = board.scrollTop;
  if (y < top + heads + margin) top = y - heads - margin;
  else if (y + view.rowH > top + board.clientHeight - band - margin) {
    top = y + view.rowH - board.clientHeight + band + margin;
  }
  if (index === undefined) {
    scrollBoard(board.scrollLeft, top, false);
    return;
  }
  const left = labelScrollLeft(event, true);
  // A long way is a jump, not a glide.
  const far =
    Math.abs(top - board.scrollTop) > 2 * board.clientHeight ||
    Math.abs(left - board.scrollLeft) > 2 * board.clientWidth;
  scrollBoard(left, top, behavior === "smooth" && !far);
}

/// Keep the event name past the sticky time column. Show the lane card and sender if they fit.
function labelScrollLeft(event, withSender = false) {
  const board = $("board");
  const margin = 12;
  const x = laneX(event.lane);
  const half = view.laneW / 2;
  const label = view.rowEls.get(event.id).querySelector(".label");
  const start = label.offsetLeft;
  const end = start + label.offsetWidth;
  const room = board.clientWidth - TIME_W - 2 * margin;
  let from = Math.min(x - half, start);
  let to = Math.max(x + half, end);
  if (to - from > room) {
    from = Math.min(x - 5, start);
    to = Math.max(x + 5, end);
  }
  const cause = store.byId.get(event.cause);
  if (withSender && cause && view.rowOf.has(cause.id)) {
    const sender = laneX(cause.lane);
    if (Math.max(to, sender + 24) - Math.min(from, sender - 24) <= room) {
      from = Math.min(from, sender - 24);
      to = Math.max(to, sender + 24);
    }
  }
  if (from < board.scrollLeft + TIME_W + margin) return from - TIME_W - margin;
  if (to > board.scrollLeft + board.clientWidth - margin) return to - board.clientWidth + margin;
  return board.scrollLeft;
}

/// The card of the node that took the latest delivery flashes once.
function flashCard(lane) {
  const index = lane === 0 ? 0 : view.order.indexOf(lane) + 1;
  $("heads").querySelectorAll(".card")[index]?.classList.add("acted");
}

// ---- Rows ---------------------------------------------------------------------------------

function idleTick(event) {
  return (
    event.type === "step" &&
    event.input.kind === "tick" &&
    !event.part &&
    event.before === event.after &&
    !event.other_e3s?.length &&
    !event.deadlines.length &&
    !event.effects.length &&
    !event.stopped.length
  );
}

function visible(event) {
  if (event.setup) return event.type === "tx";
  if (!prefs.view.refused && event.type === "refused") return false;
  if (!prefs.view.ticks && idleTick(event)) return false;
  return true;
}

// A row belongs to its input, but its journal entry can also pass another E3's deadline.
function stepFor(event, e3) {
  if (event.type !== "step") return null;
  return event.e3 === e3 ? event : event.other_e3s?.find((other) => other.e3 === e3);
}

function quiet(event) {
  if (idleTick(event) || event.type === "refused") return true;
  return store.chain.length > 1 && event.e3 !== null && event.e3 !== view.focus && !stepFor(event, view.focus);
}

function renderRows() {
  view.rows = [];
  view.rowOf.clear();
  view.rowEls.clear();
  view.parts.clear();
  view.reads.clear();
  view.height = 0;
  view.lastTime = null;
  $("rows").replaceChildren();
  $("wires").replaceChildren(svg("g", "settled"), svg("g", "pending"));
  appendRows(store.events, false);
  markSelection();
}

function partKey(event) {
  return event.part ? `${event.e3}:${event.part}` : null;
}

function readKey(event) {
  const log = event.log;
  return log ? `${log.chain_id}:${log.block}:${log.log_index}` : null;
}

// Each part gets one heading at its first delivery. Later deliveries of that part keep their
// actual positions. The same holds for readers of one log, even if a reader was down or late.
function foldHeading(fragment, key, read, event) {
  const open = read ? view.openReads.has(key) : !view.folded.has(key);
  const row = el("div", read ? "fold reads" : "fold part");
  row.style.top = `${view.height}px`;
  const button = el("button", "disclosure");
  button.type = "button";
  button.setAttribute("aria-expanded", String(open));
  const title = read ? event.input.name : PART_NAMES[event.part];
  const scope = !read && event.e3 !== null ? `E3 ${event.e3} · ` : "";
  const count = el("span", "fold-count");
  button.append(el("b", null, scope + title), count);
  button.addEventListener("click", () => {
    const state = read ? view.openReads : view.folded;
    if (state.has(key)) state.delete(key);
    else state.add(key);
    const y = row.getBoundingClientRect().top;
    renderRows();
    const next = (read ? view.reads : view.parts).get(key);
    $("board").scrollTop += next.row.getBoundingClientRect().top - y;
    next.button.focus({ preventScroll: true });
  });
  row.append(el("span", "t", fmt(event.at)), button);
  fragment.append(row);
  const heading = { row, button, count, top: view.height, n: 0, first: event };
  if (read && open) {
    // A recovering reader can be thousands of rows away from the others.
    const jump = el("select", "read-jump");
    jump.setAttribute("aria-label", "Go to a read of this chain fact");
    jump.append(new Option("Go to a read…", ""));
    jump.addEventListener("change", () => {
      if (jump.value) select(Number(jump.value), { scroll: true });
      jump.value = "";
    });
    row.append(jump);
    heading.jump = jump;
  }
  view.height += view.rowH;
  return heading;
}

function countRead(group, event) {
  group.n++;
  const when = event.at === group.first.at ? "" : ` · ${fmt(group.first.at)}–${fmt(event.at)} s`;
  group.count.textContent = `${group.n} ${group.n === 1 ? "read" : "reads"}${when}`;
  group.jump?.append(new Option(`${operatorName(event.lane)} at ${fmt(event.at)} s`, event.id));
}

function appendRows(events, animate) {
  const fragment = document.createDocumentFragment();
  const wires = $("wires").querySelector(".settled");
  const fresh = [];
  for (const event of events) {
    if (!visible(event) && event.id !== view.selected) continue;
    const part = partKey(event);
    const read = readKey(event);
    const group = view.parts.get(part);
    const reads = view.reads.get(read);
    if (group) {
      group.count.textContent = `${fmt(++group.n)} rows`;
      if (view.folded.has(part)) continue;
    }
    if (reads) {
      countRead(reads, event);
      if (!view.openReads.has(read)) continue;
    }
    const gap = view.lastTime !== null ? event.at - view.lastTime : 0;
    if (gap > GAP_SECS) {
      fragment.append(gapMarker(view.height, gap));
      view.height += GAP_H;
    }
    const newTime = event.at !== view.lastTime;
    view.lastTime = event.at;
    if (part && !group) {
      const heading = foldHeading(fragment, part, false, event);
      heading.n = 1;
      heading.count.textContent = "1 row";
      heading.button.title = "Fold or show every row of this part. Other parts keep their places in time.";
      view.parts.set(part, heading);
      if (view.folded.has(part)) continue;
    }
    if (read && !reads) {
      const heading = foldHeading(fragment, read, true, event);
      view.reads.set(read, heading);
      countRead(heading, event);
      if (!view.openReads.has(read)) continue;
    }
    const top = view.height;
    const index = view.rows.length;
    view.rows.push({ event, top });
    view.rowOf.set(event.id, index);
    const row = rowElement(event, top, newTime || read !== null, animate);
    view.rowEls.set(event.id, row);
    fragment.append(row);
    view.height = top + view.rowH;
    const wire = wireFor(event);
    if (wire) {
      wires.append(wire);
      if (animate) fresh.push(wire);
    }
  }
  $("rows").append(fragment);
  size();
  drawPending();
  for (const wire of fresh) travel(wire);
}

function size() {
  const height = view.height + 30;
  const body = $("body");
  body.style.width = `${view.width}px`;
  body.style.minHeight = `${height}px`;
  $("rows").style.height = `${height}px`;
  const wires = $("wires");
  wires.setAttribute("width", view.width);
  wires.setAttribute("height", height);
}

function gapMarker(top, gap) {
  const node = el("div", "gap", `${seconds(gap)} later`);
  node.style.top = `${top}px`;
  node.style.width = `${view.width}px`;
  return node;
}

function markClass(event) {
  switch (event.type) {
    case "step":
      return event.input.kind;
    case "tx":
      if (!event.accepted) return "tx rejected";
      return event.facts.length ? "tx" : "tx empty";
    default:
      return event.type;
  }
}

function rowElement(event, top, newTime, fresh) {
  const row = el("div", "row");
  row.style.top = `${top}px`;
  row.style.width = `${view.width}px`;
  row.dataset.id = event.id;
  if (fresh) row.classList.add("fresh");
  if (quiet(event)) row.classList.add("quiet");
  const time = el("span", newTime ? "t new" : "t", newTime ? fmt(event.at) : "");
  const x = laneX(event.lane);
  const mark = el("span", `mark ${markClass(event)}`);
  mark.style.left = `${x}px`;
  const kind = event.type === "step" ? event.input.kind : event.type;
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", `${operatorName(event.lane)}: ${variantName(kind)}`);
  const name = event.input?.name ?? event.name ?? variantName(event.type);
  const label = el("span", "label", name);
  const right = view.width - x;
  const left = x - TIME_W;
  if (right >= left || right > 300) {
    label.style.left = `${x + 12}px`;
    label.style.maxWidth = `min(${right - 20}px, var(--label-room))`;
  } else {
    label.classList.add("end");
    label.style.right = `${right + 12}px`;
    label.style.maxWidth = `min(${left - 20}px, var(--label-room))`;
  }
  row.append(time, mark, label);
  row.addEventListener("click", () => select(event.id));
  return row;
}

/// The playground's snake_case tags as the code spells them: `fetch_blobs` is `FetchBlobs`.
function variantName(tag) {
  return tag.replace(/(?:^|_)([a-z])/g, (_, letter) => letter.toUpperCase());
}

// ---- Wires --------------------------------------------------------------------------------

function wireKind(event) {
  switch (event.type) {
    case "step":
      return (
        {
          chain: "chain",
          announced: "message",
          peer: "blobs",
          fetch_failed: "blobs",
          job: "job",
          signed: "signature",
          fetched: "ciphertext",
          eligibility: "eligibility",
        }[event.input.kind] ?? "other"
      );
    case "tx":
      return "tx";
    case "refused":
      return "message";
    case "lost":
      return "lost";
    default:
      return "other";
  }
}

function point(row) {
  return { x: laneX(row.event.lane), y: row.top + view.rowH / 2 };
}

function curve(a, b) {
  if (Math.abs(a.x - b.x) < 1) {
    const x = a.x + 11;
    return `M${a.x + 6},${a.y} H${x} V${b.y} H${b.x + 6}`;
  }
  const dy = b.y - a.y;
  return `M${a.x},${a.y} C${a.x},${a.y + dy * 0.55} ${b.x},${b.y - dy * 0.45} ${b.x},${b.y}`;
}

function wireFor(event) {
  if (event.cause === null || event.cause === undefined) return null;
  const from = view.rowOf.get(event.cause);
  const to = view.rowOf.get(event.id);
  if (from === undefined || to === undefined) return null;
  const path = svg("path", `wire ${wireKind(event)}`);
  path.setAttribute("d", curve(point(view.rows[from]), point(view.rows[to])));
  path.dataset.from = event.cause;
  path.dataset.to = event.id;
  if (event.cause === view.selected || event.id === view.selected) path.classList.add("hot");
  return path;
}

const FLIGHT_WIRE = {
  chain: "chain",
  gossip: "message",
  job: "job",
  signature: "signature",
  blobs: "blobs",
  ciphertext: "ciphertext",
  eligibility: "eligibility",
  tx: "tx",
  caught_up: "other",
  tick: "other",
  setting: "other",
};

/// With more than this in flight, as in a Small committee's DKG, only the selected row's dashed
/// wires are drawn: hundreds at once hide the rows.
const PENDING_WIRES = 80;

/// Dashed wires for what is still in flight: from the row that sent it to the foot of its lane.
function drawPending() {
  const group = $("wires").querySelector(".pending");
  if (!group) return;
  const bottom = view.height + 14;
  const crowded = store.flights.length > PENDING_WIRES;
  const paths = [];
  for (const flight of store.flights) {
    if (flight.cause === null || flight.cause === undefined) continue;
    if (crowded && flight.cause !== view.selected && flight.id !== view.selectedFlight) continue;
    const from = view.rowOf.get(flight.cause);
    if (from === undefined) continue;
    const a = point(view.rows[from]);
    const b = { x: laneX(flight.lane), y: bottom };
    const path = svg("path", `wire pending ${FLIGHT_WIRE[flight.kind] ?? "other"}`);
    path.setAttribute("d", curve(a, b));
    path.dataset.from = flight.cause;
    path.dataset.flight = flight.id;
    if (flight.cause === view.selected || flight.id === view.selectedFlight) {
      path.classList.add("hot");
    }
    paths.push(path);
  }
  group.replaceChildren(...paths);
}

const WIRE_COLOR = {
  chain: "--chain",
  tx: "--chain",
  ciphertext: "--chain",
  eligibility: "--chain",
  message: "--msg",
  blobs: "--msg",
  job: "--job",
  signature: "--sign",
  lost: "--fault",
  other: "--muted",
};

/// A dot runs along a new wire, from the sender's row to the row that took it.
function travel(path) {
  const length = path.getTotalLength();
  if (!length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const kind = [...path.classList].find((name) => WIRE_COLOR[name]) ?? "other";
  const dot = svg("circle", "traveller");
  dot.setAttribute("r", 4.5);
  dot.style.fill = `var(${WIRE_COLOR[kind]})`;
  $("wires").append(dot);
  const duration = Math.max(160, Math.min(520, 1100 / view.speed));
  const start = performance.now();
  const ease = (t) => 1 - (1 - t) * (1 - t);
  const frame = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const at = path.getPointAtLength(length * ease(t));
    dot.setAttribute("cx", at.x);
    dot.setAttribute("cy", at.y);
    if (t < 1) requestAnimationFrame(frame);
    else dot.remove();
  };
  requestAnimationFrame(frame);
}

// ---- Selection ----------------------------------------------------------------------------

/// The events that delivered what `event` sent.
function consequences(event) {
  const items = [];
  if (event.type === "step") {
    for (const effect of [...event.deadlines, ...event.effects]) items.push(...effect.items);
  } else if (event.type === "tx") {
    return event.facts.flatMap((fact) => store.logs.get(readKey(fact)).reads.map((read) => read.id));
  } else if (event.type === "caught_up") {
    for (const effect of event.owed) items.push(...effect.items);
  }
  return items.map((item) => store.consumer.get(item)).filter((id) => id !== undefined);
}

function select(id, { scroll = false, tab = "step" } = {}) {
  const previous = store.byId.get(view.selected);
  const event = store.byId.get(id);
  if (id !== null && !event) return;
  const rebuild = (previous && !visible(previous)) || (event && !view.rowOf.has(id));
  if (event) {
    view.folded.delete(partKey(event));
    if (event.log) view.openReads.add(readKey(event));
  }
  if (view.selected !== id) view.inspection = null;
  view.selected = id;
  if (tab && view.tab !== tab) {
    view.tab = tab;
    view.panelKey = null;
  }
  if (rebuild) renderRows();
  else {
    markSelection();
    drawPending();
  }
  renderPanel();
  renderHeads();
  if (scroll && id !== null) reveal(id);
}

/// Scrolls the board so a row sits in the middle of the lanes, between the cards and what is in
/// flight, with its own lane in view. The tour needs it in place at once.
function reveal(id, behavior = "smooth") {
  const index = view.rowOf.get(id);
  if (index === undefined) return;
  view.follow = false;
  const board = $("board");
  const between = board.clientHeight - $("heads").offsetHeight - $("band").offsetHeight;
  const top = view.rows[index].top + view.rowH / 2 - between / 2;
  scrollBoard(labelScrollLeft(view.rows[index].event), top, behavior === "smooth");
}

function markSelection() {
  for (const row of $("rows").querySelectorAll(".row.selected, .row.related")) {
    row.classList.remove("selected", "related");
  }
  const id = view.selected;
  $("board").classList.toggle("focused", id !== null);
  for (const wire of $("wires").querySelectorAll(".wire")) {
    const hot =
      id !== null && (Number(wire.dataset.from) === id || Number(wire.dataset.to) === id);
    wire.classList.toggle("hot", hot);
  }
  const event = store.byId.get(id);
  if (!event) return;
  view.rowEls.get(id)?.classList.add("selected");
  for (const other of [event.cause, ...consequences(event)]) {
    view.rowEls.get(other)?.classList.add("related");
  }
}

function neighbour(id, direction, sameLane) {
  const at = store.byId.get(id);
  if (!at) return null;
  // IDs start at one and count every event, including those inside a fold.
  for (let i = id - 1 + direction; i >= 0 && i < store.events.length; i += direction) {
    const event = store.events[i];
    if (visible(event) && (!sameLane || event.lane === at.lane)) return event.id;
  }
  return null;
}

// ---- Lane heads ---------------------------------------------------------------------------

function renderHeads() {
  const heads = $("heads");
  heads.style.width = `${view.width}px`;
  const corner = el("div", "corner");
  corner.append(el("span", "eyebrow", "time"));
  const selectedLane = store.byId.get(view.selected)?.lane;
  const operators = view.order
    .map((number) => store.operators.find((op) => op.number === number))
    .filter(Boolean);
  heads.replaceChildren(
    corner,
    chainCard(selectedLane === 0),
    ...operators.map((op) => operatorCard(op, selectedLane === op.number)),
  );
}

/// The places on a node's track, and the part of the E3 each belongs to.
const TRACK = ["ticket", "encryption key", "dealt shares", "roster", "key shares", "decryption", "done"];
const PARTS = { selection: [0, 0], dkg: [1, 4], decryption: [5, 5], end: [6, 6] };

/// A row of segments: those before `from` done, those from `from` to `to` current (or failed),
/// and the rest still ahead. `off` marks every segment as one the node takes no part in.
function trackBar(names, { from = 0, to = from, failed = false, done = false, off = false } = {}) {
  const bar = el("div", "track");
  names.forEach((name, index) => {
    const seg = el("span", "seg");
    if (off) seg.classList.add("off");
    else if (done || index < from) seg.classList.add("done");
    else if (index <= to) seg.classList.add(failed ? "failed" : "now");
    bar.append(seg);
  });
  bar.title = names.join(" → ");
  return bar;
}

/// Where an E3 is: the phase it is in (`PHASES.length` once complete), and whether it failed there.
function phaseOf(request) {
  const reached = new Map(request.stages);
  const index = PHASES.findIndex((phase) => !reached.has(phase.to));
  const current = index < 0 ? PHASES.length : index;
  const failed = request.stage === "Failed";
  const label = failed ? "Failed" : (PHASES[current]?.name ?? "Complete");
  return { reached, current, failed, label };
}

/// An E3's phases, each with how long it took and how it ended, then its total: the rows of the
/// E3 tab's timeline, and the lines of the stage key's tooltip.
function phaseRows(request) {
  const { reached, current, failed } = phaseOf(request);
  const failedAt = reached.get("Failed");
  const by = {
    KeyPublished: request.key_by && `key published by op ${request.key_by}`,
    Complete: request.plaintext_by && `result published by op ${request.plaintext_by}`,
  };
  const rows = PHASES.map((phase, index) => {
    const start = reached.get(phase.from);
    const end = reached.get(phase.to);
    if (index < current) {
      const detail = [`${fmt(start)} → ${fmt(end)}`, by[phase.to] || phase.ends];
      return { name: phase.name, state: "done", took: seconds(end - start), detail };
    }
    if (index > current) return { name: phase.name, state: "later", took: null, detail: [] };
    if (failed) {
      const detail = [`${fmt(start)} → ${fmt(failedAt)}`, `failed: ${request.failure_words}`];
      return { name: phase.name, state: "failed", took: seconds(failedAt - start), detail };
    }
    const took = `${seconds(store.now - start)} so far`;
    const detail = [`since ${fmt(start)}`, `times out after ${fmt(request.deadline)}`];
    return { name: phase.name, state: "now", took, detail };
  });
  const start = request.requested_at;
  let total;
  if (failed) {
    const detail = [`${fmt(start)} → ${fmt(failedAt)}`];
    if (request.settled) detail.push("settled");
    if (request.released) detail.push("released");
    total = { name: "Failed", state: "failed", took: seconds(failedAt - start), detail };
  } else if (current === PHASES.length) {
    const end = reached.get("Complete");
    const detail = [`${fmt(start)} → ${fmt(end)}`, "from the request to the result"];
    total = { name: "Complete", state: "done", took: seconds(end - start), detail };
  } else {
    const detail = [`${seconds(store.now - start)} since the request`];
    total = { name: "Complete", state: "later", took: null, detail };
  }
  return { rows, total };
}

/// An E3's four phases as a track: those it finished done, the one it is in lit, or red if it
/// failed there.
function stageBar(request) {
  const { current, failed } = phaseOf(request);
  const done = current === PHASES.length;
  return trackBar(PHASE_NAMES, { from: current, to: current, failed, done });
}

function chainCard(selected) {
  const card = el("div", selected ? "card chain-card selected" : "card chain-card");
  const head = el("div", "node-head");
  const request = el("button", "card-action", "+ E3");
  request.type = "button";
  request.title = "Request another E3, on the terms in Settings";
  request.addEventListener("click", requestE3);
  head.append(el("span", "chain-icon", "◆"), el("b", null, "Chain"), request);
  card.append(head, el("div", "node-meta", `block ${fmt(store.now)}`));
  const focused = focusRequest();
  if (!focused) {
    card.append(el("div", "node-role", "no E3 yet"), trackBar(PHASE_NAMES, { off: true }));
    return card;
  }
  card.append(
    el("div", "node-role", `E3 ${focused.e3} · ${phaseOf(focused).label}`),
    stageBar(focused),
  );
  const over = ["Complete", "Failed"].includes(focused.stage);
  const note = over
    ? `${focused.holders.length || "no"} node${focused.holders.length === 1 ? "" : "s"} still hold it`
    : `times out after ${fmt(focused.deadline)}`;
  card.append(el("div", "track-label", note));
  return card;
}

/// What the operator is to the focused E3: its badge, and its role in words.
function standing(op, request, mine) {
  if (!request) return { badge: ["·", "candidate"], words: "waiting for a request" };
  if (mine?.party !== null && mine?.party !== undefined) {
    const words = [mine.party === 0 ? "first aggregator" : "member"];
    if (mine.roster) words.push("on the roster");
    if (mine.expelled) words.push("expelled");
    const kind = mine.expelled ? "expelled" : "member";
    return { badge: [`P${mine.party}`, kind], words: words.join(" · ") };
  }
  if (request.committee.length) return { badge: ["–", "outside"], words: "not selected" };
  if (op.draining) return { badge: ["·", "candidate"], words: "draining: no ticket" };
  return { badge: ["·", "candidate"], words: mine?.ticket ? "ticket in" : "candidate" };
}

/// Where the operator is with the focused E3: its track, and a few words.
function whereabouts(op, request, mine) {
  if (!request) return [trackBar(TRACK, { off: true }), el("div", "track-label", "no E3 yet")];
  const progress = mine?.progress;
  if (progress) {
    const [first, last] = PARTS[progress.part] ?? [progress.step, progress.step];
    const bar = progress.failed
      ? trackBar(TRACK, { from: first, to: last, failed: true })
      : trackBar(TRACK, { from: progress.step, done: progress.part === "end" });
    // A node that is down stays where it stopped, greyed out.
    if (!op.up) bar.classList.add("frozen");
    const words = op.up ? progress.label : `stopped at ${progress.label}`;
    const label = el("div", progress.failed ? "track-label failed" : "track-label", words);
    label.title = words;
    return [bar, label];
  }
  if (mine?.ended && mine.party === null && request.committee.length) {
    return [trackBar(TRACK, { off: true }), el("div", "track-label", "left out by the lottery")];
  }
  if (mine?.ended) {
    const failed = request.stage === "Failed";
    const bar = failed
      ? trackBar(TRACK, { from: TRACK.length - 1, failed: true })
      : trackBar(TRACK, { done: true });
    return [bar, el("div", "track-label", failed ? "let the failed E3 go" : "done: let the E3 go")];
  }
  const words = op.up ? "holds nothing for it yet" : "down";
  return [trackBar(TRACK, { off: true }), el("div", "track-label", words)];
}

function link(number) {
  return store.network?.links.find((l) => l.operator === number);
}

function operatorCard(op, selected) {
  const request = focusRequest();
  const mine = op.e3s.find((e) => e.e3 === request?.e3);
  const { badge, words } = standing(op, request, mine);
  const classes = ["card", "node"];
  if (selected) classes.push("selected");
  if (!op.up) classes.push("down");
  if (badge[1] === "outside") classes.push("outside");
  const card = el("div", classes.join(" "));

  const head = el("div", "node-head");
  const party = el("span", `badge-party ${badge[1]}`, badge[0]);
  party.title =
    badge[1] === "member" || badge[1] === "expelled"
      ? `Party ${mine.party} of E3 ${request.e3}: its index in the committee`
      : words;
  const name = el("button", "card-name", `op ${op.number}`);
  name.type = "button";
  name.title = `${op.address}\nFaults, settings and outbox`;
  name.addEventListener("click", (event) => operatorMenu(op.number, event.currentTarget));
  const [state, text] = !op.up
    ? ["down", "down"]
    : op.recovering
      ? ["recovering", "catching up"]
      : ["", "up"];
  const status = el("span", `status ${state}`);
  status.append(el("span", `dot ${state}`), el("span", "word", text));
  status.title = !op.up
    ? "Down: gossip to it is lost; it reads what it missed when it starts again"
    : op.recovering
      ? "Up, and catching up with the chain before it runs what it still owes"
      : "Up and running";
  head.append(party, name, status);

  const role = el("div", "node-role", words);
  role.title = words;
  card.append(head, role, ...whereabouts(op, request, mine));

  const deadline = op.next_deadline !== null ? ` · wakes at ${fmt(op.next_deadline)} s` : "";
  const meta = el("div", "node-meta", `step ${op.steps} · owes ${op.outbox.length}${deadline}`);
  meta.title = `${op.steps} steps journaled; ${op.outbox.length} effects owed in the outbox; ${op.since_snapshot} journal entries after the snapshot${op.snapshot !== null ? ` taken after step ${op.snapshot}` : ""}${op.next_deadline !== null ? `; next deadline at ${fmt(op.next_deadline)}` : ""}`;
  card.append(meta);

  const badges = el("div", "badges");
  const own = link(op.number);
  if (request?.key_by === op.number) badges.append(el("span", "badge sign", "published the key"));
  if (request?.plaintext_by === op.number) {
    badges.append(el("span", "badge sign", "published the plaintext"));
  }
  if (op.stalled) badges.append(el("span", "badge fault", "writer stalled"));
  if (op.faulty) badges.append(el("span", "badge fault", "cheats"));
  if (op.draining) badges.append(el("span", "badge chain", "draining"));
  if (!op.active) badges.append(el("span", "badge fault", "inactive"));
  if (op.tickets === 0) badges.append(el("span", "badge chain", "no tickets"));
  if (op.lag) badges.append(el("span", "badge chain", `reads ${op.lag} s late`));
  if (own?.cut) badges.append(el("span", "badge fault", "cut off"));
  if (own?.latency) badges.append(el("span", "badge chain", `+${own.latency} s link`));
  if (own?.drop) badges.append(el("span", "badge chain", `${Math.round(own.drop * 100)}% lost`));
  if (badges.childElementCount) card.append(badges);
  return card;
}

// ---- What is in flight --------------------------------------------------------------------

const FLIGHT_ICON = {
  chain: "◆",
  gossip: "✉",
  job: "■",
  signature: "✎",
  blobs: "⇣",
  ciphertext: "⇣",
  eligibility: "◇",
  tx: "▣",
  tick: "⏱",
  caught_up: "◎",
  setting: "⚙",
};

function flightText(flight) {
  return `${FLIGHT_ICON[flight.kind] ?? "·"} ${flight.words}`;
}

function renderBand(animate) {
  const band = $("band");
  band.style.width = `${view.width}px`;
  const corner = el("div", "corner");
  corner.append(el("div", "eyebrow", "in flight"), el("div", null, fmt(store.flights.length)));
  const lanes = [0, ...view.order];
  const next = store.flights[0]?.id;
  const cells = lanes.map((lane) => {
    const cell = el("div", "band-cell");
    const flights = store.flights.filter((flight) => flight.lane === lane);
    for (const flight of flights.slice(0, 5)) {
      const chip = el("button", `chip ${flight.kind}`);
      chip.type = "button";
      if (flight.id === next) chip.classList.add("next");
      if (flight.id === view.selectedFlight) chip.classList.add("selected");
      if (animate && !view.seenFlights.has(flight.id)) chip.classList.add("arrived");
      chip.append(el("span", "what", flightText(flight)), el("span", "due", fmt(flight.due)));
      chip.title = `${flight.words} → ${operatorName(lane)}\n${flight.name}: ${flight.detail}\nsent at ${flight.sent}, due at ${flight.due}${flight.id === next ? " (next)" : ""}`;
      chip.addEventListener("click", (event) => flightMenu(flight.id, event.currentTarget));
      chip.addEventListener("mouseenter", () => hoverFlight(flight, true));
      chip.addEventListener("mouseleave", () => hoverFlight(flight, false));
      cell.append(chip);
    }
    if (flights.length > 5) {
      const more = el("button", "more", `+${flights.length - 5} more`);
      more.type = "button";
      more.addEventListener("click", () => showTab("flight"));
      cell.append(more);
    }
    return cell;
  });
  for (const flight of store.flights) view.seenFlights.add(flight.id);
  band.replaceChildren(corner, ...cells);
}

function hoverFlight(flight, on) {
  for (const wire of $("wires").querySelectorAll(`.pending .wire[data-flight="${flight.id}"]`)) {
    wire.classList.toggle("hot", on || flight.cause === view.selected);
  }
  if (flight.cause !== null) view.rowEls.get(flight.cause)?.classList.toggle("related", on);
}

const ACTION_TEXT = {
  expedite: "Deliver next",
  duplicate: "Duplicate",
  drop: "Drop",
  fail: "Fail the fetch",
};

const DELAYS = [
  [10, "10 s"],
  [60, "1 min"],
  [600, "10 min"],
  [3600, "1 h"],
];

/// The actions an item in flight takes, in one bar: what to do with it is a choice, not a list.
function flightActions(flight) {
  const actions = el("div", "actions");
  const act = (action, secs = 0) => () => send({ op: "act", item: flight.id, action, secs });
  for (const action of flight.actions) {
    if (action === "delay") {
      const wrap = el("span", "delay");
      const choose = el("select");
      for (const [secs, text] of DELAYS) {
        const option = el("option", null, text);
        option.value = secs;
        choose.append(option);
      }
      const button = el("button", null, "Delay by");
      button.type = "button";
      button.addEventListener("click", () => {
        closePopover();
        act("delay", Number(choose.value))();
      });
      wrap.append(button, choose);
      actions.append(wrap);
      continue;
    }
    actions.append(actionButton(ACTION_TEXT[action] ?? action, act(action)));
  }
  return actions;
}

// ---- Controls -----------------------------------------------------------------------------

/// The console's icons, drawn in the color of their key's text.
const ICONS = {
  step: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5v11L10.5 8z" fill="currentColor"/><rect x="11" y="2.5" width="2.2" height="11" fill="currentColor"/></svg>',
  play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11L13 8z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" fill="currentColor"/><rect x="9.5" y="2.5" width="3" height="11" fill="currentColor"/></svg>',
  run: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 3v10L8 8zM8 3v10l6.5-5z" fill="currentColor"/></svg>',
  restart: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M4.4 1.6v3.2h3.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  scenarios: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5h8M2 7.5h8M2 11.5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M9.5 9.5v5l4.5-2.5z" fill="currentColor"/></svg>',
  settings: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" stroke-width="1.4"/><circle cx="5" cy="4" r="2" fill="currentColor"/><circle cx="10.5" cy="8" r="2" fill="currentColor"/><circle cx="6.5" cy="12" r="2" fill="currentColor"/></svg>',
};

/// Enables a control or not. A disabled one says why in its tooltip.
function able(node, on, why, hint) {
  node.disabled = !on;
  node.title = on ? hint : why;
}

/// A request is in flight, and its E3 is on chain once it lands.
function requesting() {
  return store.flights.some((flight) => flight.kind === "tx" && flight.name === "RequestE3");
}

/// Why a "Run to" entry has nothing to run to, or `null` when it has.
function unreachable(spec, idle) {
  if (idle) return "Nothing is in flight.";
  const [kind, value] = spec.split(":");
  const request = focusRequest();
  if (kind === "stage" || kind === "ended") {
    if (!request) return requesting() ? null : "No E3 yet.";
    if (kind === "ended") {
      return request.ended ? `Every node has let E3 ${request.e3} go.` : null;
    }
    if (new Map(request.stages).has(value)) return `E3 ${request.e3} is past it.`;
    if (["Complete", "Failed"].includes(request.stage)) return `E3 ${request.e3} is over.`;
  }
  return null;
}

function renderControls() {
  const idle = store.next === null;
  const waiting = blocked();
  if (idle && view.playing) {
    view.playing = false;
  }

  $("now").textContent = fmt(store.now);
  const first = store.flights[0];
  const next = $("next");
  if (!waiting) {
    // The screen is narrow: what and where, and when; the band and the tooltip say who sent it.
    next.textContent = first
      ? `${flightText(first)} → ${operatorName(first.lane)} at ${fmt(first.due)}`
      : "nothing in flight";
  }
  next.title = first ? `Step delivers ${first.words} to ${operatorName(first.lane)} at ${fmt(first.due)} s (${first.name}).` : "";
  $("pending").textContent = idle ? "" : `${fmt(store.flights.length)} in flight`;

  const why = idle ? "Nothing is in flight: nothing to deliver." : "Working…";
  able(
    $("step"),
    !idle && !view.playing && !waiting,
    view.playing ? "Playing: pause first." : why,
    "Deliver the next thing in flight (→ or N)",
  );
  able(
    $("play"),
    view.playing || (!idle && !waiting),
    why,
    view.playing ? "Pause (space)" : "Deliver one thing after another (space)",
  );
  $("play").setAttribute("aria-pressed", String(view.playing));
  $("play").querySelector(".key-icon").innerHTML = ICONS[view.playing ? "pause" : "play"];
  $("play-label").textContent = view.playing ? "Pause" : "Play";
  able(
    $("run-button"),
    !idle && !view.playing && !waiting,
    view.playing ? "Playing: pause first." : why,
    "Deliver everything until the focused E3 gets somewhere",
  );
  for (const item of $("run-menu").querySelectorAll("[data-run]")) {
    const reason = unreachable(item.dataset.run, idle);
    item.disabled = reason !== null;
    item.title = reason ?? "";
  }
  $("follow").setAttribute("aria-pressed", String(prefs.view.track));
  $("follow").title = prefs.view.track
    ? "On: the board scrolls to each delivery, and its node's card flashes (F)"
    : "Off: the board stays where you put it (F)";
  $("speed").value = String(view.speed);
  able(
    $("restart"),
    !waiting,
    "Working…",
    "Run this world again from time 0: the same operators, seed and first E3, with the network and timing as they are now",
  );

  const focus = $("focus");
  const options = store.chain.map((request) => {
    const option = el("option", null, `E3 ${request.e3} · ${request.size}`);
    option.value = request.e3;
    return option;
  });
  focus.replaceChildren(...options);
  if (view.focus !== null) focus.value = view.focus;
  able(
    focus,
    store.chain.length > 1,
    store.chain.length ? "The only E3 so far: request another with + E3 in the chain's lane" : "No E3 yet",
    "The E3 the phase, the lane order and the cards follow",
  );
  renderStrip();
}

/// The focused E3's phase in the console: its track, and the phase it is in. A click opens its
/// timeline in the inspector.
function renderStrip() {
  const strip = $("strip");
  const request = focusRequest();
  if (!request) {
    strip.replaceChildren(trackBar(PHASE_NAMES, { off: true }), el("span", null, "no E3 yet"));
    able(strip, false, "No E3 yet", "");
    return;
  }
  const { failed, label } = phaseOf(request);
  strip.replaceChildren(stageBar(request), el("b", failed ? "failed" : null, label));
  const { rows, total } = phaseRows(request);
  const lines = [...rows, total].map((row) => {
    const detail = row.detail.length ? ` (${row.detail.join(", ")})` : "";
    return `${row.name}: ${row.took ?? "not yet"}${detail}`;
  });
  able(strip, true, "", `E3 ${request.e3} on chain\n${lines.join("\n")}\n\nClick for its timeline`);
}

function stopPlaying() {
  if (!view.playing) return;
  view.playing = false;
  renderControls();
}

async function play() {
  if (view.playing) return stopPlaying();
  if (store.next === null || blocked()) return;
  const owner = {};
  view.player = owner;
  view.playing = true;
  renderControls();
  const mine = () => view.playing && view.player === owner;
  while (mine()) {
    const reply = await send({ op: "step", count: 1 }, { animate: true });
    if (!mine()) return;
    if (!reply || !reply.ok || !reply.ran || reply.ran.steps === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 1000 / view.speed));
  }
  if (view.player === owner) stopPlaying();
}

async function step() {
  if (store.next === null || view.playing || blocked()) return null;
  const reply = await send({ op: "step", count: 1 }, { animate: true });
  const last = store.events.findLast(visible);
  if (reply?.ok && last && view.tab === "step" && view.selected !== null) select(last.id);
  return reply;
}

/// Follow on: the board shows each delivery. Off: it stays where it is. Turned on, it goes to the
/// latest one at once.
function toggleFollow() {
  prefs.view.track = !prefs.view.track;
  savePrefs();
  renderControls();
  const last = store.events.findLast(visible);
  if (prefs.view.track && last) {
    view.follow = true;
    bringIntoView(last.id);
  }
}

/// Runs this world again from time 0, after a second click: the first one arms the key.
async function startOver() {
  // Before the world first answers, the page knows neither its time nor its setup.
  if (store.run === null) await queue;
  if (store.run === null) return;
  const key = $("restart");
  if (store.now > 1 && !key.classList.contains("armed")) {
    key.classList.add("armed");
    $("restart-label").textContent = "Sure?";
    key.title = "Click again to start over: the world you have is lost";
    clearTimeout(view.disarm);
    view.disarm = setTimeout(disarm, 3000);
    return;
  }
  disarm();
  stopPlaying();
  const reply = await send({
    op: "reset",
    setup: { ...store.setup, network: store.network, timing: store.timing },
  });
  if (reply?.ok) toast("The same world again, from time 0.");
}

function disarm() {
  clearTimeout(view.disarm);
  $("restart").classList.remove("armed");
  $("restart-label").textContent = "Start over";
  renderControls();
}

async function runTo(spec) {
  const [kind, value] = spec.split(":");
  const e3 = view.focus ?? 1;
  const until = {
    fact: { kind: "fact", e3 },
    stage: { kind: "stage", e3, stage: value },
    ended: { kind: "ended", e3 },
    time: { kind: "time", at: store.now + Number(value) },
    idle: { kind: "idle" },
  }[kind];
  stopPlaying();
  const reply = await send({ op: "run", until });
  if (reply?.ok && reply.ran) {
    const { steps, reached } = reply.ran;
    toast(
      reached
        ? `Delivered ${fmt(steps)} things.`
        : `Stopped after ${fmt(steps)} deliveries without getting there.`,
      !reached,
    );
  }
}

// ---- Menus and popovers -------------------------------------------------------------------

function closeMenus(except) {
  for (const panel of document.querySelectorAll(".menu-panel")) {
    if (panel.id === except) continue;
    panel.hidden = true;
    document.querySelector(`[data-menu="${panel.id}"]`)?.setAttribute("aria-expanded", "false");
  }
}

/// A tablist's arrow keys, Home and End move along its tabs that can be chosen, and choose the one
/// they reach. They stop there: on the board, the right arrow delivers the next thing in flight.
function tablistKeys(list, choose) {
  list.addEventListener("keydown", (event) => {
    const moves = { ArrowLeft: -1, ArrowRight: 1, Home: "first", End: "last" };
    const move = moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const tabs = [...list.querySelectorAll('[role="tab"]')].filter((tab) => !tab.disabled);
    if (!tabs.length) return;
    const at = tabs.indexOf(document.activeElement);
    const next =
      move === "first"
        ? 0
        : move === "last"
          ? tabs.length - 1
          : (Math.max(at, 0) + move + tabs.length) % tabs.length;
    tabs[next].focus();
    choose(tabs[next].value);
  });
}

function closePopover() {
  const pop = $("popover");
  pop.hidden = true;
  pop.classList.remove("wide");
  if (view.selectedFlight !== null && view.tab !== "flight") {
    view.selectedFlight = null;
    renderBand(false);
    drawPending();
  }
}

/// Opens the popover by `anchor`: an element, or where one was before the page redrew it.
function openPopover(anchor, children, wide = false) {
  const pop = $("popover");
  pop.replaceChildren(...children.filter(Boolean));
  pop.classList.toggle("wide", wide);
  pop.hidden = false;
  const box = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  const left = Math.min(box.left, window.innerWidth - width - 12);
  let top = box.bottom + 6;
  if (top + height > window.innerHeight - 12) top = Math.max(12, box.top - height - 6);
  pop.style.left = `${Math.max(12, left)}px`;
  pop.style.top = `${top}px`;
}

function actionButton(text, handler) {
  const button = el("button", null, text);
  button.type = "button";
  button.addEventListener("click", async () => {
    closePopover();
    await handler();
  });
  return button;
}

/// A button that shows whether its setting is on.
function toggle(text, on, handler) {
  const button = actionButton(text, handler);
  button.setAttribute("aria-pressed", String(on));
  return button;
}

/// Changes one operator's own link in the network's settings, as the settings drawer does.
function setLink(number, change) {
  return changeLink(number, change);
}

function operatorMenu(number, anchor) {
  const op = store.operators.find((o) => o.number === number);
  if (!op) return;
  closeMenus();
  const own = link(number);
  const process = el("div", "actions");
  if (op.up) {
    process.append(
      actionButton("Crash and restart", () => fault({ op: "crash", operator: number }, "restart")),
      actionButton("Take down", () => send({ op: "down", operator: number })),
    );
  } else {
    process.append(
      actionButton("Bring back up", () => fault({ op: "up", operator: number }, "restart")),
    );
  }
  const protocol = el("div", "actions");
  protocol.append(
    toggle("Deal failing shares", op.faulty, () =>
      send({ op: "cheat", operator: number, on: !op.faulty }),
    ),
    toggle("Drain", op.draining, () => send({ op: "drain", operator: number, on: !op.draining })),
  );
  // A node takes its drain setting as an input: one that is down cannot.
  const drain = protocol.lastChild;
  able(drain, op.up, "It is down: bring it back up first", "Take no new E3, and finish the ones it holds");
  const chain = el("div", "actions");
  chain.append(
    toggle("Stall its writer", op.stalled, () =>
      send({ op: "stall", operator: number, on: !op.stalled }),
    ),
  );
  for (const secs of [0, 30, 300]) {
    const text = secs ? `reads ${secs} s late` : "reads on time";
    const choice = toggle(text, op.lag === secs, () => send({ op: "lag", operator: number, secs }));
    choice.disabled = op.lag === secs;
    chain.append(choice);
  }
  const network = el("div", "actions");
  network.append(
    toggle("Cut off", Boolean(own?.cut), () => setLink(number, { cut: !own?.cut })),
    actionButton("Its link…", () => openSettings("network")),
  );
  const tickets = el("input");
  tickets.type = "number";
  tickets.min = 0;
  tickets.max = 1000;
  tickets.value = op.tickets;
  const set = actionButton("Set", () =>
    send({ op: "registry", operator: number, tickets: Number(tickets.value) }),
  );
  // Set is for a new balance: the one it holds needs no call.
  const changed = () => {
    const value = Number(tickets.value);
    const valid = tickets.value !== "" && Number.isInteger(value) && value >= 0 && value <= 1000;
    able(set, valid && value !== op.tickets, valid ? `It holds ${op.tickets} already` : "0 to 1,000", `Give it ${value} tickets`);
  };
  tickets.addEventListener("input", changed);
  changed();
  const active = toggle("Active", op.active, () =>
    send({ op: "registry", operator: number, active: !op.active }),
  );
  active.title = op.active
    ? "Active: it may hold a seat. Click to deactivate it"
    : "Inactive: it holds no seat. Click to activate it";
  const registry = el("div", "field-inline");
  registry.append(el("span", null, "Tickets"), tickets, set, active);
  openPopover(
    anchor,
    [
      el("h4", null, `op ${number} · ${op.short}`),
      p(
        `${op.steps} steps journaled; snapshot ${op.snapshot !== null ? `after step ${op.snapshot}` : "not taken yet"}, ${op.since_snapshot} entries after it.`,
        "muted",
      ),
      el("span", "eyebrow group-title", "Its process"),
      process,
      el("span", "eyebrow group-title", "What it does"),
      protocol,
      el("span", "eyebrow group-title", "Its chain access"),
      chain,
      el("span", "eyebrow group-title", "Its network"),
      network,
      el("span", "eyebrow group-title", "In the registry, from the next request"),
      registry,
      el("span", "eyebrow group-title", `Work still owed (${op.outbox.length})`),
      outboxList(op.outbox),
      line(book(BOOK.crash), " ", book(BOOK.draining)),
    ],
    true,
  );
}

/// Sends a fault, then shows the event it caused.
async function fault(command, type) {
  const reply = await send(command);
  if (!reply?.ok) return reply;
  const last = [...store.events].reverse().find((event) => event.type === type);
  if (last) select(last.id, { scroll: true });
  return reply;
}

function flightMenu(id, anchor) {
  const flight = store.flights.find((f) => f.id === id);
  if (!flight) return;
  closeMenus();
  // Redrawing the band replaces the chip: keep where it was.
  const box = anchor.getBoundingClientRect();
  view.selectedFlight = id;
  renderBand(false);
  drawPending();
  const cause = store.byId.get(flight.cause);
  const children = [
    el("h4", null, `${flight.words} → ${operatorName(flight.lane)}`),
    p(`Sent at ${fmt(flight.sent)}, due at ${fmt(flight.due)}.`),
  ];
  if (cause) {
    children.push(line("Sent by ", goto(cause.id, `${operatorName(cause.lane)}'s row`)));
  }
  if (flight.actions.length) children.push(flightActions(flight));
  else if (flight.kind === "chain") {
    children.push(
      p("The reader reads the chain's log in order; change the operator's lag instead.", "muted"),
    );
  } else if (flight.kind === "signature") {
    children.push(p("The operator key answers at once.", "muted"));
  }
  openPopover(box, children);
}

// ---- Requests, worlds and scenarios -------------------------------------------------------

async function requestE3() {
  const reply = await send({ op: "request", terms: structuredClone(prefs.terms) });
  if (!reply?.ok) return;
  view.awaiting = reply.requested;
  toast(
    `E3 ${reply.requested} is requested. Its call lands in a second, and the page follows it from then on.`,
  );
}

/// A new world from the settings, or from `overrides` for a scenario.
async function reset(overrides = {}) {
  stopPlaying();
  const setup = {
    ...prefs.world,
    terms: prefs.terms,
    network: drawer.network ?? store.network ?? undefined,
    timing: drawer.timing ?? store.timing ?? undefined,
    ...overrides,
  };
  // A link to an operator the new world does not have would stop it from starting.
  if (setup.network) {
    const links = setup.network.links.filter((link) => link.operator <= setup.operators);
    setup.network = { ...setup.network, links };
  }
  return send({ op: "reset", setup });
}

/// Defaults for a scenario: the world it is told with, whatever the settings say.
const PLAIN = {
  operators: 4,
  seed: 7,
  snapshot_every: 10,
  tickets: 10,
  terms: {
    size: "minimum",
    compute: 300,
    seed: 4,
    tickets: 99,
    dkg: 10000,
    compute_window: 3600,
    decryption_window: 3600,
  },
  network: { latency: { min: 1, max: 1 }, drop: 0, duplicate: 0, links: [] },
  timing: {
    proving: { min: 1, max: 1 },
    checking: { min: 1, max: 1 },
    fetching: { min: 1, max: 1 },
    inclusion: { min: 1, max: 1 },
  },
};

function party(index) {
  return store.chain.find((request) => request.e3 === 1)?.committee[index];
}

async function until(until) {
  return send({ op: "run", until });
}

// Scenarios start E3 1. Match the actual log, work request or delivery; a call alone does
// not prove anything was published. Node-wide events (restart, catch-up, drain) have no E3.
function logged(name, test = () => true) {
  return (e) => e.e3 === 1 && e.type === "tx" && e.accepted && e.facts.some((fact) => fact.name === name && test(fact));
}

function asked(kind, name, test = () => true) {
  return (e) => e.type === "step" && [...e.deadlines, ...e.effects].some(
    (effect) => effect.e3 === 1 && effect.kind === kind && effect.name === name && test(effect),
  );
}

function watchFor(text, link, matches) {
  return { text, link, matches };
}

function rosterWithoutThird(e) {
  const request = store.chain.find((r) => r.e3 === 1);
  return logged("KeyPublished")(e) && request?.roster.length > 0 && !request.roster.includes(party(2));
}

const SCENARIOS = [
  {
    id: "quiet",
    title: "A quiet E3",
    text: "Four operators, a Minimum committee, nothing goes wrong. Step from the request to the plaintext.",
    watch: [
      watchFor("The chain chooses the committee.", BOOK.finalize, logged("CommitteeFinalized")),
      watchFor("A dealer sends encrypted shares to its peers.", BOOK.shares, asked("gossip", "Shares")),
      watchFor("A member accepts the roster of dealers whose shares count.", BOOK.roster, asked("note", "RosterAccepted")),
      watchFor("The chain accepts the committee key.", BOOK.committeeKey, logged("KeyPublished")),
      watchFor("The chain accepts the plaintext.", BOOK.plaintext, logged("StageChanged", (f) => f.detail === "Complete")),
    ],
    run: async () => {
      must(await reset(PLAIN));
      return "Press Step. The first rows are the request, the seed, and each node's ticket.";
    },
  },
  {
    id: "aggregator-crash",
    title: "Crash the aggregator in the middle of the DKG",
    text: "The first member in committee order, party 0, crashes while dealing its shares. Its journal rebuilds its state; its outbox keeps the work it had yet to finish.",
    watch: [
      watchFor("Replay rebuilds the state the aggregator stopped in.", BOOK.restart,
        (e) => e.type === "restart" && e.lane === party(0) && e.matches === true),
      watchFor("After catching up, it starts dealing its shares again.", BOOK.outbox,
        (e) => e.type === "caught_up" && e.lane === party(0) && e.owed.some((fx) => fx.e3 === 1 && fx.name === "MakeShares")),
      watchFor("The committee key reaches the chain.", BOOK.committeeKey, logged("KeyPublished")),
    ],
    run: async () => {
      must(await reset(PLAIN));
      must(await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" }));
      must(await until({ kind: "time", at: 106 }));
      must(await fault({ op: "crash", operator: party(0) }, "restart"));
      return `op ${party(0)} crashed while its shares were being dealt. Once the reader has caught up, the outbox runs the job again.`;
    },
  },
  {
    id: "dealer-cheats",
    title: "A dealer cheats",
    text: "Party 1 deals shares with a failing proof. The others check the evidence and vote; the chain can expel the dealer.",
    watch: [
      watchFor("A recipient finds a failing proof in the shares it was dealt.", BOOK.accusations,
        (e) => e.e3 === 1 && e.input?.name === "SharesChecked" && asked("note", "ProofFailed")(e)),
      watchFor("A member gets its vote signed and sends it with the accusation.", BOOK.voters,
        (e) => e.e3 === 1 && e.input?.kind === "signed" && e.input.name === "Vote" && asked("gossip", "Accusation")(e)),
      watchFor("A member asks its writer to propose a slash with the collected votes.", BOOK.accusations, asked("submit", "ProposeSlash")),
      watchFor("The chain logs party 1’s expulsion.", BOOK.expulsion,
        logged("MemberExpelled", (f) => f.detail === `op ${party(1)}`)),
    ],
    run: async () => {
      must(await reset(PLAIN));
      must(await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" }));
      must(await send({ op: "cheat", operator: party(1), on: true }));
      return `op ${party(1)} will deal shares with a failing proof. Follow the accusation and votes in Watch.`;
    },
  },
  {
    id: "writer-stalls",
    title: "The key publisher's writer stalls",
    text: "Party 0 makes the key but cannot reach the chain. After its 40-minute budget, the next member publishes.",
    watch: [
      watchFor("The first aggregator asks to publish; its writer holds the call.", BOOK.outbox,
        (e) => e.lane === party(0) && asked("submit", "PublishCommittee", (fx) => fx.status === "held")(e)),
      watchFor("Another member takes over on its own clock.", BOOK.failover,
        (e) => stepFor(e, 1)?.handovers?.some((h) => h.part === "dkg-8" && h.took_over)),
      watchFor("The chain accepts a different member’s key publication.", BOOK.committeeKey,
        (e) => logged("KeyPublished")(e) && e.from_lane !== party(0)),
    ],
    run: async () => {
      must(await reset(PLAIN));
      must(await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" }));
      must(await send({ op: "stall", operator: party(0), on: true }));
      return `op ${party(0)}'s calls now stay in its outbox. Run to "has its key published" to see who takes over.`;
    },
  },
  {
    id: "member-down",
    title: "A member is down through the DKG",
    text: "Party 2 goes down as the committee forms. Run to the published key to see which dealers contributed to it, then bring the member back up from its lane.",
    watch: [
      watchFor("Party 2 goes down.", BOOK.crash, (e) => e.type === "offline" && e.lane === party(2)),
      watchFor("A message for that member is lost while it is down.", BOOK.resend,
        (e) => e.e3 === 1 && e.type === "lost" && e.lane === party(2) && e.reason === "it was down"),
      watchFor("The chain accepts a key whose roster leaves party 2 out.", BOOK.roster, rosterWithoutThird),
      watchFor("After you bring it back up, its reader catches up.", BOOK.restart,
        (e) => e.type === "caught_up" && e.lane === party(2)),
    ],
    run: async () => {
      must(await reset(PLAIN));
      must(await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" }));
      must(await send({ op: "down", operator: party(2) }));
      return `op ${party(2)} is down: gossip to it is lost. Bring it back up from its menu, and watch it catch up.`;
    },
  },
  {
    id: "network-split",
    title: "The network splits",
    text: "Party 2 is cut off from the others, but keeps running. Its messages never cross, and the roster forms without it.",
    watch: [
      watchFor("The split stops a message on its way to or from party 2.", BOOK.resend,
        (e) => e.e3 === 1 && e.type === "lost" && e.reason.includes("split") && [e.lane, e.input.from].includes(party(2))),
      watchFor("The isolated member still runs its own timer.", BOOK.clock,
        (e) => e.input?.kind === "tick" && e.lane === party(2) && e.e3 === 1 && e.part?.startsWith("dkg-")),
      watchFor("The published roster leaves the isolated member out.", BOOK.roster, rosterWithoutThird),
    ],
    run: async () => {
      must(await reset(PLAIN));
      must(await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" }));
      must(await setLink(party(2), { cut: true }));
      return `op ${party(2)} is on the other side of a split: look for "the network is split" in its lane.`;
    },
  },
  {
    id: "operator-drains",
    title: "An operator drains",
    text: "op 4 takes no new E3 before the seed arrives, so it submits no ticket and another operator gets its seat.",
    watch: [
      watchFor("op 4 takes the instruction to stop accepting new E3s.", BOOK.draining,
        (e) => e.lane === 4 && e.input?.kind === "drain" && e.input.detail === "take new E3s: false"),
      watchFor("Another operator submits a ticket.", BOOK.selection,
        (e) => e.lane !== 4 && asked("submit", "SubmitTicket")(e)),
      watchFor("The committee forms without op 4.", BOOK.finalize,
        (e) => logged("CommitteeFinalized")(e) && !store.chain.find((r) => r.e3 === 1).committee.includes(4)),
    ],
    run: async () => {
      must(await reset(PLAIN));
      must(await send({ op: "drain", operator: 4, on: true }));
      return "op 4 drains: step through the seed and the tickets, then look at the committee.";
    },
  },
  {
    id: "slow-proofs",
    title: "Slow proofs",
    text: "Making a proof takes 2 to 10 minutes; checking one takes seconds. Watch how long the committee waits for each.",
    watch: [
      watchFor("An encryption key and its proof come back at least two minutes after they were requested.", BOOK.proving,
        (e) => e.e3 === 1 && e.input?.name === "EncryptionKeyMade" && e.at - e.sent >= 120),
      watchFor("Another member checks an encryption key in seconds.", BOOK.keys,
        (e) => e.e3 === 1 && e.input?.name === "EncryptionKeyChecked" && e.at - e.sent < 60),
      watchFor("The committee key is accepted on chain.", BOOK.committeeKey, logged("KeyPublished")),
    ],
    run: async () => {
      const timing = { ...PLAIN.timing, proving: { min: 120, max: 600 } };
      must(await reset({ ...PLAIN, timing }));
      return 'Run to "has its key published": the gaps between rows are the proofs being made.';
    },
  },
  {
    id: "no-ciphertext",
    title: "The requester never computes",
    text: "The key is published but no ciphertext comes. The nodes mark the E3 failed in turns, settle it, and let it go.",
    watch: [
      watchFor("The key is published; the ciphertext is due next.", BOOK.decryption, logged("KeyPublished")),
      watchFor("The computation deadline passes and the chain logs the failure.", BOOK.turns,
        logged("Failed", (f) => f.detail === "ComputeTimeout")),
      watchFor("The chain settles the failure.", BOOK.fails, logged("FailureSettled")),
      watchFor("A member lets the failed E3 go.", BOOK.leaving,
        (e) => {
          const change = stepFor(e, 1);
          return change?.before === "the E3 failed" && change.after === null;
        }),
    ],
    run: async () => {
      must(await reset({ ...PLAIN, terms: { ...PLAIN.terms, compute: null } }));
      return 'Run to "fails", then to "is let go by every node".';
    },
  },
  {
    id: "lossy-micro",
    title: "A lossy network and a Micro committee",
    text: "Nine of ten operators form the committee. Gossip can be lost, delayed or delivered twice. A sender repeats messages that are still useful.",
    watch: [
      watchFor("The network loses a message.", BOOK.resend, (e) => e.e3 === 1 && e.type === "lost" && e.reason === "the network lost it"),
      watchFor("A node sends a previously announced message again.", BOOK.resend,
        (e) => e.type === "step" && [...e.deadlines, ...e.effects].some((fx) => fx.e3 === 1 && fx.repeated)),
      watchFor("The chain accepts the committee key.", BOOK.committeeKey, logged("KeyPublished")),
      watchFor("The committee publishes the plaintext.", BOOK.plaintext, logged("StageChanged", (f) => f.detail === "Complete")),
    ],
    run: async () => {
      const network = { ...PLAIN.network, latency: { min: 1, max: 3 }, drop: 0.1, duplicate: 0.2 };
      const terms = { ...PLAIN.terms, size: "micro" };
      must(await reset({ ...PLAIN, operators: 10, terms, network }));
      return "Look for red crosses on the wires: messages that never arrived.";
    },
  },
  {
    id: "small-committee",
    title: "A Small committee",
    text: "The lottery seats 19 of 22 operators, 14 dealers contribute to the key, and 10 shares decrypt. Use Run to for the thousands of deliveries.",
    watch: [
      watchFor("The chain chooses 19 members.", BOOK.finalize,
        (e) => logged("CommitteeFinalized")(e) && store.chain.find((r) => r.e3 === 1).committee.length === 19),
      watchFor("The published key names a roster of 14 dealers.", BOOK.committeeKey,
        (e) => logged("KeyPublished")(e) && store.chain.find((r) => r.e3 === 1).roster.length === 14),
      watchFor("The aggregator starts combining ten checked decryption shares.", BOOK.plaintext,
        (e) => asked("run", "AggregatePlaintext")(e) && store.chain.find((r) => r.e3 === 1).t === 9),
    ],
    run: async () => {
      must(await reset({ ...PLAIN, operators: 22, terms: { ...PLAIN.terms, size: "small" } }));
      return 'Run to "has its committee", then to "has its key published". Each member checks the 18 others, so the DKG takes thousands of deliveries.';
    },
  },
];

function observe(events) {
  if (!view.scenario) return;
  view.scenario.watch.forEach((item, index) => {
    if (view.observations[index]) return;
    const seen = events.find((e) => !e.setup && item.matches(e));
    if (seen) view.observations[index] = seen.id;
  });
}

function followScenario(scenario) {
  view.scenario = scenario;
  view.observations = [];
  observe(store.events);
  if (WORLD === "server") {
    try {
      sessionStorage.setItem("playground-scenario", JSON.stringify({ run: store.run, id: scenario.id }));
    } catch {}
  }
  showTab("watch");
}

/// Scenarios run one at a time: each sets up its world in several commands, which another scenario
/// started meanwhile must not come between.
let scenarios = Promise.resolve();
function runScenario(scenario) {
  const run = scenarios.then(async () => {
    const message = await scenario.run();
    followScenario(scenario);
    return message;
  }).catch((error) => {
    if (!(error instanceof SetupStopped)) throw error;
    // A command the world refused said why already; a run that stopped short says it here.
    if (error.message) toast(error.message, true);
    return null;
  });
  scenarios = run.catch(() => null);
  return run;
}

/// A scenario's setup stops at the first command the world refuses, or at a run that stops short
/// of where the scenario starts: its instructions would describe a world that is not there.
class SetupStopped extends Error {}

function must(reply) {
  if (!reply?.ok) throw new SetupStopped();
  if (reply.ran && !reply.ran.reached) {
    throw new SetupStopped("The scenario stopped: the world did not get to where it starts.");
  }
  return reply;
}

function renderScenarios() {
  const menu = $("scenario-menu");
  menu.append(p("Each one starts a new world, sets the scene and pauses.", "menu-note"));
  for (const scenario of SCENARIOS) {
    const button = el("button", "menu-item");
    button.type = "button";
    button.append(scenario.title, el("small", null, scenario.text));
    button.addEventListener("click", async () => {
      closeMenus();
      const message = await runScenario(scenario);
      if (message) toast(message);
    });
    menu.append(button);
  }
}

/// The book's "See it run" links start a scenario: `/#scenario/dealer-cheats`. This tab names
/// itself, so that each of those links reuses it.
function setUpLinks() {
  window.name = "e3-playground";
  window.addEventListener("hashchange", openLinkedScenario);
  if (WORLD === "server" && !location.hash) {
    // A reload on the desktop reattaches to the same server world. A WebAssembly tab starts fresh.
    try {
      const saved = JSON.parse(sessionStorage.getItem("playground-scenario"));
      if (saved?.run === store.run) {
        const scenario = SCENARIOS.find((s) => s.id === saved.id);
        if (scenario) followScenario(scenario);
      }
    } catch {}
  }
  return openLinkedScenario();
}

async function openLinkedScenario() {
  const id = location.hash.match(/^#scenario\/([\w-]+)$/)?.[1];
  if (!id) return;
  // The link goes first: a reload must not start the scenario again over the world it made.
  history.replaceState(null, "", location.pathname + location.search);
  const scenario = SCENARIOS.find((candidate) => candidate.id === id);
  if (!scenario) return toast(`The playground has no scenario "${id}".`, true);
  if (tourActive()) endTour();
  $("invite").hidden = true;
  closeMenus();
  const message = await runScenario(scenario);
  if (message) toast(message);
}

/// Follows another E3: its lanes, its stage, its cards and its panel.
function focusOn(e3) {
  view.focus = e3;
  layout();
  renderRows();
  renderHeads();
  renderBand(false);
  // The strip, and Run to, whose targets are the focused E3's.
  renderControls();
  view.panelKey = null;
  renderPanel();
}

// ---- Wiring the page ----------------------------------------------------------------------

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem("explorer-theme", theme);
  } catch {}
  for (const button of $("theme").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.value === theme));
  }
}

function help(open) {
  $("help").hidden = !open;
  $("help-button").setAttribute("aria-expanded", String(open));
}

function setUp() {
  setTheme(document.documentElement.dataset.theme);
  $("theme").addEventListener("click", (event) => {
    if (event.target.value) setTheme(event.target.value);
  });
  for (const node of document.querySelectorAll("[data-icon]")) {
    node.innerHTML = ICONS[node.dataset.icon];
  }
  $("step").addEventListener("click", step);
  $("play").addEventListener("click", play);
  $("restart").addEventListener("click", startOver);
  $("follow").addEventListener("click", toggleFollow);
  view.speed = prefs.view.speed ?? 2;
  $("speed").addEventListener("change", (event) => {
    view.speed = Number(event.target.value);
    prefs.view.speed = view.speed;
    savePrefs();
  });
  $("strip").addEventListener("click", () => showTab("e3"));
  $("focus").addEventListener("change", (event) => focusOn(Number(event.target.value)));
  for (const button of document.querySelectorAll("[data-menu]")) {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const panel = $(button.dataset.menu);
      const open = panel.hidden;
      closeMenus(button.dataset.menu);
      closePopover();
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      // A long menu scrolls instead of running off the window, above its button or below.
      if (open) {
        const box = button.getBoundingClientRect();
        const room = panel.classList.contains("menu-up")
          ? box.top - 20
          : window.innerHeight - box.bottom - 20;
        panel.style.maxHeight = `${room}px`;
        // And within its width, however near an edge its button is.
        panel.style.translate = "";
        const rect = panel.getBoundingClientRect();
        const shift = Math.max(8 - rect.left, Math.min(0, window.innerWidth - 8 - rect.right));
        if (shift) panel.style.translate = `${shift}px 0`;
      }
    });
  }
  for (const button of document.querySelectorAll("[data-run]")) {
    button.addEventListener("click", () => {
      closeMenus();
      runTo(button.dataset.run);
    });
  }
  for (const menu of document.querySelectorAll(".menu-panel")) {
    menu.addEventListener("click", (event) => event.stopPropagation());
  }
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".menu")) closeMenus();
    if (!event.target.closest("#popover, .chip, .card-name, #tour")) closePopover();
  });
  $("tabs").addEventListener("click", (event) => {
    if (event.target.value) showTab(event.target.value);
  });
  tablistKeys($("tabs"), showTab);
  $("legend").append(...legendList().childNodes);
  $("help-button").addEventListener("click", () => help(true));
  $("help-close").addEventListener("click", () => help(false));
  $("help").addEventListener("click", (event) => {
    if (event.target === $("help")) help(false);
  });
  const board = $("board");
  board.addEventListener("scroll", () => {
    view.follow = board.scrollHeight - board.scrollTop - board.clientHeight < 60;
  });
  for (const type of ["wheel", "touchstart", "pointerdown"]) {
    board.addEventListener(type, cancelGlide, { passive: true });
  }
  let resizing = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizing);
    resizing = setTimeout(() => {
      if (layout()) {
        renderRows();
        renderHeads();
        renderBand(false);
      }
    }, 120);
  });
  document.addEventListener("keydown", (event) => {
    // The share dialog shows one moment of the run: nothing moves behind it.
    if (!$("share").hidden) return;
    if (event.target.closest("input, select, textarea") || event.metaKey || event.ctrlKey) return;
    if (event.altKey || tourActive()) return;
    // A focused button takes space and Enter itself: the shortcut would act twice.
    if ((event.key === " " || event.key === "Enter") && event.target.closest("button, summary")) return;
    if (event.key === "Escape") {
      closeMenus();
      closePopover();
      help(false);
      closeSettings();
      if (view.selected !== null) select(null);
    } else if (event.key === "ArrowRight" || event.key === "n") {
      event.preventDefault();
      step();
    } else if (event.key === " ") {
      event.preventDefault();
      play();
    } else if (event.key === "j" || event.key === "k") {
      const direction = event.key === "j" ? 1 : -1;
      const id =
        view.selected === null
          ? store.events.findLast(visible)?.id
          : neighbour(view.selected, direction, false);
      if (id !== null && id !== undefined) select(id, { scroll: true });
    } else if (event.key === "f") {
      toggleFollow();
    } else if (event.key === "?") {
      help(true);
    }
  });
  renderScenarios();
  setUpSettings();
  setUpTour();
  layout();
  // The first state is read in the commands' line: no command's answer comes before it, and
  // none is overtaken by it.
  const loaded = queue.then(load);
  queue = loaded.catch(() => null);
  loaded.then(setUpLinks);
}

document.addEventListener("DOMContentLoaded", setUp);
