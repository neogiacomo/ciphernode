// The world of the published playground. The site has no server: this worker runs a world of its
// own, built to WebAssembly from the playground's Rust, and answers the page as the server would.
// Each page starts its own, so nobody shares a world, and nothing leaves the browser.
import init, { Playground } from "./pkg/e3_playground.js";

const ready = init().then(() => new Playground());

self.addEventListener("message", async ({ data }) => {
  const { id, method, url, body } = data;
  try {
    const answer = (await ready).answer(method, url, body);
    self.postMessage({ id, status: answer.status, body: answer.body });
    answer.free();
  } catch (error) {
    // A panic leaves the module unusable: every later request fails the same way.
    const reply = { ok: false, error: `The world in this page stopped: ${error}` };
    self.postMessage({ id, status: 500, body: JSON.stringify(reply) });
  }
});
