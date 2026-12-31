import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(resolve(root, "companion/renderer/index.html"), "utf8");
const css = readFileSync(resolve(root, "companion/renderer/styles.css"), "utf8");
const renderer = readFileSync(resolve(root, "companion/renderer/renderer.js"), "utf8");

test("all six primary views have navigation and a matching view container", () => {
  const expected = ["analyzer", "projects", "findings", "review-team", "reports", "settings"];
  const targets = [...html.matchAll(/data-view-target="([^"]+)"/g)].map((match) => match[1]);
  const viewIds = [...html.matchAll(/id="([a-z-]+)-view"/g)].map((match) => match[1]);
  for (const name of expected) {
    assert.ok(targets.includes(name), `Missing navigation target: ${name}`);
    assert.ok(viewIds.includes(name), `Missing view container: ${name}`);
  }
  assert.match(renderer, /view\.hidden = view\.id !== name \+ "-view"/);
});

test("strict local-only Content Security Policy and local assets remain in place", () => {
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.match(csp, /connect-src 'none'/);
  assert.doesNotMatch(html, /(?:src|href)="https?:\/\//i);
  assert.doesNotMatch(css, /url\(\s*["']?https?:\/\//i);
});

test("settings keeps every existing account, consent, model, usage and socket control", () => {
  const ids = ["status-pill", "status-text", "identity", "sign-in", "enable-plan", "disconnect",
    "refresh-models", "model", "local-pill", "local-text", "open-usage", "notice"];
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), `Missing settings control: ${id}`);
  for (const method of ["signIn", "enablePlanUsage", "disconnect", "refreshModels", "selectModel", "openUsage"]) {
    assert.ok(renderer.includes(`callPreload("${method}"`), `Missing preload method: ${method}`);
  }
  assert.match(renderer, /window\.aia\?\./);
});

test("every analyzer instrument is present with truthful empty or unavailable state", () => {
  for (const id of ["loudness-title", "spectrum-title", "peak-title", "waveform-title", "phase-title",
    "analyzer-findings-title", "measurement-title"]) {
    assert.match(html, new RegExp(`id="${id}"`), `Missing instrument: ${id}`);
  }
  for (const label of ["Keine Spektraldaten", "Kein Audiopuffer geladen", "Keine Findings vorhanden",
    "Nicht implementiert", "Keine Daten", "Keine Zeitbasis"]) {
    assert.ok(html.includes(label), `Missing truthful state: ${label}`);
  }
  for (const illustrative of ["-9.5", "-1.2", "-12.4", "03:12.000", "Demo_Song_V1"]) {
    assert.ok(!html.includes(illustrative), `Mockup demo value leaked into the UI: ${illustrative}`);
  }
});

test("the analyzer follows the approved instrument order and axes", () => {
  const instrumentOrder = ["loudness-title", "spectrum-title", "peak-title", "waveform-title", "phase-title",
    "analyzer-findings-title", "measurement-title"];
  const positions = instrumentOrder.map((id) => html.indexOf(`id="${id}"`));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  for (const tick of ["0", "−12", "−24", "−36", "−48", "−60", "−72", "−84", "−96", "20", "50", "100", "200", "500", "1k", "2k", "5k", "10k", "20k"]) {
    assert.ok(html.includes(`>${tick}<`), `Missing spectrum axis tick: ${tick}`);
  }
  for (const tick of ["−6", "−18", "−30", "−42"]) assert.ok(html.includes(`>${tick}<`), `Missing meter tick: ${tick}`);
});

test("narrow layouts stack instruments and do not impose a page-wide minimum width", () => {
  assert.match(css, /html, body \{ min-width: 0/);
  assert.match(css, /@media \(max-width: 1180px\)/);
  assert.match(css, /\.top-instruments, \.mid-instruments, \.bottom-instruments \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /@media \(max-width: 640px\)/);
});

function makeElement(id, classes = [], dataset = {}) {
  const classNames = new Set(classes);
  const listeners = new Map();
  const element = {
    id, dataset, hidden: false, disabled: false, textContent: "", value: "", children: [], listeners,
    classList: {
      add: (...names) => names.forEach((name) => classNames.add(name)),
      remove: (...names) => names.forEach((name) => classNames.delete(name)),
      toggle: (name, force) => {
        const shouldAdd = force === undefined ? !classNames.has(name) : force;
        if (shouldAdd) classNames.add(name); else classNames.delete(name);
        return shouldAdd;
      },
      contains: (name) => classNames.has(name),
    },
    addEventListener: (type, listener) => listeners.set(type, listener),
    setAttribute: (name, value) => { element.attributes[name] = value; },
    removeAttribute: (name) => { delete element.attributes[name]; },
    replaceChildren: (...children) => { element.children = [...children]; },
    append: (child) => { element.children.push(child); },
    attributes: {},
  };
  Object.defineProperty(element, "className", {
    get: () => [...classNames].join(" "),
    set: (value) => { classNames.clear(); String(value).split(/\s+/).filter(Boolean).forEach((name) => classNames.add(name)); },
  });
  return element;
}

function makeRendererHarness({ signInError = null } = {}) {
  const elements = new Map();
  for (const [, id] of html.matchAll(/id="([^"]+)"/g)) elements.set(id, makeElement(id));
  const targets = [...html.matchAll(/<button class="([^"]+)"[^>]*data-view-target="([^"]+)"/g)]
    .map(([, classes, name]) => makeElement("", classes.split(/\s+/), { viewTarget: name }));
  const views = ["analyzer", "projects", "findings", "review-team", "reports", "settings"]
    .map((name) => elements.get(name + "-view"));
  const body = makeElement("body");
  let stateListener;
  const calls = [];
  const bridge = {
    onState: (listener) => { stateListener = listener; },
    getState: async () => ({ session: { status: "disconnected", sharing: false }, models: [], localService: { status: "starting" } }),
    signIn: () => { if (signInError) throw signInError; calls.push("signIn"); },
    enablePlanUsage: () => { calls.push("enablePlanUsage"); },
    disconnect: () => { calls.push("disconnect"); },
    refreshModels: () => { calls.push("refreshModels"); },
    selectModel: (slug) => { calls.push("selectModel:" + slug); },
    openUsage: () => { calls.push("openUsage"); },
    runReview: async (role) => {
      calls.push("runReview:" + role);
      return {
        analysisId: "AIA-UI-TEST",
        status: "partial",
        totalReviewContexts: 101,
        completion: { completed: 3, insufficient_input: 98, failed: 0, timed_out: 0, skipped: 0, total: 101 },
        readiness: "insufficient_data",
        chiefSummary: "Nur die vorhandene Evidenz wurde bewertet.",
        findingCount: 0,
        departments: [{ roleId: "LEAD-01", executionStatus: "completed", reviewStatus: "partial" }],
      };
    },
  };
  const document = {
    body,
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => makeElement(tag),
    querySelectorAll: (selector) => selector === "[data-view-target]" ? targets : selector === ".page-view" ? views : [],
  };
  runInNewContext(renderer, { document, window: { aia: bridge }, Promise, Boolean, Object, Error });
  return { elements, targets, views, body, calls, stateListener };
}

test("navigation switches views and settings controls still call the preload bridge", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  const expectedTitles = {
    analyzer: "Analyzer", projects: "Projekte", findings: "Findings",
    "review-team": "Review-Team", reports: "Berichte", settings: "Einstellungen",
  };
  for (const [name, title] of Object.entries(expectedTitles)) {
    harness.targets.find((item) => item.dataset.viewTarget === name).listeners.get("click")();
    assert.equal(harness.elements.get(name + "-view").hidden, false);
    assert.equal(harness.elements.get("page-title").textContent, title);
    assert.equal(harness.elements.get("analyzer-modes").hidden, name !== "analyzer");
    for (const view of harness.views) assert.equal(view.hidden, view.id !== name + "-view");
  }

  harness.elements.get("sign-in").listeners.get("click")();
  harness.stateListener({ session: { status: "connected", sharing: false }, models: [], localService: { status: "ready" } });
  harness.elements.get("enable-plan").listeners.get("click")();
  harness.elements.get("disconnect").listeners.get("click")();
  harness.stateListener({
    session: { status: "connected", sharing: true },
    models: [{ slug: "local-test-model", displayName: "Local test model" }],
    selectedModel: "local-test-model", localService: { status: "ready" },
  });
  harness.elements.get("refresh-models").listeners.get("click")();
  harness.elements.get("model").value = "local-test-model";
  harness.elements.get("model").listeners.get("change")();
  harness.elements.get("open-usage").listeners.get("click")();
  assert.deepEqual(harness.calls, ["signIn", "enablePlanUsage", "disconnect", "refreshModels", "selectModel:local-test-model", "openUsage"]);
});

test("renderer reports rejected actions and local socket failures", async () => {
  const harness = makeRendererHarness({ signInError: new Error("Anmeldung fehlgeschlagen") });
  await Promise.resolve();
  await harness.elements.get("sign-in").listeners.get("click")();
  assert.equal(harness.elements.get("notice").textContent, "Anmeldung fehlgeschlagen");

  harness.stateListener({ session: { status: "disconnected", sharing: false }, models: [], localService: { status: "error" } });
  assert.equal(harness.elements.get("local-pill").textContent, "Nicht verfügbar");
  assert.equal(harness.elements.get("bridge-summary").textContent, "Lokaler Dienst nicht verfügbar");
  assert.equal(harness.elements.get("bridge-dot").classList.contains("is-error"), true);
});


test("WAV import enables the real 101-role review only with a permitted model and displays its returned ledger", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    session: { status: "connected", sharing: true },
    models: [{ slug: "model-test", displayName: "Model Test" }],
    selectedModel: "model-test",
    importedAudio: { fileName: "local.wav", sampleRateHz: 48000, channelCount: 2, durationSeconds: 30 },
    reviewBusy: false,
    accountBusy: false,
    localService: { status: "ready" },
    lastReview: null,
  });
  const button = harness.elements.get("run-review");
  assert.equal(button.hidden, false);
  assert.equal(button.disabled, false);
  harness.elements.get("audio-role").value = "vocal_stem";
  await button.listeners.get("click")();
  assert.ok(harness.calls.includes("runReview:vocal_stem"));
  assert.equal(harness.elements.get("review-completed").textContent, "3 / 101");
  assert.equal(harness.elements.get("review-insufficient").textContent, "98");
  assert.equal(harness.elements.get("review-readiness").textContent, "Nicht genügend Daten");
  assert.equal(harness.elements.get("review-chief-summary").textContent, "Nur die vorhandene Evidenz wurde bewertet.");
  assert.equal(harness.elements.get("review-team-status").textContent, "Teilprüfung · 3 / 101 abgeschlossen");
});

