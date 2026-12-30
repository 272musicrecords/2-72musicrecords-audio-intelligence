import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startPreviewServer } from "../companion/preview-server.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rendererRoot = resolve(root, "companion/renderer");
const htmlSource = readFileSync(resolve(rendererRoot, "index.html"), "utf8");
const cssSource = readFileSync(resolve(rendererRoot, "styles.css"), "utf8");
const rendererSource = readFileSync(resolve(rendererRoot, "renderer.js"), "utf8");
const mockSource = readFileSync(resolve(root, "companion/preview/mock-preload.js"), "utf8");

async function withServer(run) {
  const server = await startPreviewServer(0);
  try {
    const address = server.address();
    return await run(`http://127.0.0.1:${address.port}`, address);
  } finally {
    await new Promise((resolveClose, rejectClose) => {
      server.close((error) => error ? rejectClose(error) : resolveClose());
    });
  }
}

test("preview serves the existing renderer assets and injects the isolated bridge before renderer.js", async () => {
  await withServer(async (base, address) => {
    assert.equal(address.address, "127.0.0.1");
    const [page, css, renderer, mock] = await Promise.all([
      fetch(base + "/"),
      fetch(base + "/styles.css"),
      fetch(base + "/renderer.js"),
      fetch(base + "/__preview/mock-preload.js"),
    ]);
    assert.deepEqual([page.status, css.status, renderer.status, mock.status], [200, 200, 200, 200]);

    const pageText = await page.text();
    assert.match(pageText, /Content-Security-Policy/);
    assert.ok(pageText.indexOf('src="/__preview/mock-preload.js"') < pageText.indexOf('src="renderer.js"'));
    assert.equal(await css.text(), cssSource);
    assert.equal(await renderer.text(), rendererSource);
    assert.equal(await mock.text(), mockSource);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  });
});

test("preview bridge reports disconnected state and cannot start OAuth, plan usage, or external navigation", async () => {
  const window = {};
  runInNewContext(mockSource, { window, queueMicrotask });
  const state = await window.aia.getState();
  assert.equal(state.session.status, "disconnected");
  assert.equal(state.session.sharing, false);
  assert.equal(state.models.length, 0);
  assert.equal(state.localService.status, "unknown");
  assert.match(state.notice, /Browser-Vorschau/);
  await assert.rejects(window.aia.signIn(), /nicht verfügbar/);
  await assert.rejects(window.aia.enablePlanUsage(), /nicht verfügbar/);
  await assert.rejects(window.aia.openUsage(), /nicht verfügbar/);
  assert.doesNotMatch(mockSource, /\bfetch\s*\(|XMLHttpRequest|https?:\/\//);
});

test("preview rejects write methods and unknown paths", async () => {
  await withServer(async (base) => {
    const write = await fetch(base + "/", { method: "POST" });
    const missing = await fetch(base + "/not-an-asset");
    assert.equal(write.status, 405);
    assert.equal(write.headers.get("allow"), "GET, HEAD");
    assert.equal(missing.status, 404);
  });
});
