"use strict";

const byId = (id) => document.getElementById(id);
const repository = "https://github.com/neogiacomo/ciphernode/blob/main/";
const defaults = { crate: "e3-engine", concept: "dkg" };
const lastSelected = { ...defaults };
const items = { crate: {}, concept: concepts };

for (const [name, crate] of Object.entries(workspace.crates)) {
  const [role, chapter] = crateGuide[name] ?? ["Workspace crate", 2];
  items.crate[name] = { ...crate, title: name, role, chapter };
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function itemLink(kind, id, className) {
  const anchor = element("a", className, items[kind][id].title);
  anchor.href = `#${kind}/${id}`;
  return anchor;
}

function selection() {
  const [kind, id] = location.hash.slice(1).split("/");
  if (Object.hasOwn(items, kind) && Object.hasOwn(items[kind], id)) return { kind, id };
  return { kind: "crate", id: defaults.crate };
}

function renderIndex(kind, selected) {
  const entries = Object.entries(items[kind]);
  byId("index-title").textContent = kind === "crate" ? "Workspace crates" : "Protocol concepts";
  byId("index-count").textContent = String(entries.length).padStart(2, "0");
  const index = byId("index");
  const picker = byId("picker");
  index.replaceChildren();
  picker.replaceChildren();
  for (const [i, [id, item]] of entries.entries()) {
    const link = itemLink(kind, id, "index-link");
    const number = element("span", "index-number", String(i + 1).padStart(2, "0"));
    number.setAttribute("aria-hidden", "true");
    link.prepend(number);
    if (id === selected) link.setAttribute("aria-current", "page");
    index.append(link);
    picker.add(new Option(item.title, id, false, id === selected));
  }
  for (const mode of Object.keys(items)) {
    const link = byId(`${mode}-mode`);
    link.href = `#${mode}/${lastSelected[mode]}`;
    if (mode === kind) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
}

function relationships(kind, id) {
  if (kind === "concept") {
    return {
      incoming: conceptEdges.filter(([, , to]) => to === id).map(([from, verb]) => [from, verb]),
      outgoing: conceptEdges.filter(([from]) => from === id).map(([, verb, to]) => [to, verb]),
    };
  }
  const incoming = [];
  const outgoing = [];
  for (const [name, crate] of Object.entries(items.crate)) {
    if (crate.dependencies.includes(id)) incoming.push([name, "depends on"]);
    if (items.crate[id].dependencies.includes(name)) outgoing.push([name, "depends on"]);
  }
  return { incoming, outgoing };
}

function renderLane(side, kind, current, edges) {
  const lane = byId(side);
  lane.replaceChildren();
  if (!edges.length) {
    const empty =
      kind === "concept"
        ? "No links on this side"
        : side === "incoming"
          ? "No workspace dependents"
          : "No workspace dependencies";
    lane.append(element("p", "empty", empty));
  }
  for (const [id, verb] of edges) {
    const item = items[kind][id];
    const link = itemLink(kind, id, "map-node");
    const title = element("span", "node-name", item.title);
    const note = element("span", "node-note", kind === "crate" ? item.role : verb);
    const before = side === "outgoing" && kind === "concept";
    link.replaceChildren(...(before ? [note, title] : [title, note]));
    const [subject, object] = side === "incoming" ? [item, current] : [current, item];
    link.setAttribute(
      "aria-label",
      `${subject.title} ${verb} ${object.title}. Explore ${item.title}.`,
    );
    lane.append(link);
  }
}

// Nodes are ordinary links. Only the wires are SVG, measured from the actual layout.
function drawConnections() {
  const plot = byId("plot").getBoundingClientRect();
  const focus = byId("focus-node").getBoundingClientRect();
  const paths = [];
  for (const side of ["incoming", "outgoing"]) {
    const nodes = byId(side).querySelectorAll("a");
    nodes.forEach((node, i) => {
      const peer = node.getBoundingClientRect();
      const incoming = side === "incoming";
      const x1 = (incoming ? peer.right : focus.right) - plot.left;
      const x2 = (incoming ? focus.left : peer.left) - plot.left - 2;
      const port = focus.top + focus.height / 2 + ((i + 1) / (nodes.length + 1) - 0.5) * 22;
      const middle = peer.top + peer.height / 2;
      const y1 = (incoming ? middle : port) - plot.top;
      const y2 = (incoming ? port : middle) - plot.top;
      const bend = (x1 + x2) / 2;
      const wire = document.createElementNS("http://www.w3.org/2000/svg", "path");
      wire.setAttribute("d", `M${x1} ${y1} C${bend} ${y1}, ${bend} ${y2}, ${x2} ${y2}`);
      wire.setAttribute("marker-end", "url(#arrow)");
      paths.push(wire);
    });
  }
  byId("connections").replaceChildren(...paths);
}

function renderMap(kind, id, item) {
  const crate = kind === "crate";
  const { incoming, outgoing } = relationships(kind, id);
  const count = incoming.length + outgoing.length;
  byId("map-title").textContent = crate ? "Dependency map" : "Concept map";
  byId("link-count").textContent = `${count} ${count === 1 ? "connection" : "connections"}`;
  byId("incoming-label").textContent = crate ? "Used by" : "Incoming";
  byId("outgoing-label").textContent = crate ? "Depends on" : "Outgoing";
  byId("focus-node").replaceChildren(
    element("span", "node-name", item.title),
    element("span", "node-note", crate ? item.role : `Chapter ${item.chapter}`),
  );
  renderLane("incoming", kind, item, incoming);
  renderLane("outgoing", kind, item, outgoing);
  byId("caption").textContent = crate
    ? "Arrows point to direct workspace dependencies. Select a crate to follow the connection."
    : "Read each connection from left to right. Select a concept to follow it.";
  drawConnections();
}

function renderContext(kind, id, item) {
  const crate = kind === "crate";
  const chapter = workspace.chapters[item.chapter];
  byId("excerpt").textContent = chapter.excerpt;
  const chapterLink = byId("chapter-link");
  chapterLink.href = repository + chapter.source + (item.section ? `#${item.section}` : "");
  chapterLink.textContent = `Chapter ${item.chapter} · ${chapter.title} ↗`;

  byId("related-title").textContent = crate ? "Related concepts" : "Related crates";
  const related = crate
    ? Object.keys(concepts).filter((key) => concepts[key].crates.includes(id))
    : item.crates;
  byId("related").replaceChildren(
    ...related.map((key) => itemLink(crate ? "concept" : "crate", key, "related-link")),
  );
  const external = byId("external");
  external.hidden = !crate;
  external.open = false;
  if (crate) {
    const outside = item.dependencies.filter((name) => !Object.hasOwn(items.crate, name));
    byId("external-title").textContent = `Dependencies outside the workspace (${outside.length})`;
    byId("packages").replaceChildren(
      ...outside.map((name) =>
        element("li", "package", item.optional.includes(name) ? `${name} (optional)` : name),
      ),
    );
  }
}

function render() {
  const { kind, id } = selection();
  const item = items[kind][id];
  lastSelected[kind] = id;
  document.title = `${item.title} · Ciphernode explorer`;
  byId("item-kind").textContent =
    kind === "crate" ? `Crate / ${item.role}` : `Concept / Chapter ${item.chapter}`;
  byId("item-title").textContent = item.title;
  byId("description").textContent = item.description;
  const source = byId("source-link");
  source.href = repository + item.source;
  source.textContent = kind === "crate" ? "Cargo.toml ↗" : "Source code ↗";
  renderIndex(kind, id);
  renderMap(kind, id, item);
  renderContext(kind, id, item);
}

byId("appendix-link").href = repository + "docs/book/appendix-d-dependencies.md";
byId("picker").addEventListener("change", (event) => {
  location.hash = `${selection().kind}/${event.target.value}`;
});
document.querySelector(".skip").addEventListener("click", (event) => {
  event.preventDefault();
  byId("item-title").focus();
});
window.addEventListener("hashchange", () => {
  const usingPicker = document.activeElement === byId("picker");
  render();
  if (!usingPicker) byId("item-title").focus({ preventScroll: true });
});
render();
new ResizeObserver(drawConnections).observe(byId("plot"));