test("review dashboard renders individual states for all returned review contexts", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    session: { status: "connected", sharing: true },
    models: [{ slug: "model-test", displayName: "Model Test" }],
    selectedModel: "model-test",
    importedAudio: { fileName: "local.wav", sampleRateHz: 48000, channelCount: 2, durationSeconds: 30 },
    reviewBusy: false,
    accountBusy: false,
    localService: { status: "ready" },
    lastReview: {
      status: "partial",
      totalReviewContexts: 101,
      completion: { completed: 2, insufficient_input: 99, failed: 0, timed_out: 0, skipped: 0, total: 101 },
      readiness: "insufficient_data",
      chiefSummary: "Eingaben fehlen.",
      findingCount: 0,
      departments: [],
      reviewRoles: [
        { roleId: "SPEC-001", title: "Source-file integrity", department: "Signal integrity", status: "completed" },
        { roleId: "SPEC-010", title: "Recording noise", department: "Vocal preparation", status: "insufficient_input" },
      ],
    },
  });
  const rows = harness.elements.get("review-role-list").children;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[0].children[0].textContent, "Source-file integrity");
  assert.equal(rows[0].children[1].textContent, "Abgeschlossen");
  assert.equal(rows[1].children[1].textContent, "Eingaben fehlen");
  assert.equal(harness.elements.get("review-team-status").textContent, "Teilprüfung · 2 / 101 abgeschlossen");
});


