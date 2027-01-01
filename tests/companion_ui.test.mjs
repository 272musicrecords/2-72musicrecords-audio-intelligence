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

test("settings connects only to a local LM Studio server and exposes model selection", () => {
  const ids = ["status-pill", "status-text", "identity", "local-ai-url", "connect-local-ai",
    "refresh-models", "model", "local-pill", "local-text", "notice"];
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), `Missing local AI control: ${id}`);
  for (const method of ["refreshLocalAI", "selectModel"]) {
    assert.ok(renderer.includes(`callPreload("${method}"`), `Missing preload method: ${method}`);
  }
  assert.doesNotMatch(renderer, /signIn|enablePlanUsage|openUsage/);
  assert.match(html, /http:\/\/127\.0\.0\.1:1234\/v1/);
  assert.match(html, /Nur localhost ist zugelassen/);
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
    append: (...children) => { element.children.push(...children); },
    attributes: {},
  };
  Object.defineProperty(element, "className", {
    get: () => [...classNames].join(" "),
    set: (value) => { classNames.clear(); String(value).split(/\s+/).filter(Boolean).forEach((name) => classNames.add(name)); },
  });
  return element;
}

function makeRendererHarness({ localAIError = null, audioReport = null } = {}) {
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
    getState: async () => ({ localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" }, models: [], localService: { status: "starting" } }),
    refreshLocalAI: (baseUrl) => { if (localAIError) throw localAIError; calls.push("refreshLocalAI:" + baseUrl); },
    selectModel: (slug) => { calls.push("selectModel:" + slug); },
    importAudio: async () => {
      calls.push("importAudio");
      if (!audioReport) throw new Error("No audio report configured for this test.");
      return audioReport;
    },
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

test("plugin status distinguishes successful VST3 and Logic Pro AUv2 installation", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [],
    localService: { status: "ready" },
    updates: {
      status: "no_release",
      installedVersion: "0.1.0",
      bundledInstalled: true,
      audioUnitStatus: "installed_bundled",
      audioUnitVersion: "0.1.0",
      audioUnitInstalled: true,
    },
  });
  assert.equal(
    harness.elements.get("update-status").textContent,
    "VST3 installiert · Studio One neu starten · AUv2 installiert · Logic Pro neu starten"
  );
});

test("plugin status distinguishes a GitHub VST3 update from first installation", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [],
    localService: { status: "ready" },
    updates: {
      status: "updated",
      installedVersion: "0.2.0",
      previousVersion: "0.1.0",
      bundledInstalled: false,
      bundledUpdated: false,
      audioUnitStatus: "already_installed",
      audioUnitVersion: "0.1.0",
    },
  });
  assert.equal(
    harness.elements.get("update-status").textContent,
    "VST3 aktualisiert · Studio One neu starten"
  );
});

test("plugin status reports a Companion-bundled VST3 seed upgrade", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [],
    localService: { status: "ready" },
    updates: {
      status: "no_release",
      installedVersion: "0.2.0",
      bundledInstalled: false,
      bundledUpdated: true,
    },
  });
  assert.equal(
    harness.elements.get("update-status").textContent,
    "VST3 aus der Companion-App aktualisiert · Studio One neu starten"
  );
});

test("plugin status reports a newer Logic Pro AUv2 component with a restart hint", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [],
    localService: { status: "ready" },
    updates: {
      status: "current",
      installedVersion: "0.1.0",
      audioUnitStatus: "updated_bundled",
      audioUnitVersion: "0.2.0",
      audioUnitUpdated: true,
    },
  });
  assert.equal(
    harness.elements.get("update-status").textContent,
    "AUv2 aktualisiert · Logic Pro neu starten"
  );
});

test("AUv2 seed failure remains visible without hiding VST3 release status", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [],
    localService: { status: "ready" },
    updates: {
      status: "no_release",
      audioUnitStatus: "error",
      audioUnitMessage: "AUv2 bundle missing",
    },
  });
  assert.match(harness.elements.get("update-status").textContent, /Noch kein stabiles GitHub-Release/);
  assert.match(harness.elements.get("update-status").textContent, /AUv2: AUv2 bundle missing/);
});

