"use strict";

// The playground's page. The server holds the world; this page draws it and sends commands.
// Each column is a lane (the chain, then one per operator), time runs down, and each row is one
// thing the world delivered. Wires join a row to the row that sent what it delivered.

const $ = (id) => document.getElementById(id);
const ROW_H = 26;
const GAP_H = 18;
const TIME_W = 66;
const MIN_LANE = 150;
const MAX_LANE = 250;
/// Time jumps longer than this get a marker between rows.
const GAP_SECS = 60;
const STAGES = ["Requested", "CommitteeFinalized", "KeyPublished", "CiphertextReady", "Complete"];
const STAGE_NAMES = {
  Requested: "Requested",
  CommitteeFinalized: "Committee",
  KeyPublished: "Key",
  CiphertextReady: "Ciphertext",
  Complete: "Complete",
  Failed: "Failed",
};

/// Sections of the book that explain what the page shows, beside the ones the server sends with
/// each value.
const BOOK = {
  step: ["03-the-machine", "one-step", "3 · One step"],
  effects: ["03-the-machine", "effects", "3 · Effects"],
  commit: ["04-durability", "one-step-one-transaction", "4 · One step, one transaction"],
  outbox: ["04-durability", "the-outbox", "4 · The outbox"],
  restart: ["04-durability", "a-restart", "4 · A restart"],
  crash: ["04-durability", "what-a-crash-costs", "4 · What a crash costs"],
  rule: ["07-messages", "one-rule-decides-what-happens-to-a-message", "7 · One rule decides"],
  admission: ["07-messages", "admission-who-may-say-what", "7 · Admission"],
  hold: ["07-messages", "the-hold-waiting-for-the-chain", "7 · The hold"],
  resend: ["07-messages", "sending-again", "7 · Sending again"],
  failover: ["08-dkg", "failover", "8 · Failover"],
  owed: ["11-endings", "how-long-an-effect-is-owed", "11 · How long an effect is owed"],
  turns: ["11-endings", "duties-and-turns", "11 · Duties and turns"],
  leaving: ["11-endings", "leaving", "11 · Leaving"],
  stages: ["01-what-a-ciphernode-does", "the-stages-of-an-e3", "1 · The stages of an E3"],
  sim: ["17-testing", "the-simulator", "17 · The simulator"],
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
  operators: [],
  chain: [],
  flights: [],
  events: [],
  byId: new Map(),
  /// The event that delivered each item.
  consumer: new Map(),
};

const view = {
  focus: null,
  selected: null,
  tab: "step",
  rows: [],
  rowOf: new Map(),
  rowEls: new Map(),
  height: 0,
  width: 0,
  laneW: 170,
  lanes: 0,
  lastTime: null,
  follow: true,
  playing: false,
  speed: 2,
  seenFlights: new Set(),
  selectedFlight: null,
  panelKey: null,
  inspection: null,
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
  return `${fmt(Math.round(n / 360) / 10)} h`;
}

function book(link) {
  if (!link) return null;
  const [page, section, title] = Array.isArray(link) ? link : [link.page, link.section, link.title];
  const anchor = el("a", "book", title);
  anchor.href = `/explorer/#book/${page}/${section}`;
  anchor.target = "_blank";
  anchor.rel = "noopener";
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
  queue = queue.then(() => post(command, options)).catch(() => null);
  return queue;
}

async function post(command, { animate = false } = {}) {
  let reply;
  try {
    const response = await fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ since: store.cursor, run: store.run ?? 0, command }),
    });
    reply = await response.json();
  } catch {
    toast("The playground does not answer. Is e3-playground still running?", true);
    stopPlaying();
    return null;
  }
  if (reply.state) absorb(reply.state, animate);
  if (!reply.ok) toast(reply.error ?? "That did not work.", true);
  return reply;
}

async function load() {
  try {
    const response = await fetch(`/api/state?since=${store.cursor}&run=${store.run ?? 0}`);
    absorb(await response.json(), false);
  } catch {
    toast("The playground does not answer. Is e3-playground still running?", true);
  }
}

