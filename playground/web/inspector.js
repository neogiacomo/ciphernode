"use strict";

// The panel on the right: one step at a time (a plain summary first, the details folded below),
// the focused E3 on chain, and what is in flight.

function showTab(tab) {
  view.tab = tab;
  view.panelKey = null;
  renderPanel();
}

/// Which tabs have something to show, and why the others do not.
function tabsWithContent() {
  return {
    step: null,
    e3: store.chain.length ? null : "No E3 yet",
    flight: store.flights.length ? null : "Nothing is in flight",
    watch: view.scenario ? null : "Choose a scenario to see what to watch for",
  };
}

function renderPanel() {
  const empty = tabsWithContent();
  if (empty[view.tab]) view.tab = "step";
  for (const button of $("tabs").querySelectorAll("button")) {
    const chosen = button.value === view.tab;
    button.setAttribute("aria-selected", String(chosen));
    // One stop on Tab for the tablist: its arrow keys move within it.
    button.tabIndex = chosen ? 0 : -1;
    if (chosen) $("panel").setAttribute("aria-labelledby", button.id);
    button.disabled = Boolean(empty[button.value]);
    if (button.value === "watch") {
      button.hidden = !view.scenario;
      const done = view.observations.filter(Boolean).length;
      button.textContent = view.scenario ? `Watch · ${done}/${view.scenario.watch.length}` : "Watch";
    }
    button.title = empty[button.value] ?? "";
    if (button.value === "flight") {
      button.textContent = store.flights.length
        ? `In flight · ${fmt(store.flights.length)}`
        : "In flight";
    }
  }
  const panel = $("panel");
  const show = (nodes) => panel.replaceChildren(...nodes.filter((node) => node));
  if (view.tab === "e3") return show(e3Panel());
  if (view.tab === "flight") return show(flightPanel());
  if (view.tab === "watch") {
    const key = `watch:${store.run}:${view.scenario.id}:${view.observations.join(",")}`;
    if (view.panelKey !== key) {
      view.panelKey = key;
      show(watchPanel());
    }
    return;
  }
  // A step's page changes only as what it sent lands.
  const event = store.byId.get(view.selected);
  const landed = event ? consequences(event).length : 0;
  // What it sent that is still on its way, with when each is due, which a delay or an expedite
  // changes; and the lane's steps around it, which its arrows go to.
  const logs = new Set(event?.facts?.map(readKey));
  const flights = event ? store.flights.filter((f) => f.cause === event.id || (f.log && logs.has(readKey(f)))) : [];
  const pending = flights.map((f) => `${f.id}@${f.due}`).join(",");
  const around = event ? `${neighbour(event.id, -1, true)}~${neighbour(event.id, 1, true)}` : "";
  const reads = event?.log ? store.logs.get(readKey(event)).reads.length : 0;
  const key = `${store.run}:${view.selected}:${landed}:${pending}:${around}:${reads}`;
  if (view.panelKey === key) return;
  const same = view.panelKey?.startsWith(`${store.run}:${view.selected}:`);
  const scroll = panel.scrollTop;
  view.panelKey = key;
  show(event ? eventPanel(event) : introPanel());
  panel.scrollTop = same ? scroll : 0;
}

function legendList() {
  const list = el("div", "legend");
  for (const [kind, text] of LEGEND) {
    const swatch = el("span", "swatch");
    swatch.append(el("span", `mark ${kind}`));
    list.append(swatch, el("span", null, text));
  }
  return list;
}

function introPanel() {
  const tour = el("button", "btn btn-primary", "Take the tour");
  tour.type = "button";
  tour.addEventListener("click", () => startTour("dashboard"));
  const follow = el("button", "btn", "Follow one E3");
  follow.type = "button";
  follow.addEventListener("click", () => startTour("e3"));
  const actions = el("div", "help-actions");
  actions.append(tour, follow);
  return [
    el("h2", null, "One step at a time"),
    p(
      "One encrypted computation is called an E3. A committee makes its public key together, then decrypts the result. Press Step to deliver the next item, or choose a scenario to follow.",
      "lede",
    ),
    p("Click a row to see why it happened, what changed at that node, and what it is waiting for."),
    actions,
    el("h3", "eyebrow", "Marks"),
    legendList(),
    line(book(BOOK.step), " ", book(BOOK.sim)),
  ];
}

