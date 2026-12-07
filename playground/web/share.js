"use strict";

// Sharing a run. The server keeps each run as a recipe: the setup it started from, then every
// change since, in order, steps included. The world is deterministic, so the same recipe rebuilds
// the same world, at the same moment. A link carries the recipe, with the E3 and the row on
// screen, packed into its address: http://127.0.0.1:4747/#run=1.…

/// Where a colleague's playground runs unless they chose a port.
const SHARE_ORIGIN = "http://127.0.0.1:4747";
const RUN_LINK = "#run=";
const RUN_FORMAT = "1";
/// Longer links than this may not survive every chat: a file is safer.
const LONG_LINK = 8000;

const sharing = { link: null, shared: null };

/// JSON, deflated, in base64url: what follows `#run=1.` in a link.
async function pack(value) {
  const json = new Blob([JSON.stringify(value)]);
  const deflated = json.stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(deflated).arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function unpack(text) {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const inflated = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(inflated).text());
}

/// The run in a link or a file, or why there is none.
async function readShared(text) {
  const at = text.indexOf(RUN_LINK);
  if (at >= 0) {
    const [format, packed] = text.slice(at + RUN_LINK.length).trim().split(".", 2);
    if (format !== RUN_FORMAT || !packed) throw new Error("it comes from another playground");
    try {
      return await unpack(packed);
    } catch {
      throw new Error("the link is damaged, perhaps cut short");
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("it is not JSON");
  }
}

/// How much a recipe holds, in words.
function describe(recipe) {
  const steps = recipe.moves.reduce((sum, move) => sum + (move.op === "steps" ? move.count : 0), 0);
  const changes = recipe.moves.filter((move) => !["steps", "wait"].includes(move.op)).length;
  const { operators, seed, terms } = recipe.setup;
  const size = SIZES[terms?.size]?.name ?? "Minimum";
  return `${operators} operators, a ${size} committee and seed ${seed}, then ${changes} change${changes === 1 ? "" : "s"} and ${fmt(steps)} deliveries`;
}

async function openShare() {
  closeMenus();
  closePopover();
  closeSettings();
  help(false);
  const response = await fetch("/api/recipe");
  const recipe = await response.json();
  sharing.shared = { recipe, view: { focus: view.focus, selected: view.selected } };
  sharing.link = `${SHARE_ORIGIN}/${RUN_LINK}${RUN_FORMAT}.${await pack(sharing.shared)}`;
  const selected = store.byId.get(view.selected);
  const where = selected
    ? ` It opens on the row you selected: ${operatorName(selected.lane)} at ${fmt(selected.at)} s.`
    : "";
  $("share-summary").textContent = `This run: ${describe(recipe)}, up to ${fmt(store.now)} s.${where}`;
  $("share-link").value = sharing.link;
  $("share-long").hidden = sharing.link.length <= LONG_LINK;
  $("share-copy").textContent = "Copy link";
  $("share-paste").value = "";
  $("share").hidden = false;
  $("share-link").select();
}

function closeShare() {
  $("share").hidden = true;
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(sharing.link);
    $("share-copy").textContent = "Copied";
  } catch {
    $("share-link").select();
    toast("The browser would not copy it: the link is selected, copy it from the box.", true);
  }
}

function downloadRun() {
  const file = new Blob([JSON.stringify(sharing.shared, null, 2)], { type: "application/json" });
  const anchor = el("a");
  anchor.href = URL.createObjectURL(file);
  anchor.download = `playground-run-${store.now}s.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

/// Rebuilds a shared run here, and shows what its sender had on screen.
async function loadShared(shared) {
  const recipe = shared?.recipe ?? shared;
  if (!recipe?.setup || !Array.isArray(recipe.moves)) {
    toast("That is not a playground run.", true);
    return;
  }
  closeShare();
  if (tourActive()) endTour();
  stopPlaying();
  $("invite").hidden = true;
  const reply = await send({ op: "replay", recipe });
  if (!reply?.ok) return;
  const { focus, selected } = shared.view ?? {};
  if (focus !== undefined && focus !== null && focus !== view.focus) {
    if (store.chain.some((request) => request.e3 === focus)) {
      view.focus = focus;
      layout();
      renderRows();
      renderHeads();
      renderBand(false);
      renderControls();
    }
  }
  if (selected !== undefined && selected !== null && store.byId.has(selected)) {
    select(selected, { scroll: true });
  }
  toast(reply.note ?? `A shared run: ${describe(recipe)}, up to ${fmt(store.now)} s.`, Boolean(reply.note));
}

async function openPasted() {
  const text = $("share-paste").value.trim();
  if (!text) return;
  try {
    await loadShared(await readShared(text));
  } catch (error) {
    toast(`That does not hold a playground run: ${error.message}.`, true);
  }
}

async function openFile(event) {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    await loadShared(await readShared(await file.text()));
  } catch (error) {
    toast(`That file does not hold a playground run: ${error.message}.`, true);
  }
}

/// A link to a run opens it: once the page has the world, so the replay comes after it.
async function openSharedLink() {
  if (!location.hash.startsWith(RUN_LINK)) return;
  const link = location.hash;
  // The link goes first: a reload must not rebuild the run over what was done since.
  history.replaceState(null, "", location.pathname + location.search);
  if (store.run === null) {
    await new Promise((resolve) => document.addEventListener("world", resolve, { once: true }));
  }
  try {
    await loadShared(await readShared(link));
  } catch (error) {
    toast(`That link does not hold a playground run: ${error.message}.`, true);
  }
}

function setUpShare() {
  $("share-button").addEventListener("click", openShare);
  $("share-close").addEventListener("click", closeShare);
  $("share").addEventListener("click", (event) => {
    if (event.target === $("share")) closeShare();
  });
  $("share-copy").addEventListener("click", copyLink);
  $("share-download").addEventListener("click", downloadRun);
  $("share-open").addEventListener("click", openPasted);
  $("share-paste").addEventListener("keydown", (event) => {
    if (event.key === "Enter") openPasted();
  });
  $("share-file").addEventListener("change", openFile);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("share").hidden) closeShare();
  });
  window.addEventListener("hashchange", openSharedLink);
  openSharedLink();
}

document.addEventListener("DOMContentLoaded", setUpShare);