function absorb(state, animate) {
  const fresh = state.run !== store.run;
  if (fresh) {
    store.events = [];
    store.byId.clear();
    store.consumer.clear();
    view.selected = null;
    view.focus = null;
    view.seenFlights.clear();
    view.inspection = null;
    view.panelKey = null;
    closePopover();
  }
  Object.assign(store, {
    run: state.run,
    cursor: state.cursor,
    now: state.now,
    next: state.next,
    setup: state.setup,
    network: state.network,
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
    added.push(event);
  }
  if (view.focus === null || !store.chain.some((r) => r.e3 === view.focus)) {
    view.focus = store.chain.length ? store.chain[store.chain.length - 1].e3 : null;
  }
  const moved = layout();
  if (fresh || moved) {
    renderRows();
  } else {
    appendRows(added, animate && added.length <= 8);
  }
  renderHeads();
  renderBand(animate);
  renderControls();
  renderPanel();
  if (view.follow && added.length) scrollToEnd();
}

// ---- Layout -------------------------------------------------------------------------------

function laneIndex(lane) {
  if (lane === 0) return 0;
  const index = store.operators.findIndex((op) => op.number === lane);
  return index < 0 ? 0 : index + 1;
}

function laneX(lane) {
  return TIME_W + (laneIndex(lane) + 0.5) * view.laneW;
}

/// Fits the lanes to the board. Whether the geometry changed.
function layout() {
  const board = $("board");
  const lanes = store.operators.length + 1;
  const available = board.clientWidth - TIME_W;
  const laneW = Math.max(MIN_LANE, Math.min(MAX_LANE, Math.floor(available / lanes)));
  const width = Math.max(TIME_W + lanes * laneW, board.clientWidth);
  const changed = laneW !== view.laneW || lanes !== view.lanes || width !== view.width;
  view.laneW = laneW;
  view.lanes = lanes;
  view.width = width;
  document.documentElement.style.setProperty("--lane-w", `${laneW}px`);
  return changed;
}

function scrollToEnd() {
  const board = $("board");
  board.scrollTop = board.scrollHeight;
}

// ---- Rows ---------------------------------------------------------------------------------

function idleTick(event) {
  return (
    event.type === "step" &&
    event.input.kind === "tick" &&
    !event.deadlines.length &&
    !event.effects.length &&
    !event.stopped.length
  );
}

function visible(event) {
  if (event.setup) return event.type === "tx";
  return true;
}

function quiet(event) {
  if (idleTick(event) || event.type === "refused") return true;
  return store.chain.length > 1 && event.e3 !== null && event.e3 !== view.focus;
}

function renderRows() {
  view.rows = [];
  view.rowOf.clear();
  view.rowEls.clear();
  view.height = 0;
  view.lastTime = null;
  $("rows").replaceChildren();
  $("wires").replaceChildren(svg("g", "settled"), svg("g", "pending"));
  appendRows(store.events, false);
  markSelection();
}

function appendRows(events, animate) {
  const fragment = document.createDocumentFragment();
  const wires = $("wires").querySelector(".settled");
  const fresh = [];
  for (const event of events) {
    if (!visible(event)) continue;
    let top = view.height;
    const gap = view.lastTime !== null ? event.at - view.lastTime : 0;
    if (gap > GAP_SECS) {
      fragment.append(gapMarker(top, gap));
      top += GAP_H;
    }
    const index = view.rows.length;
    view.rows.push({ event, top });
    view.rowOf.set(event.id, index);
    const row = rowElement(event, top, event.at !== view.lastTime, animate);
    view.rowEls.set(event.id, row);
    fragment.append(row);
    view.height = top + ROW_H;
    view.lastTime = event.at;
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
  const node = el("div", "gap", `${seconds(gap)} pass with nothing to deliver`);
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
  const label = el("span", "label");
  label.append(...labelParts(event));
  const right = view.width - x;
  const left = x - TIME_W;
  if (right >= left || right > 300) {
    label.style.left = `${x + 12}px`;
    label.style.maxWidth = `${right - 20}px`;
  } else {
    label.classList.add("end");
    label.style.right = `${right + 12}px`;
    label.style.maxWidth = `${left - 20}px`;
  }
  row.title = rowTitle(event);
  row.append(time, mark, label);
  row.addEventListener("click", () => select(event.id));
  return row;
}

const FX_WORDS = {
  run: "Run",
  sign: "Sign",
  gossip: "Gossip",
  submit: "Submit",
  fetch: "Fetch",
  fetch_blobs: "Fetch",
  read: "Read",
  note: "Note",
};

function chips(effects, deadline) {
  return effects.map((effect) => {
    const chip = el("i", `fx ${effect.kind}`, `${FX_WORDS[effect.kind] ?? effect.kind} ${effect.name}`);
    if (deadline) chip.classList.add("deadline");
    if (effect.status === "held") chip.classList.add("held");
    return chip;
  });
}

function labelParts(event) {
  const parts = [];
  const name = (text) => parts.push(el("span", "name", text));
  const muted = (text) => parts.push(el("span", "detail", text));
  switch (event.type) {
    case "step": {
      name(event.input.name);
      if (event.input.from !== null && event.input.from !== undefined) {
        parts.push(el("span", "from", ` ← op ${event.input.from}`));
      }
      if (event.admission === "Hold") muted(" · held for a chain fact");
      const all = [...chips(event.deadlines, true), ...chips(event.effects, false)];
      if (all.length > 5) {
        parts.push(...all.slice(0, 4));
        muted(` +${all.length - 4}`);
      } else if (all.length) {
        parts.push(...all);
      } else if (event.input.kind === "tick") {
        muted(" · nothing due");
      } else {
        muted(" · no effects");
      }
      break;
    }
    case "tx":
      if (event.setup) {
        name("Registry");
        muted(` · ${event.detail}: ${event.facts.length} facts, read by every node at 0`);
        break;
      }
      name(`${event.from} → ${event.name}`);
      if (!event.accepted) muted(` · refused: ${event.reason}`);
      else if (event.facts.length) muted(` ⇒ ${event.facts.map((f) => f.name).join(", ")}`);
      else muted(" · taken, nothing logged");
      break;
    case "refused":
      name(event.input.name);
      if (event.input.from) parts.push(el("span", "from", ` ← op ${event.input.from}`));
      muted(` · refused before the journal (${event.verdict})`);
      break;
    case "lost":
      name(event.input.name);
      muted(` · lost: ${event.reason}`);
      break;
    case "restart":
      name(event.why === "crash" ? "Crash, restart" : "Back up");
      muted(
        ` · replayed ${event.replayed} entries${event.matches === true ? ", same state" : ""} · ${event.pending.length} in the outbox`,
      );
      break;
    case "caught_up":
      name("Caught up");
      muted(` · ${event.owed.length} owed effects run again, ${event.over.length} no longer owed`);
      break;
    case "offline":
      name("Down");
      muted(event.abandoned.length ? ` · ${event.abandoned.length} results die with it` : "");
      break;
    case "note":
      muted(event.text);
      break;
  }
  return parts;
}

function rowTitle(event) {
  const where = operatorName(event.lane);
  switch (event.type) {
    case "step":
      return `${where} at ${event.at}: ${event.input.kind} ${event.input.name}. ${event.input.detail}`;
    case "tx":
      return `${event.from} → ${event.name} at ${event.at}: ${event.detail}`;
    default:
      return `${where} at ${event.at}`;
  }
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
  return { x: laneX(row.event.lane), y: row.top + ROW_H / 2 };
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
};

/// Dashed wires for what is still in flight: from the row that sent it to the foot of its lane.
function drawPending() {
  const group = $("wires").querySelector(".pending");
  if (!group) return;
  const bottom = view.height + 14;
  const paths = [];
  for (const flight of store.flights) {
    if (flight.cause === null || flight.cause === undefined) continue;
    const from = view.rowOf.get(flight.cause);
    if (from === undefined) continue;
    const a = point(view.rows[from]);
    const b = { x: laneX(flight.lane), y: bottom };
    const path = svg("path", `wire pending ${FLIGHT_WIRE[flight.kind] ?? "other"}`);
    path.setAttribute("d", curve(a, b));
    path.dataset.from = flight.cause;
    path.dataset.flight = flight.id;
    if (flight.cause === view.selected) path.classList.add("hot");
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
    for (const fact of event.facts) items.push(...fact.items);
  } else if (event.type === "caught_up") {
    for (const effect of event.owed) items.push(...effect.items);
  }
  return items.map((item) => store.consumer.get(item)).filter((id) => id !== undefined);
}

function select(id, { scroll = false } = {}) {
  view.selected = id;
  view.tab = "step";
  view.inspection = null;
  markSelection();
  renderPanel();
  renderHeads();
  if (scroll && id !== null) {
    const row = view.rowEls.get(id);
    if (row) {
      view.follow = false;
      row.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
}

function markSelection() {
  for (const row of $("rows").querySelectorAll(".row.selected, .row.related")) {
    row.classList.remove("selected", "related");
  }
  const id = view.selected;
  $("board").classList.toggle("focused", id !== null);
  for (const wire of $("wires").querySelectorAll(".wire")) {
    const hot = id !== null && (Number(wire.dataset.from) === id || Number(wire.dataset.to) === id);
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
  const index = view.rowOf.get(id);
  const lane = store.byId.get(id)?.lane;
  if (index === undefined) return null;
  for (let i = index + direction; i >= 0 && i < view.rows.length; i += direction) {
    const event = view.rows[i].event;
    if (!sameLane || event.lane === lane) return event.id;
  }
  return null;
}

// ---- Lane heads ---------------------------------------------------------------------------

function focusRequest() {
  return store.chain.find((request) => request.e3 === view.focus) ?? null;
}

function renderHeads() {
  const heads = $("heads");
  heads.style.width = `${view.width}px`;
  const corner = el("div", "corner");
  corner.append(el("span", "eyebrow", "time"));
  const selectedLane = store.byId.get(view.selected)?.lane;
  heads.replaceChildren(
    corner,
    chainCard(selectedLane === 0),
    ...store.operators.map((op) => operatorCard(op, selectedLane === op.number)),
  );
}

function chainCard(selected) {
  const card = el("div", selected ? "card selected" : "card");
  const title = el("div", "card-title");
  title.append(el("span", "card-role", "Chain"));
  card.append(title, el("div", "card-meta", `block ${fmt(store.now)}`));
  const request = focusRequest();
  if (request) {
    card.append(el("div", "card-phase", `E3 ${request.e3} · ${request.stage}`));
    const over = ["Complete", "Failed"].includes(request.stage);
    card.append(
      el("div", "card-meta", over ? `${request.holders.length} nodes still hold it` : `deadline ${fmt(request.deadline)}`),
    );
  }
  return card;
}

function role(op, request) {
  const mine = op.e3s.find((e) => e.e3 === request?.e3);
  if (!request || !mine) return "";
  const parts = [];
  if (mine.party !== null && mine.party !== undefined) {
    parts.push(`party ${mine.party}`);
    if (mine.roster) parts.push("roster");
    if (mine.expelled) parts.push("expelled");
  } else if (request.committee.length) {
    parts.push("not selected");
  } else if (mine.ticket) {
    parts.push("ticket in");
  } else {
    parts.push("candidate");
  }
  if (request.key_by === op.number) parts.push("published the key");
  if (request.plaintext_by === op.number) parts.push("published the plaintext");
  return parts.join(" · ");
}

function operatorCard(op, selected) {
  const card = el("div", selected ? "card selected" : "card");
  const title = el("div", "card-title");
  const dot = el("span", op.up ? (op.recovering ? "dot recovering" : "dot") : "dot down");
  dot.title = op.up ? (op.recovering ? "up, catching up with the chain" : "up") : "down";
  const name = el("button", "card-name", `op ${op.number}`);
  name.type = "button";
  name.title = `${op.address}\nFaults and outbox`;
  name.addEventListener("click", (event) => operatorMenu(op.number, event.currentTarget));
  title.append(dot, name);
  card.append(title);
  const request = focusRequest();
  const mine = op.e3s.find((e) => e.e3 === request?.e3);
  const roleText = role(op, request);
  const roleLine = el("div", "card-role", roleText || " ");
  roleLine.title = roleText;
  card.append(roleLine);
  const phase = !request
    ? "waiting for a request"
    : (mine?.phase ?? (mine?.ended ? "let the E3 go" : op.up ? "holds no state for it" : "down"));
  const phaseLine = el("div", "card-phase", phase);
  phaseLine.title = phase;
  card.append(phaseLine);
  const deadline = op.next_deadline !== null ? ` · ⏱ ${fmt(op.next_deadline)}` : "";
  const meta = el("div", "card-meta", `step ${op.steps} · outbox ${op.outbox.length}${deadline}`);
  meta.title = `${op.since_snapshot} journal entries after the snapshot${op.snapshot !== null ? ` taken after step ${op.snapshot}` : ""}`;
  card.append(meta);
  const badges = el("div", "badges");
  if (!op.up) badges.append(el("span", "badge fault", "down"));
  if (op.recovering) badges.append(el("span", "badge chain", "catching up"));
  if (op.stalled) badges.append(el("span", "badge fault", "writer stalled"));
  if (op.faulty) badges.append(el("span", "badge fault", "cheats"));
  if (op.lag) badges.append(el("span", "badge chain", `reads ${op.lag} s late`));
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
};

function flightText(flight) {
  const from = flight.from !== null && flight.from !== undefined && flight.from !== flight.lane;
  const origin = from ? (flight.from === 0 ? " ← chain" : ` ← op ${flight.from}`) : "";
  return `${FLIGHT_ICON[flight.kind] ?? "·"} ${flight.name}${origin}`;
}

function renderBand(animate) {
  const band = $("band");
  band.style.width = `${view.width}px`;
  const corner = el("div", "corner");
  corner.append(el("div", "eyebrow", "in flight"), el("div", null, fmt(store.flights.length)));
  const lanes = [0, ...store.operators.map((op) => op.number)];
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
      chip.title = `${flight.detail}\nsent at ${flight.sent}, due at ${flight.due}${flight.id === next ? " (next)" : ""}`;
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

// ---- Controls -----------------------------------------------------------------------------

function renderControls() {
  $("now").textContent = fmt(store.now);
  $("next").textContent =
    store.next === null
      ? "nothing in flight"
      : `next at ${fmt(store.next)} · ${fmt(store.flights.length)} in flight`;
  const idle = store.next === null;
  $("step").disabled = idle;
  if (idle && view.playing) stopPlaying();
  $("play").textContent = view.playing ? "Pause" : "Play";
  $("play").setAttribute("aria-pressed", view.playing);
  const focus = $("focus");
  const options = store.chain.map((request) => {
    const option = el("option", null, `${request.e3} · ${request.size}`);
    option.value = request.e3;
    return option;
  });
  focus.replaceChildren(...options);
  if (view.focus !== null) focus.value = view.focus;
  renderStrip();
}

function renderStrip() {
  const strip = $("strip");
  const request = focusRequest();
  if (!request) return strip.replaceChildren(el("span", "stage", "No E3 yet"));
  const reached = new Map(request.stages);
  const failed = request.stage === "Failed";
  const stages = failed
    ? [...STAGES.filter((stage) => reached.has(stage)), "Failed"]
    : STAGES;
  strip.replaceChildren(
    ...stages.map((stage) => {
      const at = reached.get(stage);
      const node = el("span", "stage");
      if (at !== undefined) node.classList.add("done");
      if (stage === request.stage) node.classList.add(failed ? "failed" : "now");
      node.append(el("b", null, STAGE_NAMES[stage]), el("span", null, at !== undefined ? fmt(at) : "—"));
      node.title =
        stage === "Failed" && request.failed ? `Failed: ${request.failed}` : `${stage}${at !== undefined ? ` at ${at}` : ""}`;
      return node;
    }),
  );
}

function stopPlaying() {
  view.playing = false;
  $("play").textContent = "Play";
  $("play").setAttribute("aria-pressed", "false");
}

async function play() {
  if (view.playing) return stopPlaying();
  view.playing = true;
  view.follow = true;
  renderControls();
  while (view.playing) {
    const reply = await send({ op: "step", count: 1 }, { animate: true });
    if (!reply || !reply.ok || !reply.ran || reply.ran.steps === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 1000 / view.speed));
  }
  stopPlaying();
}

async function step() {
  view.follow = true;
  const reply = await send({ op: "step", count: 1 }, { animate: true });
  const last = store.events[store.events.length - 1];
  if (reply?.ok && last && view.selected !== null) select(last.id);
}

async function runTo(spec) {
  const [kind, value] = spec.split(":");
  const e3 = view.focus ?? 1;
  const until = {
    fact: { kind: "fact" },
    stage: { kind: "stage", e3, stage: value },
    ended: { kind: "ended", e3 },
    time: { kind: "time", at: store.now + Number(value) },
    idle: { kind: "idle" },
  }[kind];
  stopPlaying();
  view.follow = true;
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

function closePopover() {
  $("popover").hidden = true;
  if (view.selectedFlight !== null) {
    view.selectedFlight = null;
    renderBand(false);
  }
}

function openPopover(anchor, children) {
  const pop = $("popover");
  pop.replaceChildren(...children);
  pop.hidden = false;
  const box = anchor.getBoundingClientRect();
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  let left = Math.min(box.left, window.innerWidth - width - 12);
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

function operatorMenu(number, anchor) {
  const op = store.operators.find((o) => o.number === number);
  if (!op) return;
  closeMenus();
  const actions = el("div", "actions");
  if (op.up) {
    actions.append(
      actionButton("Crash and restart", () => fault({ op: "crash", operator: number }, "restart")),
      actionButton("Take down", () => send({ op: "down", operator: number })),
    );
  } else {
    actions.append(actionButton("Bring back up", () => fault({ op: "up", operator: number }, "restart")));
  }
  actions.append(
    actionButton(op.stalled ? "Unstall its writer" : "Stall its chain writer", () =>
      send({ op: "stall", operator: number, on: !op.stalled }),
    ),
    actionButton(op.faulty ? "Deal honestly" : "Deal failing shares", () =>
      send({ op: "cheat", operator: number, on: !op.faulty }),
    ),
  );
  const lag = el("div", "actions");
  for (const secs of [0, 30, 300]) {
    const button = actionButton(secs ? `${secs} s` : "none", () =>
      send({ op: "lag", operator: number, secs }),
    );
    if (op.lag === secs) button.setAttribute("aria-pressed", "true");
    lag.append(button);
  }
  const outbox = el("ul", "outbox");
  for (const entry of op.outbox) {
    const item = el("li");
    const kind = FX_WORDS[entry.kind] ?? entry.kind;
    item.append(el("span", "muted", entry.key), el("span", null, `${kind} ${entry.name}`), el("span", "state", entry.state));
    outbox.append(item);
  }
  openPopover(anchor, [
    el("h4", null, `op ${number} · ${op.short}`),
    p(
      `${op.steps} steps journaled; snapshot ${op.snapshot !== null ? `after step ${op.snapshot}` : "not taken yet"}, ${op.since_snapshot} entries after it.`,
      "muted",
    ),
    actions,
    el("span", "eyebrow", "Reads the chain late by"),
    lag,
    el("span", "eyebrow", `Outbox (${op.outbox.length})`),
    op.outbox.length ? outbox : p("empty", "muted"),
    line(book(BOOK.crash), " ", book(BOOK.outbox)),
  ]);
}

/// Sends a fault, then shows the restart it caused.
async function fault(command, type) {
  const reply = await send(command);
  if (!reply?.ok) return;
  const last = [...store.events].reverse().find((event) => event.type === type);
  if (last) select(last.id, { scroll: true });
}

const ACTION_TEXT = {
  expedite: "Deliver next",
  delay: "Delay 10 s",
  duplicate: "Duplicate",
  drop: "Drop",
  fail: "Fail the fetch",
};

function flightActions(flight) {
  const actions = el("div", "actions");
  for (const action of flight.actions) {
    actions.append(
      actionButton(ACTION_TEXT[action] ?? action, () =>
        send({ op: "act", item: flight.id, action, secs: 10 }),
      ),
    );
    if (action === "delay") {
      actions.append(
        actionButton("Delay 10 min", () => send({ op: "act", item: flight.id, action, secs: 600 })),
      );
    }
  }
  return actions;
}

function flightMenu(id, anchor) {
  const flight = store.flights.find((f) => f.id === id);
  if (!flight) return;
  closeMenus();
  view.selectedFlight = id;
  renderBand(false);
  const cause = store.byId.get(flight.cause);
  const children = [
    el("h4", null, `${flight.name} → ${operatorName(flight.lane)}`),
    p(flight.detail, "muted"),
    p(`Sent at ${fmt(flight.sent)}, due at ${fmt(flight.due)}.`),
  ];
  if (cause) children.push(line("Sent by ", goto(cause.id, `${operatorName(cause.lane)}'s row at ${fmt(cause.at)}`)));
  if (flight.actions.length) children.push(flightActions(flight));
  else if (flight.kind === "chain") {
    children.push(p("The reader reads the chain's log in order; change the operator's lag instead.", "muted"));
  } else if (flight.kind === "signature") {
    children.push(p("The operator key answers at once.", "muted"));
  }
  openPopover(anchor, children);
}

// ---- The inspector ------------------------------------------------------------------------

function showTab(tab) {
  view.tab = tab;
  view.panelKey = null;
  renderPanel();
}

function renderPanel() {
  for (const button of $("tabs").querySelectorAll("button")) {
    button.setAttribute("aria-selected", String(button.value === view.tab));
  }
  const panel = $("panel");
  const show = (nodes) => panel.replaceChildren(...nodes.filter((node) => node));
  if (view.tab === "e3") return show(e3Panel());
  if (view.tab === "flight") return show(flightPanel());
  // A step's page changes only as what it sent lands.
  const event = store.byId.get(view.selected);
  const landed = event ? consequences(event).length : 0;
  const pending = event ? store.flights.filter((f) => f.cause === event.id).length : 0;
  const key = `${store.run}:${view.selected}:${landed}:${pending}`;
  if (view.panelKey === key) return;
  const same = view.panelKey?.startsWith(`${store.run}:${view.selected}:`);
  const scroll = panel.scrollTop;
  view.panelKey = key;
  show(event ? eventPanel(event) : introPanel());
  panel.scrollTop = same ? scroll : 0;
}

function legend() {
  const list = el("div", "legend");
  for (const [kind, text] of LEGEND) {
    const swatch = el("span", "swatch");
    swatch.append(el("span", `mark ${kind}`));
    list.append(swatch, el("span", null, text));
  }
  return list;
}

function introPanel() {
  return [
    el("h2", null, "One step at a time"),
    p(
      "Press Step to deliver the next thing in flight, or Play. Click a row to see that step: the input, the deadlines it passed, the effects it asked for, what the engine committed, and the outbox after it.",
      "lede",
    ),
    el("h3", "eyebrow", "Marks"),
    legend(),
    el("h3", "eyebrow", "Faults"),
    p(
      "Click an operator's name to crash it, take it down, stall its chain writer, or have it deal shares whose proof fails. Click something in the band below the lanes to drop, delay, duplicate or hurry it. Try ▾ sets up a scenario.",
    ),
    line(book(BOOK.step), " ", book(BOOK.sim)),
  ];
}

function eventPanel(event) {
  switch (event.type) {
    case "step":
      return stepPanel(event);
    case "tx":
      return txPanel(event);
    case "refused":
      return refusedPanel(event);
    case "lost":
      return lostPanel(event);
    case "restart":
      return restartPanel(event);
    case "caught_up":
      return caughtUpPanel(event);
    case "offline":
      return offlinePanel(event);
    default:
      return [el("h2", null, operatorName(event.lane)), p(event.text ?? "", "lede")];
  }
}

function header(title, event) {
  const nav = el("div", "nav-row");
  const navButton = (text, id) => {
    const button = el("button", "btn", text);
    button.type = "button";
    button.disabled = id === null;
    button.addEventListener("click", () => select(id, { scroll: true }));
    return button;
  };
  nav.append(
    navButton("◀ lane", neighbour(event.id, -1, true)),
    navButton("lane ▶", neighbour(event.id, 1, true)),
    navButton("cause", event.cause ?? null),
  );
  return [el("h2", null, title), p(`at ${fmt(event.at)} s · ${event.e3 !== null ? `E3 ${event.e3}` : "no E3"}`, "lede"), nav];
}

function causeLine(event) {
  const cause = store.byId.get(event.cause);
  if (!cause) return null;
  const travel = event.at - event.sent;
  return line(
    `Sent at ${fmt(event.sent)} by `,
    goto(cause.id, `${operatorName(cause.lane)}'s row`),
    travel ? `, ${seconds(travel)} on the way.` : ", in the same second.",
  );
}

const ADMISSION_TEXT = {
  Deliver: "the node uses it now.",
  Fetch: "the node uses it once its blobs are in the store, so it fetches them first.",
  Hold: "it waits in the hold for the chain fact that lets the node judge it.",
};

/// Where an item went: the row that delivered it, still in flight, or nowhere.
function fate(item) {
  const consumer = store.byId.get(store.consumer.get(item));
  if (consumer) {
    const word = consumer.type === "refused" ? "refused by" : consumer.type === "lost" ? "lost to" : "→";
    return [`${word} `, goto(consumer.id, `${operatorName(consumer.lane)} at ${fmt(consumer.at)}`)];
  }
  const flight = store.flights.find((f) => f.id === item);
  if (flight) return [`in flight to ${operatorName(flight.lane)}, due ${fmt(flight.due)}`];
  return ["called off, or dropped"];
}

function effectList(effects) {
  const list = el("ul", "effects");
  for (const effect of effects) {
    const item = el("li", `effect ${effect.kind}`);
    const what = el("span", "what");
    what.append(el("b", null, FX_WORDS[effect.kind] ?? effect.kind), ` ${effect.name}`);
    const sub = el("span", "sub");
    const parts = [effect.detail];
    sub.append(...parts);
    const fates = el("span", "sub");
    const outcomes = effect.items.map(fate);
    outcomes.forEach((outcome, index) => {
      if (index) fates.append(" · ");
      fates.append(...outcome);
    });
    if (effect.lost.length) {
      fates.append(`${outcomes.length ? " · " : ""}lost on the way to ${effect.lost.map((n) => `op ${n}`).join(", ")}`);
    }
    if (effect.status === "held") fates.append("held in the outbox");
    if (effect.status === "done" && !effect.items.length && !effect.lost.length) {
      fates.append(effect.kind === "note" ? "written to the node's notes" : "done at once");
    }
    item.append(el("span", "key", effect.key), what, sub, fates);
    const link = book(effect.link);
    if (link) {
      const linkLine = el("span", "sub");
      linkLine.append(link);
      item.append(linkLine);
    }
    list.append(item);
  }
  return list;
}

function outboxList(entries) {
  if (!entries.length) return p("Empty: nothing is owed.", "muted");
  const list = el("ul", "outbox");
  for (const entry of entries) {
    const item = el("li");
    item.append(el("span", "muted", entry.key), el("span", null, `${FX_WORDS[entry.kind] ?? entry.kind} ${entry.name}`), el("span", "state", entry.state));
    list.append(item);
  }
  return list;
}

function stepPanel(event) {
  const nodes = header(`op ${event.lane} · step ${event.seq}`, event);
  nodes.push(el("h3", "eyebrow", "The input"));
  const input = el("div", "effect");
  input.style.gridTemplateColumns = "22px minmax(0, 1fr)";
  input.style.borderLeft = "0";
  input.style.paddingLeft = "0";
  const swatch = el("span", "swatch");
  swatch.style.position = "relative";
  swatch.style.height = "18px";
  const mark = el("span", `mark ${event.input.kind}`);
  mark.style.left = "50%";
  swatch.append(mark);
  const what = el("span", "what");
  what.append(el("b", null, event.input.kind.replace("_", " ")), ` ${event.input.name}`);
  if (event.input.from) what.append(` from op ${event.input.from}`);
  input.append(swatch, what);
  nodes.push(input);
  if (event.input.detail) nodes.push(p(event.input.detail, "muted"));
  nodes.push(causeLine(event));
  if (event.admission) {
    nodes.push(line(`Admission before the journal: ${event.admission}, ${ADMISSION_TEXT[event.admission] ?? ""} `, book(event.admission === "Hold" ? BOOK.hold : BOOK.rule)));
  }
  if (event.answers) {
    nodes.push(p(`It answers outbox entry ${event.answers}, which ends in this same commit.`));
  }
  nodes.push(line(book(event.input.link)));

  nodes.push(el("h3", "eyebrow", "① Deadlines that had passed"));
  nodes.push(
    event.deadlines.length
      ? effectList(event.deadlines)
      : p("None. Every step applies them first, so a late timer cannot stretch a cutoff.", "muted"),
  );
  nodes.push(line(book(BOOK.step)));

  nodes.push(el("h3", "eyebrow", `② What the input asked for (${event.effects.length})`));
  nodes.push(event.effects.length ? effectList(event.effects) : p("Nothing.", "muted"));
  nodes.push(line(book(BOOK.effects)));

  nodes.push(el("h3", "eyebrow", "The engine"));
  const count = event.deadlines.length + event.effects.length;
  nodes.push(
    p(
      `One transaction: the input with its time, ${count} effect${count === 1 ? "" : "s"} into the outbox${event.answers ? `, the end of entry ${event.answers}` : ""}${event.snapshot ? ", and a snapshot of the whole state" : ""}. Only then do the effects run.`,
    ),
    p(
      event.snapshot
        ? `The snapshot replaced the journal before it; a restart now starts here.`
        : `${event.since_snapshot} journal entr${event.since_snapshot === 1 ? "y" : "ies"} after the latest snapshot (one every ${store.setup?.snapshot_every ?? "?"} steps): a restart replays ${event.since_snapshot === 1 ? "it" : "them"}.`,
      "muted",
    ),
  );
  if (event.stopped.length) {
    nodes.push(
      line(`No longer owed after this step, so the runtime stopped them and ended their entries: ${event.stopped.join(", ")}. `, book(BOOK.owed)),
    );
  }
  nodes.push(line(book(BOOK.commit)));

  nodes.push(el("h3", "eyebrow", `The outbox after the step (${event.outbox.length})`));
  nodes.push(outboxList(event.outbox), line(book(BOOK.outbox)));

  nodes.push(el("h3", "eyebrow", "The node's state"));
  const change = el("div", "change");
  if (event.before === event.after) {
    change.append(el("span", null, event.after ?? "holds no state for this E3"), el("span", "muted", "(unchanged)"));
  } else {
    change.append(
      el("span", null, event.before ?? "nothing"),
      el("span", "arrow", "→"),
      el("b", null, event.after ?? "let the E3 go"),
    );
  }
  nodes.push(change, stateBlock(event));
  return nodes;
}

function stateBlock(event) {
  const holder = el("div");
  const button = el("button", "btn", `Show op ${event.lane}'s state after this step`);
  button.type = "button";
  const render = (data) => {
    holder.replaceChildren(
      p(`Rebuilt by replaying op ${data.operator}'s journal up to step ${data.seq}, as a restart would.`, "muted"),
      tree(data.state),
    );
  };
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const response = await fetch(`/api/inspect?event=${event.id}&run=${store.run}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      view.inspection = { id: event.id, data };
      render(data);
    } catch (error) {
      button.disabled = false;
      toast(error.message || "The state is not available.", true);
    }
  });
  holder.append(button);
  if (view.inspection?.id === event.id) render(view.inspection.data);
  return holder;
}

const KEY_FIELDS = /^(stage|phase|own|aggregation|selection|failure|published|roster|committee|expelled|end|slot):/;

/// `Debug` output as a tree that folds at each brace.
function tree(text) {
  const root = el("div", "tree");
  const stack = [{ node: root, depth: 0 }];
  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const top = stack[stack.length - 1];
    if (/^[}\])],?$/.test(trimmed) && stack.length > 1) {
      stack.pop();
      top.node.parentElement.append(el("div", "close", trimmed));
      continue;
    }
    if (/[{([]$/.test(trimmed)) {
      const details = el("details");
      details.open = stack.length <= 2;
      const summary = el("summary", KEY_FIELDS.test(trimmed) ? "key-line" : null, trimmed);
      const children = el("div", "children");
      details.append(summary, children);
      top.node.append(details);
      stack.push({ node: children });
      continue;
    }
    top.node.append(el("div", KEY_FIELDS.test(trimmed) ? "leaf key-line" : "leaf", trimmed));
  }
  return root;
}

function txPanel(event) {
  if (event.setup) {
    const nodes = [el("h2", null, "The registry, at time 0"), p(event.detail, "lede")];
    nodes.push(
      p(
        "Before any request, the chain lists the operators: each active, with ten tickets, its own bond owner, and enabled; and the slashing manager and vote validity that each request snapshots. Every node reads these facts at time 0 and builds its copy of the registry.",
      ),
    );
    nodes.push(el("h3", "eyebrow", `Facts (${event.facts.length})`));
    const list = el("ul", "list");
    for (const fact of event.facts) list.append(el("li", null, `${fact.name} · ${fact.detail}`));
    nodes.push(list, line(book(event.facts[2]?.link)));
    return nodes;
  }
  const nodes = header(`Chain · block ${fmt(event.at)}`, event);
  nodes.push(el("h3", "eyebrow", "The call"));
  nodes.push(line(el("b", null, `${event.from} → ${event.name}`), ` · ${event.detail}`));
  nodes.push(causeLine(event));
  nodes.push(
    event.accepted
      ? p(event.facts.length ? "The contracts took it and logged:" : "The contracts took it; it logs nothing the nodes read.")
      : line(el("span", "pill bad", "refused"), ` ${event.reason}. The node learns of this only by what the chain logs, or does not.`),
  );
  nodes.push(line(book(event.link)));
  if (event.facts.length) {
    nodes.push(el("h3", "eyebrow", `Logged (${event.facts.length})`));
    for (const fact of event.facts) {
      nodes.push(line(el("b", null, fact.name), ` · ${fact.detail} `, book(fact.link)));
      const reads = el("p", "muted");
      reads.append("Read by ");
      fact.items.forEach((item, index) => {
        if (index) reads.append(" · ");
        reads.append(...fate(item));
      });
      nodes.push(reads);
    }
  }
  return nodes;
}

function refusedPanel(event) {
  const nodes = header(`op ${event.lane} · refused`, event);
  nodes.push(line(el("b", null, `Announced ${event.input.name}`), event.input.from ? ` from op ${event.input.from}` : ""));
  nodes.push(p(event.input.detail, "muted"), causeLine(event));
  nodes.push(
    p(
      event.verdict === "Full"
        ? "Admission could use the message later, but the hold has no room for it. Nothing is journaled; the sender's re-send brings it again."
        : "Admission found no use for the message: it is for an E3 this node does not hold or has ended, or for someone else. Nothing is journaled, so a flood of useless messages writes nothing.",
    ),
    line(book(BOOK.admission), " ", book(BOOK.rule)),
  );
  return nodes;
}

function lostPanel(event) {
  const nodes = header(`${operatorName(event.lane)} · lost`, event);
  const detail = event.input.detail ? ` · ${event.input.detail}` : "";
  const from = event.input.from ? ` from op ${event.input.from}` : "";
  nodes.push(line(el("b", null, `${event.input.kind} ${event.input.name}`), from, detail));
  nodes.push(p(`Lost: ${event.reason}.`), causeLine(event));
  nodes.push(
    p(
      "Gossip has no delivery receipt. The sender sends a message again, now and then, while it is still useful; a node that missed it gets another chance only that way.",
      "muted",
    ),
    line(book(BOOK.resend)),
  );
  return nodes;
}

function restartPanel(event) {
  const nodes = header(`op ${event.lane} · ${event.why === "crash" ? "crash and restart" : "back up"}`, event);
  nodes.push(
    p(
      `The engine opened the store: ${event.snapshot !== null ? `the snapshot taken after step ${event.snapshot}` : "no snapshot, so the genesis state"}, then ${event.replayed} journal entr${event.replayed === 1 ? "y" : "ies"} replayed with their recorded times. Their effects are not run again: they were committed with their steps.`,
    ),
  );
  if (event.matches === true) {
    nodes.push(line(el("span", "pill ok", "same state"), " The rebuilt state equals the state the node stopped in."));
  } else if (event.matches === false) {
    nodes.push(line(el("span", "pill bad", "different"), " The rebuilt state differs from the state the node stopped in."));
  }
  if (event.abandoned.length) {
    nodes.push(el("h3", "eyebrow", "Died with the process"));
    const list = el("ul", "list");
    for (const text of event.abandoned) list.append(el("li", null, text));
    nodes.push(list, p("Their effects stay in the outbox, which runs them again if they are still owed.", "muted"));
  }
  nodes.push(el("h3", "eyebrow", `Recovered from the outbox (${event.pending.length})`));
  nodes.push(outboxList(event.pending));
  nodes.push(
    p(
      `They wait. First the reader catches up with the chain, from the last log the machine applied (${event.catch_up} log${event.catch_up === 1 ? "" : "s"} to read again now), because an E3 may have moved on meanwhile. Then the node runs the effects it still owes and ends the others.`,
    ),
    line(book(BOOK.restart), " ", book(BOOK.crash)),
  );
  return nodes;
}

function caughtUpPanel(event) {
  const nodes = header(`op ${event.lane} · caught up`, event);
  nodes.push(p("The reader has read every confirmed log once since the start. The node now asks its machine which recovered effects it still owes."));
  nodes.push(el("h3", "eyebrow", `Still owed: run again (${event.owed.length})`));
  nodes.push(event.owed.length ? effectList(event.owed) : p("None.", "muted"));
  nodes.push(el("h3", "eyebrow", `No longer owed: ended (${event.over.length})`));
  nodes.push(event.over.length ? effectList(event.over) : p("None.", "muted"));
  nodes.push(line(book(BOOK.restart), " ", book(BOOK.owed)));
  return nodes;
}

function offlinePanel(event) {
  const nodes = header(`op ${event.lane} · down`, event);
  nodes.push(
    p(
      "The process is gone; its store stays. While it is down, gossip sent to it is lost, and the chain goes on without it: its reader reads what it missed when it starts again.",
    ),
  );
  if (event.abandoned.length) {
    nodes.push(el("h3", "eyebrow", "Died with the process"));
    const list = el("ul", "list");
    for (const text of event.abandoned) list.append(el("li", null, text));
    nodes.push(list);
  }
  nodes.push(line(book(BOOK.crash)));
  return nodes;
}

function e3Panel() {
  const request = focusRequest();
  if (!request) return [el("h2", null, "No E3 yet"), p("Request one with New E3 ▾.", "lede")];
  const nodes = [
    el("h2", null, `E3 ${request.e3}`),
    p(`${request.size} committee: N ${request.n}, H ${request.h}, T ${request.t}. Requested at ${fmt(request.requested_at)}.`, "lede"),
  ];
  nodes.push(el("h3", "eyebrow", "Stages on chain"));
  const stages = el("dl", "kv");
  for (const [stage, at] of request.stages) {
    stages.append(el("dt", null, stage), el("dd", null, `at ${fmt(at)}`));
  }
  if (!["Complete", "Failed"].includes(request.stage)) {
    stages.append(el("dt", null, "Times out"), el("dd", null, `after ${fmt(request.deadline)}`));
  }
  nodes.push(stages, line(book(BOOK.stages)));
  const names = (list) => (list.length ? list.map((n) => `op ${n}`).join(", ") : "—");
  nodes.push(el("h3", "eyebrow", "Who"));
  const who = el("dl", "kv");
  const committee = request.committee.length
    ? request.committee.map((n, party) => `${party}: op ${n}`).join(" · ")
    : "not finalized";
  who.append(
    el("dt", null, "Tickets"),
    el("dd", null, names(request.tickets)),
    el("dt", null, "Committee"),
    el("dd", null, committee),
    el("dt", null, "Roster"),
    el("dd", null, names(request.roster)),
    el("dt", null, "Expelled"),
    el("dd", null, names(request.expelled)),
    el("dt", null, "Key by"),
    el("dd", null, request.key_by ? `op ${request.key_by}` : "—"),
    el("dt", null, "Plaintext by"),
    el("dd", null, request.plaintext_by ? `op ${request.plaintext_by}` : "—"),
    el("dt", null, "Still held by"),
    el("dd", null, names(request.holders)),
  );
  nodes.push(who, line(book(BOOK.leaving)));
  const first = request.committee[0];
  const handovers = [
    ["key", request.key_by],
    ["plaintext", request.plaintext_by],
  ].filter(([, by]) => by && first && by !== first);
  for (const [what, by] of handovers) {
    nodes.push(
      line(
        `The ${what} came from op ${by}, not from party 0 (op ${first}): party 0 did not get it on chain in time, or could not aggregate, so the next member took over. `,
        book(BOOK.failover),
      ),
    );
  }
  if (request.failed) {
    nodes.push(el("h3", "eyebrow", "Failure"));
    nodes.push(
      p(`${request.failed}. Settled: ${request.settled ? "yes" : "no"}. Released by governance: ${request.released ? "yes" : "no"}.`),
      line(book(BOOK.turns)),
    );
  }
  nodes.push(
    p(
      request.compute === null
        ? "The requester never publishes a ciphertext for this E3."
        : `The requester computes for ${seconds(request.compute)} after the key is published.`,
      "muted",
    ),
  );
  return nodes;
}

function flightPanel() {
  const nodes = [
    el("h2", null, `In flight (${fmt(store.flights.length)})`),
    p("In the order they will be delivered. The first is next.", "lede"),
  ];
  const list = el("div", "flights");
  for (const flight of store.flights.slice(0, 300)) {
    const row = el("div", "flight");
    const what = el("div");
    what.append(el("b", null, flightText(flight)), ` → ${operatorName(flight.lane)}`);
    what.append(el("div", "muted", flight.detail));
    row.append(el("span", "muted", `@ ${fmt(flight.due)}`), what);
    if (flight.actions.length) {
      const actions = flightActions(flight);
      actions.className = "actions";
      row.append(actions);
    }
    list.append(row);
  }
  nodes.push(list);
  if (store.flights.length > 300) nodes.push(p(`… and ${fmt(store.flights.length - 300)} more.`, "muted"));
  return nodes;
}

// ---- Scenarios ----------------------------------------------------------------------------

const DEFAULT_SETUP = { operators: 4, size: "minimum", seed: 7, snapshot_every: 10, compute: 300 };

function party(index) {
  return store.chain.find((request) => request.e3 === 1)?.committee[index];
}

async function reset(setup = {}) {
  stopPlaying();
  return send({ op: "reset", setup: { ...DEFAULT_SETUP, ...setup } });
}

async function until(until) {
  return send({ op: "run", until });
}

const SCENARIOS = [
  {
    title: "A quiet E3",
    text: "Four operators, a Minimum committee, nothing goes wrong. Step from the request to the plaintext.",
    run: async () => {
      await reset();
      return "Press Step. The first rows are the request, the seed, and each node's ticket.";
    },
  },
  {
    title: "Crash the aggregator in the middle of the DKG",
    text: "Party 0 crashes while it deals its shares. Watch the replay, the catch-up and the outbox.",
    run: async () => {
      await reset();
      await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" });
      await until({ kind: "time", at: 106 });
      await fault({ op: "crash", operator: party(0) }, "restart");
      return `op ${party(0)} crashed while its shares were being dealt. The job's result died with it; once the reader has caught up, the outbox runs the job again.`;
    },
  },
  {
    title: "A dealer cheats",
    text: "Party 1 deals shares whose C2a proof fails. The others accuse it, vote, and slash it out.",
    run: async () => {
      await reset();
      await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" });
      await send({ op: "cheat", operator: party(1), on: true });
      return `op ${party(1)} will deal failing shares. Step on: look for SharesChecked, then Accusation and Vote messages, and ProposeSlash.`;
    },
  },
  {
    title: "The key publisher's writer stalls",
    text: "Party 0 makes the key but cannot reach the chain. After its 40-minute budget, the next member publishes.",
    run: async () => {
      await reset();
      await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" });
      await send({ op: "stall", operator: party(0), on: true });
      return `op ${party(0)}'s calls now stay in its outbox. Run to "the key is published" to see who takes over.`;
    },
  },
  {
    title: "A member is down through the DKG",
    text: "Party 2 goes down right after the committee is finalized. The roster forms without it.",
    run: async () => {
      await reset();
      await until({ kind: "stage", e3: 1, stage: "CommitteeFinalized" });
      await send({ op: "down", operator: party(2) });
      return `op ${party(2)} is down: gossip to it is lost. Bring it back up later from its menu, and watch it catch up.`;
    },
  },
  {
    title: "The requester never computes",
    text: "The key is published but no ciphertext comes. The nodes mark the E3 failed in turns, settle it, and let it go.",
    run: async () => {
      await reset({ compute: null });
      return 'Run to "the E3 fails", then to "every node lets the E3 go".';
    },
  },
  {
    title: "A lossy network and a Micro committee",
    text: "Ten operators, N 9. A tenth of messages lost, a fifth twice, up to 3 s late. Re-sends make up for it.",
    run: async () => {
      await reset({ operators: 10, size: "micro" });
      await send({ op: "network", network: { delay: 3, drop: 0.1, duplicate: 0.2 } });
      return "Look for red crosses on the wires: messages that never arrived.";
    },
  },
  {
    title: "A node reads the chain late",
    text: "op 1 reads every log 30 s after its block, as a node waiting for confirmations would.",
    run: async () => {
      await reset();
      await send({ op: "lag", operator: 1, secs: 30 });
      return "op 1's chain reads arrive 30 s after the others'.";
    },
  },
];

function renderScenarios() {
  const menu = $("scenario-menu");
  menu.append(p("Each one starts over, then sets the scene and pauses.", "menu-note"));
  for (const scenario of SCENARIOS) {
    const button = el("button");
    button.type = "button";
    button.append(scenario.title, el("small", null, scenario.text));
    button.addEventListener("click", async () => {
      closeMenus();
      const message = await scenario.run();
      if (message) toast(message);
    });
    menu.append(button);
  }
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

function setUp() {
  setTheme(document.documentElement.dataset.theme);
  $("theme").addEventListener("click", (event) => {
    if (event.target.value) setTheme(event.target.value);
  });
  $("step").addEventListener("click", step);
  $("play").addEventListener("click", play);
  $("speed").addEventListener("change", (event) => (view.speed = Number(event.target.value)));
  view.speed = Number($("speed").value);
  $("focus").addEventListener("change", (event) => {
    view.focus = Number(event.target.value);
    renderRows();
    renderHeads();
    renderStrip();
    view.panelKey = null;
    renderPanel();
  });
  for (const button of document.querySelectorAll("[data-menu]")) {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const panel = $(button.dataset.menu);
      const open = panel.hidden;
      closeMenus(button.dataset.menu);
      closePopover();
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
    });
  }
  for (const button of document.querySelectorAll("[data-run]")) {
    button.addEventListener("click", () => {
      closeMenus();
      runTo(button.dataset.run);
    });
  }
  $("request-menu").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const compute = form.get("compute") === "never" ? null : Number(form.get("compute"));
    closeMenus();
    await send({ op: "request", size: form.get("size"), compute });
    view.focus = store.chain[store.chain.length - 1]?.e3 ?? view.focus;
    renderControls();
    renderHeads();
    toast(`E3 ${view.focus} is requested: its call lands in a second.`);
  });
  $("network-menu").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    closeMenus();
    const network = {
      delay: Number(form.get("delay")),
      drop: Number(form.get("drop")),
      duplicate: Number(form.get("duplicate")),
    };
    const reply = await send({ op: "network", network });
    if (reply?.ok) toast("The network carries what is sent from now on this way.");
  });
  $("reset-menu").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    closeMenus();
    await reset({
      operators: Number(form.get("operators")),
      size: form.get("size"),
      seed: Number(form.get("seed")),
      snapshot_every: Number(form.get("snapshot_every")),
      compute: form.get("compute") === "never" ? null : Number(form.get("compute")),
    });
  });
  for (const menu of document.querySelectorAll(".menu-panel")) {
    menu.addEventListener("click", (event) => event.stopPropagation());
  }
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".menu")) closeMenus();
    if (!event.target.closest("#popover, .chip, .card-name")) closePopover();
  });
  $("tabs").addEventListener("click", (event) => {
    if (event.target.value) showTab(event.target.value);
  });
  const help = (open) => {
    $("help").hidden = !open;
    $("help-button").setAttribute("aria-expanded", String(open));
  };
  $("legend").append(...legend().childNodes);
  $("legend").className = "legend";
  $("help-button").addEventListener("click", () => help(true));
  $("help-close").addEventListener("click", () => help(false));
  $("help").addEventListener("click", (event) => {
    if (event.target === $("help")) help(false);
  });
  const board = $("board");
  board.addEventListener("scroll", () => {
    view.follow = board.scrollHeight - board.scrollTop - board.clientHeight < 60;
  });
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
    if (event.target.closest("input, select, textarea") || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") {
      closeMenus();
      closePopover();
      help(false);
      if (view.selected !== null) select(null);
    } else if (event.key === "ArrowRight" || event.key === "n") {
      event.preventDefault();
      if (!view.playing) step();
    } else if (event.key === " ") {
      event.preventDefault();
      play();
    } else if (event.key === "j" || event.key === "k") {
      const direction = event.key === "j" ? 1 : -1;
      const id =
        view.selected === null
          ? view.rows[view.rows.length - 1]?.event.id
          : neighbour(view.selected, direction, false);
      if (id !== null && id !== undefined) select(id, { scroll: true });
    } else if (event.key === "?") {
      help(true);
    }
  });
  renderScenarios();
  layout();
  load();
}

setUp();