/// A folded part of the panel, which stays open or closed as the reader left it.
function section(id, title, hint, children) {
  const details = el("details", "section");
  details.open = view.sections.has(id);
  details.addEventListener("toggle", () => {
    if (!details.isConnected) return;
    if (details.open) view.sections.add(id);
    else view.sections.delete(id);
  });
  const summary = el("summary");
  summary.append(el("span", "eyebrow", title));
  if (hint) summary.append(el("span", "hint", hint));
  const body = el("div", "section-body");
  body.append(...children.filter(Boolean));
  details.append(summary, body);
  return details;
}

function readMore(...links) {
  const seen = new Set();
  const anchors = links
    .filter(Boolean)
    .map((link) => (Array.isArray(link) ? link : [link.page, link.section, link.title]))
    .filter(([page, section]) => !seen.has(`${page}/${section}`) && seen.add(`${page}/${section}`))
    .map(book);
  if (!anchors.length) return null;
  const node = el("div", "read-more");
  node.append(el("span", "eyebrow", "Read more in the book"), ...anchors);
  return node;
}

function labelCode({ kind, name }) {
  if (kind === "read") return "ReadEligibility";
  const variant = variantName(kind);
  return name === variant ? name : `${variant} ${name}`;
}

function codeTag(name) {
  return el("code", "event-code", `(${name})`);
}

function header(title, event) {
  const head = el("div", "step-head");
  const when = [`${fmt(event.at)} s`, event.e3 !== null ? `E3 ${event.e3}` : null, PART_NAMES[event.part]];
  head.append(
    el("h2", null, title),
    el("span", "when", when.filter(Boolean).join(" · ")),
  );
  const nav = el("div", "nav-row");
  const navButton = (text, id, hint) => {
    const button = el("button", "btn", text);
    button.type = "button";
    button.title = hint;
    button.disabled = id === null || id === undefined;
    button.addEventListener("click", () => select(id, { scroll: true }));
    return button;
  };
  nav.append(
    navButton("◀", neighbour(event.id, -1, true), "The lane's step before"),
    navButton("▶", neighbour(event.id, 1, true), "The lane's step after"),
    navButton("What sent it", event.cause ?? null, "The row that sent what this one delivered"),
  );
  return [head, nav, p(event.summary, "story")];
}