test("settings clearly disclose the noncommercial-only ChatGPT DevKit limit", () => {
  assert.match(html, /Nur für nichtkommerzielle Entwicklung und private Tests/);
  assert.match(html, /DevKit-Lizenz erlaubt keinen geschäftlichen Einsatz/);
  assert.match(html, /ChatGPT-Abo darf außerdem nicht dazu verwendet werden, Kundenanfragen zu erfüllen/);
  assert.match(html, /separat kommerziell lizenzierter Anbieter/);
  assert.match(html, /Studio-One-VST3/);
  assert.doesNotMatch(html, /AU-Integration|Audio Unit|Logic Pro/);
});

test("review team view can be started by the Studio One VST3 bridge as well as a local WAV review", () => {
  assert.match(html, /Eine lokale WAV-Analyse oder eine Messungsanfrage aus Studio One ist erforderlich/);
  assert.match(html, /starte das Review aus dem Studio-One-VST3/);
});


test("review dashboard shows live progress and waiting status for pending roles", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    session: { status: "connected", sharing: true },
    models: [{ slug: "model-test", displayName: "Model Test" }],
    selectedModel: "model-test",
    reviewBusy: true,
    accountBusy: false,
    localService: { status: "ready" },
    lastReview: {
      status: "running",
      totalReviewContexts: 101,
      completion: { completed: 2, insufficient_input: 1, failed: 0, timed_out: 0, skipped: 0, total: 101 },
      readiness: "insufficient_data",
      chiefSummary: "Die Prüfung läuft.",
      findingCount: 0,
      departments: [],
      reviewRoles: [
        { roleId: "SPEC-001", title: "Source-file integrity", department: "Signal integrity", status: "completed" },
        { roleId: "SPEC-002", title: "Sample integrity", department: "Signal integrity", status: "pending" },
        { roleId: "SPEC-010", title: "Recording noise", department: "Vocal preparation", status: "insufficient_input" },
      ],
    },
  });
  const rows = harness.elements.get("review-role-list").children;
  assert.equal(rows.length, 3);
  assert.equal(rows[1].children[1].textContent, "Wartet");
  assert.equal(harness.elements.get("review-team-status").textContent, "Review läuft · 2 / 101 Rollen abgeschlossen");
});
