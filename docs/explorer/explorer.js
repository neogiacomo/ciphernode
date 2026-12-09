"use strict";

const byId = (id) => document.getElementById(id);
const repository = "https://github.com/theinterfold/ciphernode/blob/main/";
const defaults = { crate: "e3-engine", concept: "dkg", book: "readme" };
const lastSelected = { ...defaults };
const items = { crate: {}, concept: concepts, book };
const indexTitles = { crate: "Workspace crates", concept: "Protocol concepts", book: "Book" };
const sourceLabels = { crate: "Cargo.toml ↗", concept: "Source code ↗", book: "Markdown ↗" };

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

// A hash names a view, and for a book page also a section: #book/03-the-protocol/4-the-roster.
function route(hash) {
  const [kind, id, section] = hash.slice(1).split("/");
  if (Object.hasOwn(items, kind) && Object.hasOwn(items[kind], id)) return { kind, id, section };
  return null;
}

function pageLink(file, section) {
  return `#book/${file.match(/([\w-]+)\.md$/)[1].toLowerCase()}${section ? `/${section}` : ""}`;
}

function selection() {
  return route(location.hash) ?? { kind: "crate", id: defaults.crate };
}

function renderIndex(kind, selected) {
  const entries = Object.entries(items[kind]);
  byId("index-title").textContent = indexTitles[kind];
  byId("index-count").textContent = String(entries.length).padStart(2, "0");
  const index = byId("index");
  const picker = byId("picker");
  index.replaceChildren();
  picker.replaceChildren();
  for (const [i, [id, item]] of entries.entries()) {
    const link = itemLink(kind, id, "index-link");
    const marker = kind === "book" ? item.marker : String(i + 1);
    const number = element(
      "span",
      "index-number",
      /\d/.test(marker) ? marker.padStart(2, "0") : marker,
    );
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
  chapterLink.href = pageLink(chapter.source, item.section);
  chapterLink.textContent = `Chapter ${item.chapter} · ${chapter.title} →`;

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

// The book's playground links name the published playground, so they work where the book is read
// as Markdown. On the published site they go to the playground beside this explorer, which the
// page names. When a playground serves this explorer, at /explorer/, they go to that playground,
// whatever port it took.
const PLAYGROUND = "https://theinterfold.github.io/ciphernode/playground/";

function playgroundLink(target) {
  if (!target.startsWith(PLAYGROUND)) return null;
  const rest = target.slice(PLAYGROUND.length);
  const published = document.documentElement.dataset.playground;
  if (published) return new URL(published, location.href).href + rest;
  const served = location.protocol === "http:" && location.pathname.startsWith("/explorer/");
  return served ? `${location.origin}/${rest}` : target;
}

// The masthead's link to the playground goes where the book's do.
for (const link of document.querySelectorAll(".playground-home")) {
  link.href = playgroundLink(link.href);
}

// Book links are relative to docs/book/. A page of the book opens here; anything else in the
// repository opens on GitHub.
function bookLink(target, page) {
  if (target.startsWith("#")) return `#book/${page}/${target.slice(1)}`;
  const playground = playgroundLink(target);
  if (playground) return playground;
  const base = "https://repository.invalid/docs/book/";
  const url = new URL(target, base);
  if (url.origin !== new URL(base).origin) return target;
  const path = url.pathname.slice(1);
  if (/^docs\/book\/[\w-]+\.md$/.test(path)) return pageLink(path, url.hash.slice(1));
  return repository + path + url.hash;
}

function crateLink(text) {
  return Object.hasOwn(items.crate, text) ? `#crate/${text}` : null;
}

let shownPage = null;

function renderPage(id, item) {
  if (shownPage === id) return;
  shownPage = id;
  closeCode(false);
  const links = { link: (target) => bookLink(target, id), code: crateLink };
  byId("reader").replaceChildren(renderMarkdown(item.text, links));
  for (const link of byId("reader").querySelectorAll("a[href]")) {
    // Every scenario opens in the same playground tab, the one the playground's own page names.
    if (link.hash.startsWith("#scenario/")) link.target = "e3-playground";
    if (!snippetKey(link)) continue;
    link.setAttribute("aria-controls", "code-panel");
    link.setAttribute("aria-expanded", "false");
  }
}

// A link from the book into this repository shows its code beside the text, when generate.py
// copied it into snippets.js: the item on the linked line, or a short file. A modified click, and
// any other link, still goes to GitHub.
const FOLDED_LINES = 40;
const codePanel = byId("code-panel");
let shownCode = null;

function snippetKey(link) {
  const href = link.getAttribute("href") ?? "";
  const key = href.startsWith(repository) ? href.slice(repository.length) : null;
  return key && Object.hasOwn(snippets, key) ? key : null;
}

// One array of text and token spans per line. A token can span lines, as a block comment does.
function codeLines(parts) {
  const lines = [[]];
  for (const part of parts) {
    const text = typeof part === "string" ? part : part.textContent;
    text.split("\n").forEach((piece, i) => {
      if (i) lines.push([]);
      if (!piece) return;
      if (typeof part === "string") {
        lines.at(-1).push(piece);
      } else {
        const token = part.cloneNode(false);
        token.textContent = piece;
        lines.at(-1).push(token);
      }
    });
  }
  return lines;
}

function renderCode(key, all) {
  const snippet = snippets[key];
  const lines = snippet.text.split("\n");
  // Folding a few lines would hide less than the button takes.
  const count = all || lines.length <= FOLDED_LINES + 10 ? lines.length : FOLDED_LINES;
  const source = lines.slice(0, count).join("\n");
  const parts = key.split("#")[0].endsWith(".rs") ? highlightRust(source) : [source];
  byId("code-body").replaceChildren(
    ...codeLines(parts).map((tokens, i) => {
      const line = element("span", "code-line", "");
      line.append(...tokens);
      line.dataset.line = snippet.start + i;
      if (snippet.start + i === snippet.anchor) line.classList.add("is-anchor");
      return line;
    }),
  );
  const more = byId("code-more");
  more.hidden = count === lines.length;
  more.textContent = `Show all ${lines.length} lines`;
}

// The text beside the panel reflows. Keep the link where the reader saw it, and above a bottom sheet.
function keepInView(link, top) {
  window.scrollBy(0, link.getBoundingClientRect().top - top);
  const panel = codePanel.getBoundingClientRect();
  const visible = codePanel.hidden || panel.left > 0 ? innerHeight : panel.top;
  const bottom = link.getBoundingClientRect().bottom;
  if (bottom > visible - 12) window.scrollBy(0, bottom - visible + 48);
}

function showCode(key, link) {
  const snippet = snippets[key];
  const path = key.split("#")[0];
  const count = snippet.text.split("\n").length;
  const end = snippet.start + count - 1;
  const top = link.getBoundingClientRect().top;
  shownCode?.link.setAttribute("aria-expanded", "false");
  shownCode = { key, link };
  link.setAttribute("aria-expanded", "true");
  byId("code-title").textContent = link.textContent;
  byId("code-where").textContent =
    `${path} · ${count === 1 ? `line ${snippet.start}` : `lines ${snippet.start}–${end}`}`;
  byId("code-github").href = `${repository}${path}#L${snippet.start}${count > 1 ? `-L${end}` : ""}`;
  renderCode(key, false);
  byId("code-view").scrollTo(0, 0);
  codePanel.hidden = false;
  document.body.classList.add("code-open");
  keepInView(link, top);
  byId("code-title").focus({ preventScroll: true });
}

function closeCode(returnFocus) {
  if (!shownCode) return;
  const { link } = shownCode;
  const top = link.getBoundingClientRect().top;
  shownCode = null;
  link.setAttribute("aria-expanded", "false");
  codePanel.hidden = true;
  document.body.classList.remove("code-open");
  if (!link.isConnected) return;
  keepInView(link, top);
  if (returnFocus) link.focus({ preventScroll: true });
}

byId("reader").addEventListener("click", (event) => {
  const link = event.target.closest("a[aria-controls='code-panel']");
  const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (!link || modified || event.button !== 0) return;
  event.preventDefault();
  if (shownCode?.link === link) closeCode(true);
  else showCode(snippetKey(link), link);
});
byId("code-close").addEventListener("click", () => closeCode(true));
byId("code-more").addEventListener("click", () => {
  renderCode(shownCode.key, true);
  byId("code-view").focus({ preventScroll: true });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && shownCode) closeCode(true);
});

function kicker(kind, item) {
  if (kind === "crate") return `Crate / ${item.role}`;
  if (kind === "concept") return `Concept / Chapter ${item.chapter}`;
  if (!item.marker) return "Book / Contents";
  return `Book / ${/\d/.test(item.marker) ? "Chapter" : "Appendix"} ${item.marker}`;
}

function render() {
  const { kind, id, section } = selection();
  const item = items[kind][id];
  const reading = kind === "book";
  lastSelected[kind] = id;
  document.title = `${item.title} · Ciphernode explorer`;
  byId("item-kind").textContent = kicker(kind, item);
  byId("item-title").textContent = item.title;
  byId("description").textContent = item.description ?? "";
  byId("description").hidden = reading;
  const source = byId("source-link");
  source.href = repository + item.source;
  source.textContent = sourceLabels[kind];
  renderIndex(kind, id);
  byId("map").hidden = reading;
  byId("context").hidden = reading;
  byId("reader").hidden = !reading;
  if (reading) {
    byId("external").hidden = true;
    renderPage(id, item);
  } else {
    closeCode(false);
    renderMap(kind, id, item);
    renderContext(kind, id, item);
  }
  return reading && section;
}

// Scroll to a book section, or bring the title back after a link far down a long page.
function reveal(section) {
  const title = byId("item-title");
  const heading =
    section && byId("reader").querySelector(`[data-section="${CSS.escape(section)}"]`);
  if (heading) heading.scrollIntoView();
  else if (title.getBoundingClientRect().top < 0) title.scrollIntoView();
  return heading || title;
}

// The head of index.html has set the theme. The switch changes it and remembers the choice;
// until the reader makes one, the theme follows the system's.
const themeKey = "explorer-theme";
const themeButtons = byId("theme").querySelectorAll("button");

function chosenTheme() {
  try {
    return localStorage.getItem(themeKey);
  } catch {
    return null;
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  for (const button of themeButtons) {
    button.setAttribute("aria-pressed", String(button.value === theme));
  }
}

for (const button of themeButtons) {
  button.addEventListener("click", () => {
    try {
      localStorage.setItem(themeKey, button.value);
    } catch {}
    applyTheme(button.value);
  });
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
  if (!chosenTheme()) applyTheme(event.matches ? "dark" : "light");
});
applyTheme(document.documentElement.dataset.theme);

byId("appendix-link").href = "#book/appendix-d-dependencies";
byId("picker").addEventListener("change", (event) => {
  location.hash = `${selection().kind}/${event.target.value}`;
});
document.querySelector(".skip").addEventListener("click", (event) => {
  event.preventDefault();
  byId("item-title").focus();
});
window.addEventListener("hashchange", () => {
  const usingPicker = document.activeElement === byId("picker");
  const target = reveal(render());
  if (!usingPicker) target.focus({ preventScroll: true });
});
reveal(render());
new ResizeObserver(drawConnections).observe(byId("plot"));