function eventPanel(event) {
  switch (event.type) {
    case "step":
      return stepPanel(event);
    case "tx":
      return txPanel(event);
    case "restart":
      return restartPanel(event);
    case "caught_up":
      return caughtUpPanel(event);
    case "refused":
      return [
        ...header(`op ${event.lane} · refused`, event),
        causeLine(event),
        readMore(BOOK.admission, BOOK.rule),
      ];
    case "lost":
      return [
        ...header(`${operatorName(event.lane)} · lost`, event),
        causeLine(event),
        event.input.kind === "tx" ? p("The call never reached the contracts, so there is no chain log for it.", "muted") : p(
          "Gossip has no delivery receipt. The sender sends a message again, now and then, while it is still useful; a node that missed it gets another chance only that way.",
          "muted",
        ),
        readMore(BOOK.resend),
      ];
    case "offline":
      return [
        ...header(`op ${event.lane} · down`, event),
        p(
          "While it is down, gossip sent to it is lost, and the chain goes on without it: its reader reads what it missed when it starts again.",
          "muted",
        ),
        event.abandoned.length ? abandonedList(event.abandoned) : null,
        readMore(BOOK.crash),
      ];
    default:
      return [...header(operatorName(event.lane), event)];
  }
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

/// Where items went, one line for each outcome: the rows that took them, the ones still in
/// flight, and the ones that went nowhere.
function fates(items, delivered = "Delivered to ") {
  const outcomes = { delivered: [], refused: [], lost: [] };
  const flying = [];
  let gone = 0;
  for (const item of items) {
    const consumer = store.byId.get(store.consumer.get(item));
    if (consumer) {
      const kind = consumer.type === "refused" || consumer.type === "lost" ? consumer.type : "delivered";
      outcomes[kind].push(consumer);
      continue;
    }
    const flight = store.flights.find((f) => f.id === item);
    if (flight) flying.push(flight);
    else gone += 1;
  }
  const lines = [];
  const rows = (text, events) => {
    if (!events.length) return;
    const node = el("span", "sub", text);
    events.forEach((event, index) => {
      if (index) node.append(", ");
      node.append(goto(event.id, `${operatorName(event.lane)} at ${fmt(event.at)}`));
    });
    lines.push(node);
  };
  rows(delivered, outcomes.delivered);
  rows("Refused by ", outcomes.refused);
  rows("Lost on the way to ", outcomes.lost);
  if (flying.length) {
    const due = new Set(flying.map((flight) => flight.due));
    const text =
      due.size === 1
        ? `In flight to ${flying.map((f) => operatorName(f.lane)).join(", ")}, due at ${fmt(flying[0].due)}`
        : `In flight to ${flying.map((f) => `${operatorName(f.lane)} (due ${fmt(f.due)})`).join(", ")}`;
    lines.push(el("span", "sub", text));
  }
  if (gone) lines.push(el("span", "sub", gone === 1 ? "Called off, or dropped" : `${gone} called off, or dropped`));
  return lines;
}

function effectList(effects, deadline) {
  const list = el("ul", "effects");
  for (const effect of effects) {
    const item = el("li", `effect ${effect.kind}`);
    const scope = store.chain.length > 1 ? `E3 ${effect.e3}: ` : "";
    const what = el("span", "what", `${deadline ? "⏱ " : ""}${scope}${effect.words}`);
    what.append(" ", codeTag(labelCode(effect)));
    what.title = `Entry ${effect.key}: ${effect.detail}`;
    const outcomes = fates(effect.items);
    if (effect.lost.length) {
      const lanes = effect.lost.map((n) => `op ${n}`).join(", ");
      outcomes.push(el("span", "sub", `Lost on the way to ${lanes}`));
    }
    if (effect.status === "held") outcomes.push(el("span", "sub", "Held in the outbox"));
    item.append(what);
    item.append(...outcomes);
    list.append(item);
  }
  return list;
}

function outboxList(entries) {
  if (!entries.length) return p("No unfinished work in its outbox.", "muted");
  const list = el("ul", "outbox");
  for (const entry of entries) {
    const item = el("li");
    item.title = `Entry ${entry.key}: ${labelCode(entry)}\n${entry.detail}`;
    const state = { recovered: "waits for catch-up", held: "held back", stopped: "node down", running: "in progress" };
    const scope = store.chain.length > 1 ? `E3 ${entry.e3}: ` : "";
    item.append(el("span", null, scope + entry.words), el("span", "state", state[entry.state]));
    list.append(item);
  }
  return list;
}

function abandonedList(abandoned) {
  const list = el("ul", "list");
  for (const text of abandoned) list.append(el("li", null, text));
  return section("abandoned", "Died with the process", `${abandoned.length}`, [
    list,
    p("Their effects stay in the outbox, which runs them again if they are still owed.", "muted"),
  ]);
}

function stepPanel(event) {
  const nodes = header(`op ${event.lane} · step ${event.seq}`, event);
  nodes.push(stateBlock(event));

  const input = [];
  const what = p(event.input.words);
  what.append(" ", codeTag(labelCode(event.input)));
  what.title = event.input.detail;
  input.push(what);
  input.push(causeLine(event));
  const log = store.logs.get(readKey(event));
  const reads = log?.reads ?? [];
  if (log && event.cause !== log.source.id) {
    input.push(line("Its reader caught up with a fact logged by ", goto(log.source.id, `the chain at ${fmt(log.source.at)} s`), "."));
  }
  if (reads.length > 1) {
    const links = line("Reads of this chain fact: ");
    reads.forEach((read, i) => {
      if (i) links.append(", ");
      links.append(goto(read.id, `${operatorName(read.lane)} at ${fmt(read.at)} s`));
    });
    input.push(links);
  }
  if (event.admission) {
    input.push(
      p(
        `Before recording a peer's message, the node checks whether it can use it: ${ADMISSION_TEXT[event.admission] ?? event.admission}`,
      ),
    );
  }
  if (event.answers) {
    input.push(p(`This answer finishes work the node recorded earlier (outbox entry ${event.answers}).`));
  }
  nodes.push(section("input", "What came in", null, input));

  const count = event.deadlines.length + event.effects.length;
  const effects = [];
  if (event.deadlines.length) {
    effects.push(
      p("A deadline had passed: every step applies those first.", "muted"),
      effectList(event.deadlines, true),
    );
  }
  if (event.effects.length) effects.push(effectList(event.effects, false));
  if (!count) effects.push(p("It asked for no new work.", "muted"));
  nodes.push(section("effects", "What it asked for and where it went", `${count}`, effects));

  const engine = [
    p(
      `The node writes the input and its time in the journal. In the same write it records ${count ? `${count} request${count === 1 ? "" : "s"} for work in its outbox` : "that no new work was requested"}${event.answers ? ` and closes the request this input answers (${event.answers})` : ""}. Only after that write succeeds can new work start.`,
    ),
    p(
      event.snapshot
        ? "The same write saved a snapshot: a copy of the state at this step. A restart can start here."
        : `A restart here would replay ${event.since_snapshot} recorded input${event.since_snapshot === 1 ? "" : "s"}${event.seq === event.since_snapshot ? " from the start" : " after the latest snapshot"}.`,
      "muted",
    ),
  ];
  if (event.stopped.length) {
    engine.push(
      p(
        `This step made earlier work unnecessary. The node stopped these outbox entries: ${event.stopped.join(", ")}.`,
      ),
    );
  }
  nodes.push(section("engine", "What survives a restart", "engine notes", engine));
  const links = [event.input.link];
  for (const effect of [...event.deadlines, ...event.effects]) links.push(effect.link);
  nodes.push(readMore(...links, BOOK.step, BOOK.commit));
  return nodes;
}

/// Inspect only the selected journal entry. Redrawing its panel shares the read; selecting
/// another row or replaying a run cannot put an older answer in the new card.
function stateBlock(event, e3 = view.inspection?.id === event.id ? view.inspection.e3 : event.e3) {
  const card = el("section", "state-card");
  card.append(el("h3", null, `op ${event.lane} after this step`));
  if (event.other_e3s?.length) {
    const label = el("label", null, "State for ");
    const select = el("select");
    for (const id of [event.e3, ...event.other_e3s.map((other) => other.e3)]) {
      select.append(new Option(`E3 ${id}`, id));
    }
    select.value = String(e3);
    select.addEventListener("change", () => {
      const next = stateBlock(event, Number(select.value));
      card.replaceWith(next);
      next.querySelector("select").focus();
    });
    label.append(select);
    card.append(label);
  }
  const loading = p("Reading its journal…", "muted");
  card.append(loading);
  const scope = e3 === null ? "" : `&e3=${e3}`;
  const url = `api/inspect?event=${event.id}&run=${store.run}${scope}`;
  const read = async (raw) => {
    const reply = await world(`${url}&raw=${raw ? 1 : 0}`);
    const data = await reply.json();
    if (!reply.ok) throw new Error(data.error || "The journal could not be read.");
    return data;
  };
  if (view.inspection?.id !== event.id || view.inspection.e3 !== e3) {
    view.inspection = { id: event.id, e3, result: read(false), raw: false, full: null };
  }
  const reading = view.inspection;
  reading.result.then((data) => {
    if (view.inspection !== reading || !card.isConnected) return;
    loading.remove();
    const current = data.facts.filter((f) => f.name === "This node" || f.name === "It wakes up");
    const holdings = data.facts.filter((f) => !current.includes(f));
    const part = e3 === event.e3 ? event.part : stepFor(event, e3)?.handovers?.[0]?.part;
    const stepNumber = part?.match(/^dkg-(\d)$/)?.[1];
    const relevant = holdings.filter((f) => stepNumber
      ? f.group === "dkg" && f.name.startsWith(`${stepNumber} · `)
      : f.group === part || (f.group === "accusations" && part === "accusation"));
    const held = (relevant.length ? relevant : holdings).slice(0, 2);
    const rest = holdings.filter((f) => !held.includes(f));
    const changed = data.facts.filter((f) => f.was !== null);
    card.append(factList(current));
    if (held.length) card.append(el("h4", null, "What it holds"), factList(held));
    card.append(el("h4", null, "Still owed by this node"), outboxList(event.outbox));
    card.append(el("h4", null, "Changed in this step"));
    const changes = [
      ...changed.map((f) => ({ ...f, note: f.was ? `Was: ${f.was}` : "New in this step" })),
      ...data.removed.map((f) => ({ name: f.name, value: "No longer held", note: `Was: ${f.value}` })),
    ];
    const pending = new Set(event.outbox.map((entry) => entry.key));
    const opened = [...event.deadlines, ...event.effects].filter((effect) => pending.has(effect.key));
    const work = [];
    if (opened.length) work.push(`${opened.length} new ${opened.length === 1 ? "request is" : "requests are"} still open`);
    if (event.answers) work.push(`this answer closed entry ${event.answers}`);
    if (event.stopped.length) work.push(`stopped work it no longer owes: ${event.stopped.join(", ")}`);
    if (work.length) changes.push({ name: "Its outbox", value: work.join("; ") });
    if (changes.length) {
      card.append(factList(changes.slice(0, 3)));
      if (changes.length > 3) card.append(section("more-changes", "Other changes", `${changes.length - 3}`, [factList(changes.slice(3))]));
    } else {
      card.append(p("None of these state facts changed.", "muted"));
    }
    if (rest.length) card.append(section("holdings", "Other facts it holds", `${rest.length}`, [factList(rest)]));
    const raw = el("button", "btn");
    raw.type = "button";
    const dump = el("div");
    const setRaw = async (open) => {
      reading.raw = open;
      raw.textContent = open ? "Hide raw state" : "Show raw state";
      raw.setAttribute("aria-expanded", String(open));
      dump.replaceChildren();
      if (!open) return;
      dump.append(p("Reading the raw state…", "muted"));
      try {
        reading.full ??= read(true);
        const { state } = await reading.full;
        if (reading.raw && card.isConnected) dump.replaceChildren(tree(state));
      } catch (error) {
        reading.full = null;
        if (reading.raw && card.isConnected) {
          setRaw(false);
          dump.append(p(error.message, "muted"));
        }
      }
    };
    raw.addEventListener("click", () => setRaw(!reading.raw));
    setRaw(reading.raw);
    card.append(raw, dump);
  }).catch((error) => {
    if (view.inspection !== reading || !card.isConnected) return;
    const retry = el("button", "btn", "Read the state again");
    retry.addEventListener("click", () => {
      view.inspection = null;
      card.replaceWith(stateBlock(event, e3));
    });
    loading.remove();
    card.append(p(error.message), retry);
  });
  return card;
}

function factList(facts) {
  const list = el("dl", "state-facts");
  for (const fact of facts) {
    const value = el("dd", null, fact.value);
    if (fact.note) value.append(el("small", null, fact.note));
    list.append(el("dt", null, fact.name), value);
  }
  return list;
}

function watchPanel() {
  const scenario = view.scenario;
  const list = el("ol", "checklist");
  scenario.watch.forEach((item, index) => {
    const event = store.byId.get(view.observations[index]);
    const row = el("li", event ? "seen" : "");
    const status = el("span", "check", event ? "✓" : "○");
    status.setAttribute("aria-label", event ? "Observed" : "Not yet observed");
    const links = el("div", "check-links");
    if (event) links.append(goto(event.id, `${operatorName(event.lane)} at ${fmt(event.at)} s`));
    links.append(book(item.link));
    row.append(status, el("span", null, item.text), links);
    list.append(row);
  });
  return [
    el("span", "eyebrow", "Watch for · E3 1"),
    el("h2", null, scenario.title),
    p(scenario.text, "lede"),
    p("A check appears when a delivery records it. Open the time for that row, or the book for the rule."),
    list,
  ];
}

const KEY_FIELDS =
  /^(stage|phase|own|aggregation|selection|failure|published|roster|committee|expelled|end|slot):/;

/// `Debug` output as a tree that folds at each brace.
function tree(text) {
  const root = el("div", "tree");
  const stack = [{ node: root }];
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

/// A restart replaces an unread delivery. Attribute both the replacement and its eventual
/// journal entry to the original chain fact, without changing which event queued the work.
function loggedFacts(facts) {
  const rows = [];
  for (const fact of facts) {
    const what = p(fact.phrase);
    what.append(" ", codeTag(fact.name));
    what.title = fact.detail;
    const key = readKey(fact);
    const seen = store.logs.get(key).reads;
    const flying = store.flights.filter((f) => f.log && readKey(f) === key);
    const items = [...seen.map((read) => read.item), ...flying.map((f) => f.id)];
    const reads = el("p", "fates");
    reads.append(...fates(items, "Read by "));
    const lanes = new Set([...seen, ...flying].map((e) => e.lane));
    const waiting = store.operators.filter((op) => !lanes.has(op.number)).map((op) => operatorName(op.number));
    if (waiting.length) reads.append(el("span", "sub", `Still to read it: ${waiting.join(", ")}`));
    rows.push(what, reads);
  }
  return rows;
}

function txPanel(event) {
  if (event.setup) {
    return [
      el("h2", null, "The registry, at time 0"),
      p(event.summary, "story"),
      p(
        "Before any request, the chain lists the operators: each active, with its tickets, its own bond owner, and enabled; and the slashing manager and vote validity that each request snapshots. Every node builds its copy of the registry from these facts.",
        "muted",
      ),
      section("facts", "Facts", `${event.facts.length}`, loggedFacts(event.facts)),
      readMore(BOOK.registry),
    ];
  }
  const nodes = header(`Chain · block ${fmt(event.at)}`, event);
  const call = [p(`From ${event.from}: ${event.detail}.`), line("In the code: ", el("code", null, event.name))];
  call.push(causeLine(event));
  if (!event.accepted) {
    call.push(
      p(
        "The node that sent it learns of this only by what the chain logs, or does not.",
        "muted",
      ),
    );
  }
  nodes.push(section("call", "The call", null, call));
  if (event.facts.length) {
    nodes.push(section("effects", "What the chain logged", `${event.facts.length}`, loggedFacts(event.facts)));
  }
  nodes.push(readMore(event.link, ...event.facts.map((fact) => fact.link), BOOK.chain));
  return nodes;
}

function restartPanel(event) {
  const nodes = header(
    `op ${event.lane} · ${event.why === "crash" ? "crash and restart" : "back up"}`,
    event,
  );
  if (event.matches === true) {
    nodes.push(
      line(el("span", "pill ok", "same state"), " The rebuilt state equals the state it stopped in."),
    );
  } else if (event.matches === false) {
    nodes.push(
      line(el("span", "pill bad", "different"), " The rebuilt state differs from the one it stopped in."),
    );
  }
  if (event.abandoned.length) nodes.push(abandonedList(event.abandoned));
  nodes.push(
    section("recovered", "Recovered from the outbox", `${event.pending.length}`, [
      outboxList(event.pending),
      p(
        `They wait: first the reader catches up with the chain, from the last log the machine applied (${event.catch_up} to read again now), because an E3 may have moved on. Then the node runs the effects it still owes and ends the others.`,
        "muted",
      ),
    ]),
  );
  nodes.push(readMore(BOOK.restart, BOOK.crash));
  return nodes;
}

function caughtUpPanel(event) {
  const nodes = header(`op ${event.lane} · caught up`, event);
  nodes.push(
    section("effects", "Still owed: run again", `${event.owed.length}`, [
      event.owed.length ? effectList(event.owed, false) : p("None.", "muted"),
    ]),
    section("over", "No longer owed: ended", `${event.over.length}`, [
      event.over.length ? effectList(event.over, false) : p("None.", "muted"),
    ]),
    readMore(BOOK.restart, BOOK.owed),
  );
  return nodes;
}

// ---- The E3 -------------------------------------------------------------------------------

function e3Panel() {
  const request = focusRequest();
  if (!request) return [el("h2", null, "No E3 yet"), p("Request one with + E3 in the chain's lane.", "lede")];
  const terms = request.terms;
  const nodes = [
    el("h2", null, `E3 ${request.e3}`),
    p(
      `${request.size} committee: ${request.n} members, ${request.h} dealers in the roster, ${request.t + 1} shares needed to decrypt.`,
      "lede",
    ),
  ];
  // Each phase, how long it took and how it ended, then the E3's total under a rule.
  const { rows, total } = phaseRows(request);
  const phase = (row, kind) => {
    const node = el("div", `${kind} ${row.state}`);
    const took = el("span", "took", row.took ?? "—");
    node.append(el("span", "dot"), el("span", null, row.name), took);
    if (row.detail.length) node.append(el("span", "detail", row.detail.join(" · ")));
    return node;
  };
  const timeline = el("div", "timeline");
  timeline.append(...rows.map((row) => phase(row, "phase")));
  nodes.push(timeline, phase(total, "phase total"));
  const parties = el("div", "parties");
  if (request.committee.length) {
    request.committee.forEach((number, party) => {
      const roles = [];
      if (request.roster.includes(number)) roles.push("roster");
      if (request.expelled.includes(number)) roles.push("expelled");
      if (request.key_by === number) roles.push("published the key");
      if (request.plaintext_by === number) roles.push("published the plaintext");
      const row = el("div", "party");
      row.append(el("span", "muted", `party ${party}`), el("span", null, `op ${number}`));
      if (roles.length) row.append(el("span", null, ""), el("span", "roles", roles.join(" · ")));
      parties.append(row);
    });
    const others = store.operators
      .map((op) => op.number)
      .filter((n) => !request.committee.includes(n));
    if (others.length) {
      parties.append(p(`Not selected: ${others.map((n) => `op ${n}`).join(", ")}`, "muted"));
    }
  } else {
    const tickets = request.tickets.length
      ? `Tickets so far from ${request.tickets.map((n) => `op ${n}`).join(", ")}.`
      : "No ticket yet.";
    parties.append(p(`Not chosen yet. ${tickets}`, "muted"));
  }
  nodes.push(section("committee", "The committee", `${request.committee.length || "—"}`, [parties]));
  const terms_ = el("dl", "kv");
  const dd = (term, value) => terms_.append(el("dt", null, term), el("dd", null, value));
  dd("Tickets", `until ${seconds(terms.tickets)} after the request`);
  dd("DKG window", `${seconds(terms.dkg)} after the ticket deadline`);
  dd("Computation", terms.compute === null ? "never: the E3 times out" : `${seconds(terms.compute)} after the key`);
  dd("Ciphertext due", `${seconds(terms.compute_window)} after the key`);
  dd("Plaintext due", `${seconds(terms.decryption_window)} after the ciphertext`);
  nodes.push(section("terms", "Its terms", null, [terms_]));
  nodes.push(
    p(
      request.holders.length
        ? `Still held by ${request.holders.map((n) => `op ${n}`).join(", ")}.`
        : "No node holds it any more.",
      "muted",
    ),
  );
  const first = request.committee[0];
  const handovers = [
    ["key", request.key_by],
    ["plaintext", request.plaintext_by],
  ].filter(([, by]) => by && first && by !== first);
  for (const [what, by] of handovers) {
    nodes.push(
      p(
        `The ${what} came from op ${by}, not party 0 (op ${first}): party 0 did not get it on chain in time, or could not aggregate, so the next member took over.`,
      ),
    );
  }
  nodes.push(readMore(BOOK.stages, handovers.length ? BOOK.failover : null, BOOK.leaving));
  return nodes;
}

// ---- In flight ----------------------------------------------------------------------------

function flightPanel() {
  const nodes = [];
  const picked = store.flights.find((f) => f.id === view.selectedFlight);
  const bar = el("div", "action-bar");
  if (picked) {
    const what = el("div", "what");
    what.append(
      el("b", null, flightText(picked)),
      ` → ${operatorName(picked.lane)}, due ${fmt(picked.due)}`,
    );
    what.title = `${picked.name}: ${picked.detail}`;
    bar.append(what);
    if (picked.actions.length) bar.append(flightActions(picked));
    else bar.append(p("Nothing to do with this one: it is the node's own.", "muted"));
  } else {
    bar.append(
      p(
        "Pick one below to hurry, delay, duplicate or drop it. The first is delivered next.",
        "muted",
      ),
    );
  }
  nodes.push(el("h2", null, `In flight (${fmt(store.flights.length)})`), bar);
  const list = el("div", "flights");
  for (const flight of store.flights.slice(0, 300)) {
    const row = el("button", "flight-row");
    row.type = "button";
    if (flight.id === view.selectedFlight) row.classList.add("selected");
    const what = el("span");
    what.append(el("b", null, flightText(flight)), ` → ${operatorName(flight.lane)}`);
    row.append(el("span", "muted", `@ ${fmt(flight.due)}`), what);
    row.addEventListener("click", () => {
      view.selectedFlight = flight.id === view.selectedFlight ? null : flight.id;
      renderPanel();
      renderBand(false);
      drawPending();
    });
    list.append(row);
  }
  nodes.push(list);
  if (store.flights.length > 300) {
    nodes.push(p(`… and ${fmt(store.flights.length - 300)} more.`, "muted"));
  }
  return nodes;
}