test("navigation switches views and local AI settings call the preload bridge", async () => {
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

  harness.elements.get("local-ai-url").value = "http://127.0.0.1:1234/v1";
  await harness.elements.get("connect-local-ai").listeners.get("click")();
  harness.stateListener({
    localAI: { status: "connected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [{ slug: "local-test-model", displayName: "Local test model" }],
    selectedModel: "local-test-model", localService: { status: "ready" },
  });
  await harness.elements.get("refresh-models").listeners.get("click")();
  harness.elements.get("model").value = "local-test-model";
  harness.elements.get("model").listeners.get("change")();
  assert.deepEqual(harness.calls, [
    "refreshLocalAI:http://127.0.0.1:1234/v1",
    "refreshLocalAI:http://127.0.0.1:1234/v1",
    "selectModel:local-test-model",
  ]);
});

test("renderer reports rejected LM Studio connection attempts and local socket failures", async () => {
  const harness = makeRendererHarness({ localAIError: new Error("LM Studio nicht erreichbar") });
  await Promise.resolve();
  await harness.elements.get("connect-local-ai").listeners.get("click")();
  assert.equal(harness.elements.get("notice").textContent, "LM Studio nicht erreichbar");

  harness.stateListener({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1", message: "LM Studio nicht erreichbar" },
    models: [], localService: { status: "error" },
  });
  assert.equal(harness.elements.get("local-pill").textContent, "Nicht verfügbar");
  assert.equal(harness.elements.get("bridge-summary").textContent, "Plugin-Dienst nicht verfügbar");
  assert.equal(harness.elements.get("bridge-dot").classList.contains("is-error"), true);
});


test("WAV import enables the real 101-role review only with a permitted model and displays its returned ledger", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    localAI: { status: "connected", baseUrl: "http://127.0.0.1:1234/v1" },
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

test("review dashboard reports only Chief-approved public learning knowledge", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  const baseState = {
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [],
    localService: { status: "ready" },
    lastReview: {
      analysisId: "AIA-KNOWLEDGE-TEST",
      status: "completed",
      totalReviewContexts: 101,
      completion: { completed: 101, insufficient_input: 0, failed: 0, timed_out: 0, skipped: 0, total: 101 },
      readiness: "review_required",
      chiefSummary: "Quellenhinweise wurden als Hintergrundwissen verwendet.",
      findingCount: 0,
      reviewRoles: [],
      departments: [],
      knowledgeRetrieval: {
        status: "loaded",
        publicResearch: {
          status: "loaded",
          approvedNoteCount: 7,
          sourceCount: 12,
          modelName: "Qwen3-4B-GGUF-Q4_K_M",
        },
      },
    },
  };
  harness.stateListener(baseState);
  assert.match(harness.elements.get("review-knowledge-status").textContent, /7 freigegebene Wissensnotizen aus 12 Quellen/);
  assert.match(harness.elements.get("review-knowledge-status").textContent, /Qwen3-4B-GGUF-Q4_K_M/);

  harness.stateListener({
    ...baseState,
    lastReview: {
      ...baseState.lastReview,
      knowledgeRetrieval: {
        status: "not_configured",
        publicResearch: { status: "not_available", approvedNoteCount: 0, sourceCount: 0, modelName: null },
      },
    },
  });
  assert.equal(
    harness.elements.get("review-knowledge-status").textContent,
    "Öffentliche Lernbasis: keine freigegebenen Wissensnotizen geladen."
  );
});

test("review dashboard renders individual states for all returned review contexts", async () => {
  const harness = makeRendererHarness();
  await Promise.resolve();
  harness.stateListener({
    localAI: { status: "connected", baseUrl: "http://127.0.0.1:1234/v1" },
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


test("settings enforce a local-only LM Studio provider", () => {
  assert.match(html, /LM Studio/);
  assert.match(html, /http:\/\/127\.0\.0\.1:1234\/v1/);
  assert.match(html, /Nur localhost ist zugelassen/);
  assert.match(html, /Modellgewichte werden einmal heruntergeladen; die Review-Anfragen laufen lokal auf deinem Mac/);
  assert.match(html, /keine Cloud-KI und keine Gebühren pro Anfrage/i);
  assert.doesNotMatch(html, /ChatGPT|OpenAI|DevKit|Plan-Nutzung/);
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
    localAI: { status: "connected", baseUrl: "http://127.0.0.1:1234/v1" },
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


// Real stereo metrics are displayed, while the Vectorscope remains explicitly unavailable.
test("WAV channel readouts display 4x oversampled true peak in dBTP", async () => {
  const audioReport = {
    schema_version: "1.0", status: "ok", analysis_type: "sample_peak_rms",
    source: { file_name: "true-peak-fixture.wav", encoding: "pcm_integer",
      bits_per_sample: 16, valid_bits_per_sample: 16, channel_mask: 3,
      sample_rate_hz: 48000, channel_count: 2, frame_count: 48000, duration_seconds: 1 },
    channels: [
      { channel: 1, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.7071, sample_peak_dbfs: -3.01,
        true_peak_status: "available", true_peak_reason: null, true_peak_linear: 1.01,
        true_peak_dbtp: 20 * Math.log10(1.01), true_peak_oversampling_factor: 4,
        true_peak_oversampled_sample_rate_hz: 192000, rms_linear: 0.5, rms_dbfs: -6.02 },
      { channel: 2, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.5, sample_peak_dbfs: -6.02,
        true_peak_status: "unavailable", true_peak_reason: "non_finite_samples",
        true_peak_linear: null, true_peak_dbtp: null, true_peak_oversampling_factor: 4,
        true_peak_oversampled_sample_rate_hz: 192000, rms_linear: 0.35, rms_dbfs: -9.12 },
    ],
    stereo_metrics: null,
    spectrum: null,
    waveform: null,
    limitations: [],
  };
  const harness = makeRendererHarness({ audioReport });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();
  const cards = harness.elements.get("peak-readouts").children;
  const leftRows = cards[0].children.filter((child) => child.className === "channel-metric");
  const rightRows = cards[1].children.filter((child) => child.className === "channel-metric");
  assert.equal(leftRows[2].children[0].textContent, "True Peak");
  assert.equal(leftRows[2].children[1].textContent, "0.09 dBTP");
  assert.equal(rightRows[2].children[1].textContent, "Nicht verfügbar");
  assert.match(harness.elements.get("peak-footnote").textContent, /4× True-Peak-Schätzung/);
});

test("WAV import displays zero-lag correlation and measured mid-side values", async () => {
  const audioReport = {
    schema_version: "1.0", status: "ok", analysis_type: "sample_peak_rms",
    source: { file_name: "stereo-fixture.wav", encoding: "pcm_integer", bits_per_sample: 32,
      valid_bits_per_sample: 24, channel_mask: 3,
      sample_rate_hz: 48000, channel_count: 2, frame_count: 4, duration_seconds: 4 / 48000 },
    channels: [
      { channel: 1, sample_count: 4, finite_sample_count: 4, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.9, sample_peak_dbfs: -0.92,
        rms_linear: 0.5, rms_dbfs: -6.02 },
      { channel: 2, sample_count: 4, finite_sample_count: 4, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.8, sample_peak_dbfs: -1.94,
        rms_linear: 0.4, rms_dbfs: -7.96 },
    ],
    stereo_metrics: { finite_pair_count: 4, non_finite_pair_count: 0,
      left_rms_dbfs: -6.02, right_rms_dbfs: -7.96, mid_rms_dbfs: -6.90,
      side_rms_dbfs: -18.00, side_to_mid_db: -11.10, side_to_mid_valid: true,
      correlation: 0.875, correlation_valid: true },
    limitations: [],
  };
  const harness = makeRendererHarness({ audioReport });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();
  assert.ok(harness.calls.includes("importAudio"));
  assert.match(harness.elements.get("audio-source-details").textContent,
    /32-Bit-Container \/ 24 gültige Bits/);
  assert.match(harness.elements.get("audio-source-details").textContent,
    /Lautsprecher-Maske 0x00000003/);
  assert.equal(harness.elements.get("phase-status").textContent, "Stereo-Messung vorhanden");
  assert.equal(harness.elements.get("stereo-correlation").textContent, "0.875");
  assert.equal(harness.elements.get("stereo-mid-rms").textContent, "-6.90 dBFS");
  assert.equal(harness.elements.get("stereo-side-rms").textContent, "-18.00 dBFS");
  assert.equal(harness.elements.get("stereo-width-ratio").textContent, "-11.10 dB");
  assert.equal(harness.elements.get("vectorscope-empty").textContent, "Vectorscope nicht berechnet");
});

test("WAV import renders a real third-octave spectrum on the logarithmic frequency axis", async () => {
  const audioReport = {
    schema_version: "1.0", status: "ok", analysis_type: "sample_peak_rms",
    source: { file_name: "spectrum-fixture.wav", encoding: "pcm_integer", bits_per_sample: 24,
      sample_rate_hz: 48000, channel_count: 2, frame_count: 48000, duration_seconds: 1 },
    channels: [
      { channel: 1, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.9, sample_peak_dbfs: -0.92,
        rms_linear: 0.63, rms_dbfs: -4.01 },
      { channel: 2, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.45, sample_peak_dbfs: -6.94,
        rms_linear: 0.31, rms_dbfs: -10.17 },
    ],
    stereo_metrics: null,
    spectrum: {
      status: "available", method: "third_octave_mean_power", frame_size: 16384,
      windows_analyzed_per_channel: 2, channel_aggregation: "mean_power_across_channels",
      contains_non_finite_samples: false, error: null,
      bands: [
        { center_hz: 25, low_hz: 22.27, high_hz: 28.06, valid: true,
          rms_linear: 0.001, rms_dbfs: -60, valid_channel_count: 2,
          valid_window_count: 4, invalid_window_count: 0, reason: null },
        { center_hz: 1000, low_hz: 890.9, high_hz: 1122.5, valid: true,
          rms_linear: 0.4, rms_dbfs: -7.96, valid_channel_count: 2,
          valid_window_count: 4, invalid_window_count: 0, reason: null },
        { center_hz: 20000, low_hz: 17817, high_hz: 22450, valid: true,
          rms_linear: 0.0001, rms_dbfs: -80, valid_channel_count: 2,
          valid_window_count: 4, invalid_window_count: 0, reason: null },
      ],
    },
    limitations: [],
  };
  const harness = makeRendererHarness({ audioReport });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();
  const trace = harness.elements.get("spectrum-trace");
  assert.equal(trace.hidden, false);
  assert.match(trace.attributes.d, /^M /);
  assert.match(trace.attributes.d, / L /);
  assert.equal(harness.elements.get("spectrum-empty").hidden, true);
  assert.equal(harness.elements.get("spectrum-status").textContent, "1/3-Oktav · 3 valide Bänder");
  assert.equal(harness.elements.get("spectrum-footnote").textContent,
    "Gemittelte Bandenergie · bis zu 2 Fenster je Kanal · Datenlücken bleiben getrennt · kein zeitaufgelöstes Spektrogramm");
});

test("spectrum plot keeps invalid third-octave bands as visible gaps", async () => {
  const audioReport = {
    schema_version: "1.0", status: "ok", analysis_type: "sample_peak_rms",
    source: { file_name: "spectrum-gaps.wav", encoding: "pcm_integer", bits_per_sample: 24,
      sample_rate_hz: 48000, channel_count: 2, frame_count: 48000, duration_seconds: 1 },
    channels: [
      { channel: 1, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.9, sample_peak_dbfs: -0.92,
        rms_linear: 0.63, rms_dbfs: -4.01 },
      { channel: 2, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.45, sample_peak_dbfs: -6.94,
        rms_linear: 0.31, rms_dbfs: -10.17 },
    ],
    stereo_metrics: null,
    spectrum: {
      status: "available", method: "third_octave_mean_power", frame_size: 16384,
      windows_analyzed_per_channel: 2, channel_aggregation: "mean_power_across_channels",
      contains_non_finite_samples: false, error: null,
      bands: [
        { center_hz: 25, low_hz: 22.27, high_hz: 28.06, valid: true,
          rms_linear: 0.001, rms_dbfs: -60, valid_channel_count: 2,
          valid_window_count: 4, invalid_window_count: 0, reason: null },
        { center_hz: 100, low_hz: 89.09, high_hz: 112.25, valid: true,
          rms_linear: 0.01, rms_dbfs: -40, valid_channel_count: 2,
          valid_window_count: 4, invalid_window_count: 0, reason: null },
        { center_hz: 1000, low_hz: 890.9, high_hz: 1122.5, valid: false,
          rms_linear: null, rms_dbfs: null, valid_channel_count: 0,
          valid_window_count: 0, invalid_window_count: 4, reason: "insufficient_samples" },
        { center_hz: 5000, low_hz: 4454.5, high_hz: 5612.5, valid: true,
          rms_linear: 0.004, rms_dbfs: -48, valid_channel_count: 2,
          valid_window_count: 4, invalid_window_count: 0, reason: null },
        { center_hz: 10000, low_hz: 8909, high_hz: 11225, valid: true,
          rms_linear: 0.0003, rms_dbfs: -70, valid_channel_count: 2,
          valid_window_count: 4, invalid_window_count: 0, reason: null },
      ],
    },
    limitations: [],
  };
  const harness = makeRendererHarness({ audioReport });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();

  const trace = harness.elements.get("spectrum-trace");
  const pathData = trace.attributes.d;
  assert.equal(trace.hidden, false);
  assert.equal((pathData.match(/M /g) ?? []).length, 2);
  assert.equal((pathData.match(/L /g) ?? []).length, 2);
  assert.match(harness.elements.get("spectrum-status").textContent, /4 valide Bänder/);
  assert.match(harness.elements.get("spectrum-footnote").textContent, /Datenlücken bleiben getrennt/);
});

test("mono WAV import never fabricates stereo metrics", async () => {
  const audioReport = {
    schema_version: "1.0", status: "ok", analysis_type: "sample_peak_rms",
    source: { file_name: "mono-fixture.wav", encoding: "pcm_integer", bits_per_sample: 16,
      sample_rate_hz: 44100, channel_count: 1, frame_count: 4, duration_seconds: 4 / 44100 },
    channels: [{ channel: 1, sample_count: 4, finite_sample_count: 4, non_finite_sample_count: 0,
      contains_non_finite_samples: false, sample_peak_linear: 0.5, sample_peak_dbfs: -6.02,
      rms_linear: 0.3, rms_dbfs: -10.46 }],
    stereo_metrics: null, limitations: [],
  };
  const harness = makeRendererHarness({ audioReport });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();
  assert.equal(harness.elements.get("phase-status").textContent, "Mono · keine Stereomessung");
  assert.equal(harness.elements.get("stereo-correlation").textContent, "Nicht verfügbar");
  assert.equal(harness.elements.get("stereo-width-ratio").textContent, "Nicht verfügbar");
  assert.match(harness.elements.get("phase-footnote").textContent, /nur für genau zwei Kanäle/);
});


test("integrated LUFS uses the real BS.1770-6 value and keeps unfinished descriptors unavailable", async () => {
  const report = {
    schema_version: "1.0",
    status: "ok",
    source: { file_name: "loudness.wav", encoding: "pcm_integer", bits_per_sample: 16,
      sample_rate_hz: 48000, channel_count: 2, frame_count: 48000, duration_seconds: 1 },
    channels: [], stereo_metrics: null, spectrum: null, waveform: null,
    loudness: {
      method: "ITU-R BS.1770-6 Annex 1", status: "available", reason: null,
      integrated_lufs: -2.96, absolute_gated_lufs: -2.96, relative_gate_lufs: -12.96,
      total_gating_blocks: 7, absolute_gated_blocks: 7, relative_gated_blocks: 7,
    },
  };
  const harness = makeRendererHarness({ audioReport: report });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();
  assert.equal(harness.elements.get("loudness-primary-value").textContent, "-3.0");
  assert.equal(harness.elements.get("loudness-integrated").textContent, "-3.0");
  assert.equal(harness.elements.get("loudness-status").textContent, "Integrated · BS.1770-6");
  assert.match(harness.elements.get("loudness-footnote").textContent, /7 von 7 400-ms-Blöcken/);
  assert.equal(harness.elements.get("loudness-short-term").textContent, "—");
  assert.equal(harness.elements.get("loudness-momentary").textContent, "—");
  assert.equal(harness.elements.get("loudness-range").textContent, "—");
});

test("loudness UI explains unsupported high sample rates and does not fabricate live LUFS", async () => {
  const report = {
    schema_version: "1.0",
    status: "ok",
    source: { file_name: "high-rate.wav", encoding: "ieee_float", bits_per_sample: 32,
      sample_rate_hz: 96000, channel_count: 2, frame_count: 96000, duration_seconds: 1 },
    channels: [], stereo_metrics: null, spectrum: null, waveform: null,
    loudness: {
      method: "ITU-R BS.1770-6 Annex 1", status: "unavailable",
      reason: "unsupported_sample_rate", integrated_lufs: null,
      total_gating_blocks: 0, absolute_gated_blocks: 0, relative_gated_blocks: 0,
    },
  };
  const harness = makeRendererHarness({ audioReport: report });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();
  assert.equal(harness.elements.get("loudness-primary-value").textContent, "—");
  assert.match(harness.elements.get("loudness-footnote").textContent, /32–48 kHz/);
  assert.equal(harness.elements.get("loudness-short-term").textContent, "—");

  harness.stateListener({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    models: [], localService: { status: "ready" },
    livePluginCapture: {
      role: "full_mix", durationSeconds: 1, sampleRateHz: 48000, channelCount: 2,
      sampleCount: 48000, channels: [], stereo: null, spectrum: null, waveform: null,
    },
  });
  assert.equal(harness.elements.get("loudness-primary-value").textContent, "—");
  assert.match(harness.elements.get("loudness-footnote").textContent, /Live-VST3/);
});

test("waveform uses validated min/max envelopes and marks sampled live windows as non-continuous", () => {
  for (const id of ["waveform-status", "waveform-trace-left", "waveform-trace-right",
    "waveform-time-start", "waveform-time-end"]) {
    assert.match(html, new RegExp("id=\"" + id + "\""));
  }
  assert.match(renderer, /function renderWaveform\(/);
  assert.match(renderer, /continuousTime: report\.waveform\?\.continuous_time === true/);
  assert.match(renderer, /continuousTime: false/);
  assert.match(css, /\.waveform-trace-left/);
  assert.match(css, /\.waveform-trace-right/);
});

test("WAV import renders a full-file stereo min/max waveform", async () => {
  const audioReport = {
    schema_version: "1.0", status: "ok", analysis_type: "sample_peak_rms",
    source: { file_name: "waveform-fixture.wav", encoding: "pcm_integer", bits_per_sample: 16,
      sample_rate_hz: 48000, channel_count: 2, frame_count: 48000, duration_seconds: 1 },
    channels: [
      { channel: 1, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.9, sample_peak_dbfs: -0.92,
        rms_linear: 0.63, rms_dbfs: -4.01 },
      { channel: 2, sample_count: 48000, finite_sample_count: 48000, non_finite_sample_count: 0,
        contains_non_finite_samples: false, sample_peak_linear: 0.45, sample_peak_dbfs: -6.94,
        rms_linear: 0.31, rms_dbfs: -10.17 },
    ],
    stereo_metrics: null,
    waveform: {
      method: "min_max_envelope", source: "full_file", continuous_time: true,
      points_per_channel: 3,
      channels: [
        { channel: 1, points: [
          { min: -0.5, max: 0.5, valid: true },
          { min: -0.8, max: 0.7, valid: true },
          { min: -0.2, max: 0.3, valid: true },
        ] },
        { channel: 2, points: [
          { min: -0.3, max: 0.3, valid: true },
          { min: -0.4, max: 0.35, valid: true },
          { min: -0.2, max: 0.25, valid: true },
        ] },
      ],
    },
    limitations: [],
  };
  const harness = makeRendererHarness({ audioReport });
  await Promise.resolve();
  await harness.elements.get("import-wav").listeners.get("click")();
  const left = harness.elements.get("waveform-trace-left");
  const right = harness.elements.get("waveform-trace-right");
  assert.equal(left.hidden, false);
  assert.equal(right.hidden, false);
  assert.match(left.attributes.d, /^M /);
  assert.match(left.attributes.d, / V /);
  assert.equal(harness.elements.get("waveform-empty").hidden, true);
  assert.match(harness.elements.get("waveform-status").textContent, /WAV · vollständige Datei/);
  assert.equal(harness.elements.get("waveform-time-end").textContent, "1.00 s");
  assert.doesNotMatch(harness.elements.get("peak-footnote").textContent, /kein True-Peak- oder LUFS-Ergebnis/);
});
