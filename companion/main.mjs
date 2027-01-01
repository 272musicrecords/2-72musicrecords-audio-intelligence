import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { DEFAULT_BASE_URL, listLocalModels, normalizeLocalAIBaseUrl, requestLocalChatCompletion } from "./local-ai.mjs";
import { checkAndInstallPluginUpdate, installBundledAudioUnitIfMissing } from "./updater.mjs";
import { buildEvidencePackage, validateLoudnessResult } from "./evidence-package.mjs";
import { summarizePluginCapture } from "./plugin-capture.mjs";
import { validateWavMetadata } from "./wav-metadata.mjs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
import { appendFile, chmod, mkdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP_NAME = "272MusicRecords Audio Intelligence";
const APP_ID = "272musicrecords-audio-intelligence";
const APP_ENTRY_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = app.isPackaged ? process.resourcesPath : resolve(APP_ENTRY_DIR, "..");
const COMPANION_DIR = app.isPackaged ? APP_ENTRY_DIR : join(ROOT, "companion");
const AUDIO_RESOURCES_DIR = app.isPackaged ? join(process.resourcesPath, "audio") : join(ROOT, "build", "companion-audio");
const VST3_BUNDLE_NAME = "272MusicRecordsAudioIntelligence.vst3";
const AU_BUNDLE_NAME = "272MusicRecordsAudioIntelligence.component";
const MAX_SOCKET_REQUEST_BYTES = 6 * 1024 * 1024;
const MAX_BRIDGE_LINE_BYTES = 8 * 1024 * 1024;

app.setName(APP_NAME);
app.setPath("userData", join(app.getPath("appData"), APP_NAME));
app.setAppUserModelId("com.272musicrecords.audiointelligence");

let mainWindow;
let socketServer;
let socketPath;
let socketDirectory;
let descriptorPath;
let activeReview;
let reviewBusy = false;
let pluginReviewStarting = false;
let audioImportBusy = false;
let lastAudioReport;
let quitting = false;
let currentState = {
  localAI: { status: "disconnected", baseUrl: DEFAULT_BASE_URL, message: "LM Studio wurde noch nicht geprüft." },
  models: [],
  selectedModel: "",
  accountBusy: false,
  reviewBusy: false,
  localService: { status: "starting" },
  notice: "",
  updates: { status: "not_checked" },
  importedAudio: null,
  livePluginCapture: null,
  lastReview: null,
};

const userData = app.getPath("userData");
const knowledgePath = join(userData, "knowledge.db");
const preferencesPath = join(userData, "preferences.json");
const startupLogPath = join(userData, "startup.log");
const earlyStartupLogPath = join("/tmp", "272musicrecords-audio-intelligence-startup-" + process.pid + ".log");

let startupLogReady = false;
const pendingStartupLogs = [];

function logStartup(event, details = {}) {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    event,
    ...details,
  }) + "\n";
  try {
    appendFileSync(earlyStartupLogPath, line, { mode: 0o600 });
  } catch {
    // The independent early-start log is best-effort and must never block startup.
  }
  try {
    process.stderr.write("[272MusicRecords] " + line);
  } catch {
    // Diagnostic output must never interfere with startup.
  }
  if (startupLogReady) {
    void appendFile(startupLogPath, line, { mode: 0o600 }).catch(() => {});
  } else {
    pendingStartupLogs.push(line);
  }
}

logStartup("bootstrap:module-evaluated", {
  platform: process.platform,
  architecture: process.arch,
  electron: process.versions.electron,
  packaged: app.isPackaged,
  pid: process.pid,
});
app.on("will-finish-launching", () => logStartup("app:will-finish-launching"));
app.once("ready", () => logStartup("app:ready-event"));
app.on("browser-window-created", (_event, window) => {
  logStartup("app:browser-window-created", {
    id: window.id,
    webContentsId: window.webContents.id,
  });
});
app.on("web-contents-created", (_event, contents) => {
  logStartup("app:web-contents-created", {
    id: contents.id,
    type: contents.getType?.() ?? "unknown",
  });
  contents.on("render-process-gone", (_event, details) => {
    logStartup("app:render-process-gone", {
      webContentsId: contents.id,
      ...(details ?? {}),
    });
  });
  contents.on("preload-error", (_event, preloadPath, error) => {
    logStartup("app:preload-error", {
      webContentsId: contents.id,
      preloadPath,
      message: error?.message ?? String(error),
    });
  });
  contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logStartup("app:did-fail-load", {
      webContentsId: contents.id,
      errorCode,
      errorDescription,
      validatedURL,
      isMainFrame,
    });
  });
});
app.on("child-process-gone", (_event, details) => {
  logStartup("app:child-process-gone", details ?? {});
});
process.on("uncaughtExceptionMonitor", (error, origin) => {
  logStartup("process:uncaught-exception", {
    origin,
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
});
process.on("unhandledRejection", (reason) => {
  logStartup("process:unhandled-rejection", {
    message: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});
const earlyStartupWatchdog = setTimeout(() => {
  logStartup("bootstrap:10-second-check", {
    appReady: app.isReady(),
    windowCount: BrowserWindow.getAllWindows().length,
  });
}, 10_000);
earlyStartupWatchdog.unref?.();

async function initializeUserData() {
  await mkdir(userData, { recursive: true, mode: 0o700 });
  await chmod(userData, 0o700);
  startupLogReady = true;
  if (pendingStartupLogs.length) {
    const queued = pendingStartupLogs.splice(0).join("");
    await appendFile(startupLogPath, queued, { mode: 0o600 });
    await chmod(startupLogPath, 0o600);
  }
}

function publish() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("aia:state", structuredClone(currentState));
  }
}

function safeError(error) {
  if (error instanceof Error && error.name === "AbortError") return "Der lokale KI-Vorgang wurde abgebrochen.";
  if (error instanceof Error && error.message) return error.message;
  return "Der lokale KI-Vorgang konnte nicht abgeschlossen werden. Prüfe LM Studio und den lokalen Modellserver.";
}

function requireMacOS() {
  if (process.platform !== "darwin") {
    throw new Error("Dieser private Companion ist zunächst für macOS und Studio One mit VST3 vorgesehen.");
  }
}

function validateSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error("Nicht autorisierter UI-Aufruf.");
  }
  const expected = pathToFileURL(join(COMPANION_DIR, "renderer", "index.html")).href;
  if (event.senderFrame.url !== expected) throw new Error("Unbekannte Anwendungsoberfläche.");
}

async function readPreferences() {
  try {
    const value = JSON.parse(await readFile(preferencesPath, "utf8"));
    if (value && typeof value.selectedModel === "string") currentState.selectedModel = value.selectedModel;
    if (value && typeof value.localAIBaseUrl === "string") {
      currentState.localAI.baseUrl = normalizeLocalAIBaseUrl(value.localAIBaseUrl);
    }
  } catch {
    currentState.selectedModel = "";
    currentState.localAI.baseUrl = DEFAULT_BASE_URL;
  }
}

async function savePreferences() {
  const temp = preferencesPath + ".tmp";
  await writeFile(temp, JSON.stringify({
    version: 2,
    selectedModel: currentState.selectedModel,
    localAIBaseUrl: currentState.localAI.baseUrl,
  }, null, 2), { mode: 0o600 });
  await chmod(temp, 0o600);
  await rename(temp, preferencesPath);
}

async function refreshLocalAI({ baseUrl = currentState.localAI.baseUrl, strict = false } = {}) {
  const normalizedBaseUrl = normalizeLocalAIBaseUrl(baseUrl);
  currentState.localAI = {
    status: "checking",
    baseUrl: normalizedBaseUrl,
    message: "Prüfe den lokalen LM-Studio-Server …",
  };
  publish();
  try {
    const models = await listLocalModels(normalizedBaseUrl);
    currentState.models = models;
    currentState.localAI = {
      status: "connected",
      baseUrl: normalizedBaseUrl,
      message: models.length
        ? "LM Studio ist lokal erreichbar. " + models.length + " Modell(e) verfügbar."
        : "LM Studio ist erreichbar, aber es wurde kein geladenes Modell über die lokale API gemeldet.",
    };
    if (!models.some((model) => model.slug === currentState.selectedModel)) {
      currentState.selectedModel = models[0]?.slug ?? "";
    }
    await savePreferences();
    currentState.notice = "";
    publish();
    return structuredClone(currentState);
  } catch (error) {
    currentState.models = [];
    currentState.localAI = {
      status: "disconnected",
      baseUrl: normalizedBaseUrl,
      message: safeError(error),
    };
    currentState.notice = currentState.localAI.message;
    publish();
    if (strict) throw new Error(currentState.localAI.message);
    return structuredClone(currentState);
  }
}

async function checkPluginUpdates() {
  if (currentState.updates?.status === "checking") return structuredClone(currentState.updates);
  currentState.updates = { status: "checking" };
  publish();

  // Install the optional Logic Pro AUv2 seed independently from VST3 updates.
  // An AU installation failure must not block a working Studio One VST3 install.
  const audioUnit = await installBundledAudioUnitIfMissing({
    bundlePath: join(AUDIO_RESOURCES_DIR, AU_BUNDLE_NAME),
    appDataPath: userData,
  }).catch((error) => ({
    status: "error",
    message: error instanceof Error ? error.message : "AUv2-Installation fehlgeschlagen.",
  }));

  try {
    const vst3 = await checkAndInstallPluginUpdate({
      appDataPath: userData,
      bundlePath: join(AUDIO_RESOURCES_DIR, VST3_BUNDLE_NAME),
      arch: process.arch,
    });
    currentState.updates = {
      ...vst3,
      audioUnitStatus: audioUnit.status,
      audioUnitVersion: audioUnit.installedVersion ?? null,
      audioUnitInstalled: audioUnit.status === "installed_bundled",
      audioUnitUpdated: audioUnit.status === "updated_bundled",
      audioUnitMessage: audioUnit.message ?? null,
    };
    const installedMessages = [];
    if (vst3.status === "updated") {
      installedMessages.push("VST3 aktualisiert – Studio One neu starten.");
    } else if (vst3.bundledUpdated === true) {
      installedMessages.push("VST3 aus der Companion-App aktualisiert – Studio One neu starten.");
    } else if (vst3.bundledInstalled === true) {
      installedMessages.push("VST3 installiert – Studio One neu starten.");
    }
    if (audioUnit.status === "installed_bundled") {
      installedMessages.push("AUv2 installiert – Logic Pro neu starten.");
    } else if (audioUnit.status === "updated_bundled") {
      installedMessages.push("AUv2 aktualisiert – Logic Pro neu starten.");
    }
    if (installedMessages.length) currentState.notice = installedMessages.join(" ");
  } catch (error) {
    currentState.updates = {
      status: "error",
      message: error instanceof Error ? error.message : "Plugin-Update-Prüfung fehlgeschlagen.",
      audioUnitStatus: audioUnit.status,
      audioUnitVersion: audioUnit.installedVersion ?? null,
      audioUnitInstalled: audioUnit.status === "installed_bundled",
      audioUnitUpdated: audioUnit.status === "updated_bundled",
      audioUnitMessage: audioUnit.message ?? null,
      bundledUpdated: false,
    };
    if (audioUnit.status === "installed_bundled") {
      currentState.notice = "AUv2 installiert – Logic Pro neu starten.";
    }
  }
  publish();
  return structuredClone(currentState.updates);
}


function safeEqualHex(expected, supplied) {
  if (typeof expected !== "string" || typeof supplied !== "string" || !/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(supplied, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function writeSocketResponse(socket, id, result, error) {
  const payload = error
    ? { id, ok: false, error: { message: error } }
    : { id, ok: true, result };
  socket.end(JSON.stringify(payload) + "\n");
}

async function handleSocketRequest(request, token) {
  if (!request || typeof request !== "object" || Array.isArray(request)) throw new Error("Ungültige Anfrage.");
  if (!safeEqualHex(token, request.token)) throw new Error("Authentifizierung fehlgeschlagen.");
  if (typeof request.id !== "string" || !/^[A-Za-z0-9._:-]{1,100}$/.test(request.id)) throw new Error("Ungültige Anfrage-ID.");
  if (request.type === "status") {
    return {
      localAI: {
        status: currentState.localAI.status,
        baseUrl: currentState.localAI.baseUrl,
        selectedModel: currentState.selectedModel,
      },
      service: currentState.localService,
      reviewBusy: reviewBusy || pluginReviewStarting,
      lastReview: currentState.lastReview ? {
        status: currentState.lastReview.status,
        completion: currentState.lastReview.completion,
      } : null,
    };
  }
  if (request.type === "review") {
    if (!request.evidence_package || typeof request.evidence_package !== "object") throw new Error("DSP-Belegpaket fehlt.");
    return startPluginReview(request.evidence_package);
  }
  throw new Error("Nicht unterstützter lokaler Befehl.");
}

async function startLocalSocket() {
  const token = randomBytes(32).toString("hex");
  // Keep the AF_UNIX address short enough for macOS sockaddr_un.sun_path.
  socketDirectory = join("/tmp", "272mr-" + randomBytes(8).toString("hex"));
  await mkdir(socketDirectory, { mode: 0o700 });
  socketPath = join(socketDirectory, "bridge.sock");
  descriptorPath = join(userData, "bridge.json");
  socketServer = createServer((socket) => {
    socket.setTimeout(60_000);
    socket.once("timeout", () => socket.destroy());
    let buffer = Buffer.alloc(0);
    let handled = false;
    socket.on("data", async (chunk) => {
      if (handled) return;
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_SOCKET_REQUEST_BYTES) {
        handled = true;
        socket.destroy();
        return;
      }
      const newline = buffer.indexOf(10);
      if (newline < 0) return;
      handled = true;
      const line = buffer.subarray(0, newline);
      if (buffer.length !== newline + 1) {
        writeSocketResponse(socket, "invalid", null, "Es ist nur eine Anfrage pro Verbindung erlaubt.");
        return;
      }
      let request;
      try {
        request = JSON.parse(line.toString("utf8"));
        const result = await handleSocketRequest(request, token);
        writeSocketResponse(socket, request.id, result);
      } catch {
        writeSocketResponse(socket, request?.id ?? "invalid", null, "Lokale Anfrage abgelehnt oder fehlgeschlagen.");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((resolveListen, rejectListen) => {
    const onInitialError = (error) => {
      currentState.localService = { status: "error" };
      publish();
      rejectListen(error);
    };
    socketServer.once("error", onInitialError);
    socketServer.listen(socketPath, async () => {
      try {
        await chmod(socketPath, 0o600);
        const descriptor = { version: 1, socket_path: socketPath, token };
        await writeFile(descriptorPath, JSON.stringify(descriptor), { mode: 0o600 });
        await chmod(descriptorPath, 0o600);
        socketServer.removeListener("error", onInitialError);
        socketServer.on("error", () => {
          currentState.localService = { status: "error" };
          publish();
        });
        currentState.localService = { status: "ready", transport: "unix-domain-socket" };
        publish();
        resolveListen();
      } catch (error) {
        currentState.localService = { status: "error" };
        publish();
        socketServer.close();
        rejectListen(error);
      }
    });
  });
}

async function askModelForReview(request, signal) {
  if (currentState.localAI.status !== "connected") {
    throw new Error("LM Studio ist nicht verbunden. Starte den lokalen Server in LM Studio und prüfe die Adresse.");
  }
  if (!currentState.selectedModel || !currentState.models.some((model) => model.slug === currentState.selectedModel)) {
    throw new Error("Bitte lade zuerst ein Modell in LM Studio und wähle es in der Companion-App aus.");
  }
  const phase = request?.phase;
  const schemas = {
    specialist: "reviewer-result.schema.json",
    department_lead: "department-result.schema.json",
    chief: "chief-result.schema.json",
  };
  if (!schemas[phase] || !request.instructions || !request.role || !request.payload) {
    throw new Error("Ungültiger Review-Auftrag.");
  }
  const schemaText = await readFile(join(ROOT, "schemas", schemas[phase]), "utf8");
  const instructions = [
    request.instructions,
    "Return exactly one JSON object. No Markdown fences and no prose outside JSON.",
    "The following JSON Schema is mandatory. Do not add properties or omit required fields:",
    schemaText,
  ].join("\n\n");
  const input = JSON.stringify({ phase, role: request.role, payload: request.payload });
  return requestLocalChatCompletion({
    baseUrl: currentState.localAI.baseUrl,
    model: currentState.selectedModel,
    instructions,
    input,
    signal,
    maxTokens: phase === "specialist" ? 2048 : 4096,
  });
}

async function runReview(evidencePackage) {
  if (reviewBusy) throw new Error("Eine Analyse läuft bereits.");
  await refreshLocalAI({ strict: true });
  if (!currentState.selectedModel) {
    throw new Error("Bitte wähle zuerst ein geladenes lokales Modell aus.");
  }
  reviewBusy = true;
  currentState.reviewBusy = true;
  currentState.notice = "";
  publish();

  const reviewRuntimeName = process.platform === "win32" ? "aia_review_bridge.exe" : "aia_review_bridge";
  const reviewRuntime = app.isPackaged
    ? process.platform === "darwin"
      ? join(dirname(process.resourcesPath), "Frameworks", "aia_review_bridge", reviewRuntimeName)
      : join(process.resourcesPath, "review", "aia_review_bridge", reviewRuntimeName)
    : join(ROOT, "build", "companion-audio", "review", "aia_review_bridge", reviewRuntimeName);
  const bridgeScript = join(ROOT, "tools", "review_bridge.py");
  const reviewCommand = app.isPackaged ? reviewRuntime : (process.env.AIA_PYTHON || "python3");
  const reviewArguments = app.isPackaged ? [] : [bridgeScript];
  const child = spawn(reviewCommand, reviewArguments, {
    cwd: ROOT,
    env: {
      ...process.env,
      AIA_RESOURCE_ROOT: ROOT,
      PYTHONPATH: join(ROOT, "tools"),
      PYTHONUNBUFFERED: "1",
      PYTHONDONTWRITEBYTECODE: "1",
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  activeReview = child;
  const lineReader = createInterface({ input: child.stdout });
  const controller = new AbortController();
  let resolveResult;
  let rejectResult;
  let finished = false;
  const resultPromise = new Promise((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  async function answerProvider(message) {
    try {
      const result = await askModelForReview(message.request, controller.signal);
      child.stdin.write(JSON.stringify({ id: message.id, response: result }) + "\n");
    } catch {
      child.stdin.write(JSON.stringify({ id: message.id, error: "Modellaufruf nicht erfolgreich." }) + "\n");
    }
  }

  lineReader.on("line", (line) => {
    if (Buffer.byteLength(line, "utf8") > MAX_BRIDGE_LINE_BYTES) {
      controller.abort();
      rejectResult(new Error("Lokale Review-Antwort überschreitet das Größenlimit."));
      return;
    }
    let message;
    try { message = JSON.parse(line); } catch {
      controller.abort();
      rejectResult(new Error("Lokale Review-Brücke hat ungültige Daten geliefert."));
      return;
    }
    if (message.type === "provider_request" && typeof message.id === "string") {
      void answerProvider(message);
    } else if (message.type === "review_progress") {
      applyReviewProgress(message.progress);
    } else if (message.type === "review_complete") {
      finished = true;
      resolveResult(message.result);
    } else if (message.type === "review_error") {
      finished = true;
      rejectResult(new Error("Die Review-Brücke konnte die Analyse nicht abschließen."));
    }
  });
  child.once("error", () => {
    if (!finished) rejectResult(new Error(
      app.isPackaged
        ? "Die gebündelte 101-Rollen-Laufzeit konnte nicht gestartet werden."
        : "Python 3 konnte nicht gestartet werden. Installiere Python 3.11 oder neuer."
    ));
  });
  child.once("close", (code) => {
    if (!finished) rejectResult(new Error(code === 0 ? "Die Review-Brücke wurde vorzeitig beendet." : "Die Review-Brücke ist fehlgeschlagen."));
  });

  try {
    child.stdin.write(JSON.stringify({
      type: "start_review",
      evidence_package: evidencePackage,
      knowledge_db_path: knowledgePath,
      max_concurrency: 1,
    }) + "\n");
    const result = await resultPromise;
    return result;
  } finally {
    controller.abort();
    if (child.exitCode === null) child.kill();
    lineReader.close();
    activeReview = undefined;
    reviewBusy = false;
    currentState.reviewBusy = false;
    await refreshLocalAI().catch(() => {});
    publish();
  }
}


async function summarizeReviewResult(result) {
  const specialistReviews = Object.values(result.specialist_reviews ?? {});
  const findingCount = specialistReviews.reduce((sum, item) => sum + (item.result?.findings?.length ?? 0), 0);
  const teamManifest = JSON.parse(await readFile(join(ROOT, "config", "review-team.json"), "utf8"));
  const roleCatalog = new Map();
  roleCatalog.set(teamManifest.chief.role_id, {
    title: teamManifest.chief.title,
    roleType: teamManifest.chief.role_type,
    department: "Chief",
  });
  for (const department of teamManifest.departments) {
    roleCatalog.set(department.lead.role_id, {
      title: department.lead.title,
      roleType: department.lead.role_type,
      department: department.name,
    });
    for (const specialist of department.specialists) {
      roleCatalog.set(specialist.role_id, {
        title: specialist.title,
        roleType: specialist.role_type,
        department: department.name,
      });
    }
  }
  const reviewRoles = (result.role_states ?? []).map((roleState) => {
    const role = roleCatalog.get(roleState.role_id) ?? {};
    return {
      roleId: roleState.role_id,
      title: role.title ?? roleState.role_id,
      roleType: role.roleType ?? "unknown",
      department: role.department ?? "Nicht zugeordnet",
      status: roleState.status,
      phase: roleState.phase,
      missingInputs: roleState.missing_inputs ?? [],
      reason: roleState.reason ?? "",
    };
  });
  return {
    analysisId: result.analysis_id,
    status: result.status,
    totalReviewContexts: result.total_review_contexts,
    completion: result.completion,
    readiness: result.chief_result?.readiness ?? "insufficient_data",
    chiefSummary: result.chief_result?.summary ?? "Der Chief konnte wegen fehlender oder nicht verfügbarer Fachbereichsresultate keine abschließende Bewertung abgeben.",
    findingCount,
    reviewRoles,
    departments: Object.values(result.departments ?? {}).map((item) => ({
      roleId: item.role_id,
      executionStatus: item.execution_status,
      reviewStatus: item.result?.status ?? "not_returned",
    })),
    knowledgeRetrieval: {
      status: result.knowledge_retrieval?.status ?? "not_configured",
      publicResearch: {
        status: result.knowledge_retrieval?.public_research?.status ?? "not_available",
        generatedAtUtc: result.knowledge_retrieval?.public_research?.generated_at_utc ?? null,
        modelName: result.knowledge_retrieval?.public_research?.model_name ?? null,
        sourceCount: result.knowledge_retrieval?.public_research?.source_count ?? 0,
        approvedNoteCount: result.knowledge_retrieval?.public_research?.approved_note_count ?? 0,
      },
    },
  };
}

async function createPendingReviewSummary(evidencePackage) {
  const teamManifest = JSON.parse(await readFile(join(ROOT, "config", "review-team.json"), "utf8"));
  const roles = [];
  roles.push({
    roleId: teamManifest.chief.role_id,
    title: teamManifest.chief.title,
    roleType: teamManifest.chief.role_type,
    department: "Chief",
    status: "pending",
    phase: "chief",
  });
  for (const department of teamManifest.departments) {
    roles.push({
      roleId: department.lead.role_id,
      title: department.lead.title,
      roleType: department.lead.role_type,
      department: department.name,
      status: "pending",
      phase: "department_lead",
    });
    for (const specialist of department.specialists) {
      roles.push({
        roleId: specialist.role_id,
        title: specialist.title,
        roleType: specialist.role_type,
        department: department.name,
        status: "pending",
        phase: "specialist",
      });
    }
  }
  return {
    analysisId: evidencePackage.analysis_id,
    status: "running",
    totalReviewContexts: 101,
    completion: {
      completed: 0,
      insufficient_input: 0,
      failed: 0,
      timed_out: 0,
      skipped: 0,
      total: 101,
    },
    readiness: "insufficient_data",
    chiefSummary: "Die 101-Rollen-Prüfung läuft. Ergebnisse werden einzeln übernommen.",
    findingCount: 0,
    reviewRoles: roles,
    departments: [],
  };
}

function applyReviewProgress(progress) {
  if (!progress || typeof progress.role_id !== "string" ||
      !currentState.lastReview || !Array.isArray(currentState.lastReview.reviewRoles)) return;
  const role = currentState.lastReview.reviewRoles.find((item) => item.roleId === progress.role_id);
  if (!role) return;
  const allowedStatuses = new Set(["completed", "insufficient_input", "failed", "timed_out", "skipped"]);
  if (!allowedStatuses.has(progress.status)) return;
  role.status = progress.status;
  role.phase = typeof progress.phase === "string" ? progress.phase : role.phase;
  role.missingInputs = Array.isArray(progress.missing_inputs) ? progress.missing_inputs : [];
  role.reason = typeof progress.reason === "string" ? progress.reason : "";
  const counts = {
    completed: 0,
    insufficient_input: 0,
    failed: 0,
    timed_out: 0,
    skipped: 0,
    total: currentState.lastReview.totalReviewContexts ?? 101,
  };
  for (const item of currentState.lastReview.reviewRoles) {
    if (Object.hasOwn(counts, item.status)) counts[item.status] += 1;
  }
  currentState.lastReview.completion = counts;
  currentState.lastReview.status = "running";
  publish();
}

async function startPluginReview(evidencePackage) {
  if (pluginReviewStarting || reviewBusy || audioImportBusy || currentState.accountBusy) {
    throw new Error("Es läuft bereits ein Vorgang im Companion.");
  }
  const liveCapture = summarizePluginCapture(evidencePackage);
  // Waveform min/max is a local display aid, not model-review evidence.
  const reviewEvidencePackage = { ...evidencePackage };
  delete reviewEvidencePackage.waveform_envelope;
  pluginReviewStarting = true;
  currentState.reviewBusy = true;
  currentState.livePluginCapture = liveCapture;
  currentState.importedAudio = null;
  lastAudioReport = undefined;
  currentState.notice = "VST3 hat eine 101-Rollen-Review angefordert.";
  try {
    currentState.lastReview = await createPendingReviewSummary(reviewEvidencePackage);
  } catch (error) {
    pluginReviewStarting = false;
    currentState.reviewBusy = false;
    throw error;
  }
  publish();
  void runReview(reviewEvidencePackage)
    .then(async (result) => {
      currentState.lastReview = await summarizeReviewResult(result);
      currentState.notice = result.status === "completed"
        ? "Die 101-Rollen-Review wurde vollständig abgeschlossen."
        : "Die Review ist unvollständig. Fehlende Eingaben und offene Rollen sind im Review-Team sichtbar.";
    })
    .catch((error) => {
      currentState.notice = safeError(error);
      const previousRoles = currentState.lastReview?.reviewRoles ?? [];
      currentState.lastReview = {
        ...(currentState.lastReview ?? {}),
        status: "unavailable",
        totalReviewContexts: 101,
        completion: {
          completed: previousRoles.filter((role) => role.status === "completed").length,
          insufficient_input: previousRoles.filter((role) => role.status === "insufficient_input").length,
          failed: previousRoles.filter((role) => role.status === "failed").length,
          timed_out: previousRoles.filter((role) => role.status === "timed_out").length,
          skipped: previousRoles.filter((role) => role.status === "skipped" || role.status === "pending").length,
          total: 101,
        },
        reviewRoles: previousRoles.map((role) => role.status === "pending"
          ? { ...role, status: "skipped", reason: "Die Review wurde vor Ausführung dieser Rolle abgebrochen." }
          : role),
        readiness: "insufficient_data",
        chiefSummary: "Die Review konnte nicht vollständig ausgeführt werden. Offene Rollen wurden als übersprungen markiert.",
        departments: currentState.lastReview?.departments ?? [],
      };
    })
    .finally(() => {
      pluginReviewStarting = false;
      currentState.reviewBusy = false;
      publish();
    });
  return {
    accepted: true,
    analysis_id: evidencePackage.analysis_id,
    total_review_contexts: 101,
  };
}

function validateAudioReport(report) {
  if (!report || typeof report !== "object" || Array.isArray(report) ||
      report.schema_version !== "1.0" || report.status !== "ok" ||
      report.analysis_type !== "sample_peak_rms") throw new Error("Unbekanntes Audio-Report-Format.");
  const source = report.source;
  if (!source || typeof source.file_name !== "string" ||
      !["pcm_integer", "ieee_float"].includes(source.encoding) ||
      !Number.isSafeInteger(source.sample_rate_hz) || source.sample_rate_hz < 1 ||
      !Number.isSafeInteger(source.channel_count) || source.channel_count < 1 || source.channel_count > 8 ||
      !Number.isSafeInteger(source.frame_count) || source.frame_count < 1 ||
      !Number.isFinite(source.duration_seconds) || source.duration_seconds <= 0 ||
      !Number.isSafeInteger(source.bits_per_sample)) throw new Error("Ungültige Audio-Metadaten.");
  validateWavMetadata(source);
  if (!Array.isArray(report.channels) || report.channels.length !== source.channel_count ||
      !Array.isArray(report.limitations) || !report.limitations.every((item) => typeof item === "string")) {
    throw new Error("Kanal-Messwerte fehlen.");
  }
  for (let index = 0; index < report.channels.length; index += 1) {
    const channel = report.channels[index];
    if (!channel || channel.channel !== index + 1 || channel.sample_count !== source.frame_count ||
        !Number.isSafeInteger(channel.finite_sample_count) || !Number.isSafeInteger(channel.non_finite_sample_count) ||
        channel.finite_sample_count < 0 || channel.non_finite_sample_count < 0 ||
        channel.finite_sample_count + channel.non_finite_sample_count !== channel.sample_count ||
        typeof channel.contains_non_finite_samples !== "boolean" ||
        !Number.isFinite(channel.sample_peak_linear) || channel.sample_peak_linear < 0 ||
        !Number.isFinite(channel.sample_peak_dbfs) || !Number.isFinite(channel.rms_linear) ||
        channel.rms_linear < 0 || !Number.isFinite(channel.rms_dbfs)) {
      throw new Error("Ein Kanal enthält ungültige Messwerte.");
    }
  }

  if (report.loudness !== undefined) validateLoudnessResult(report.loudness, source);

  if (report.waveform !== undefined) {
    const waveform = report.waveform;
    if (!waveform || typeof waveform !== "object" || Array.isArray(waveform) ||
        waveform.method !== "min_max_envelope" ||
        waveform.source !== "full_file" ||
        waveform.continuous_time !== true ||
        !Number.isSafeInteger(waveform.points_per_channel) ||
        waveform.points_per_channel < 1 || waveform.points_per_channel > 512 ||
        !Array.isArray(waveform.channels) ||
        waveform.channels.length !== source.channel_count) {
      throw new Error("Ungültige WAV-Waveform-Metadaten.");
    }
    for (let index = 0; index < waveform.channels.length; index += 1) {
      const channel = waveform.channels[index];
      if (!channel || channel.channel !== index + 1 ||
          !Array.isArray(channel.points) ||
          channel.points.length !== waveform.points_per_channel) {
        throw new Error("Ungültige WAV-Waveform-Kanalzuordnung.");
      }
      for (const point of channel.points) {
        if (!point || typeof point !== "object" || Array.isArray(point) ||
            typeof point.valid !== "boolean" ||
            (point.valid &&
              (!Number.isFinite(point.min) || !Number.isFinite(point.max) || point.min > point.max)) ||
            (!point.valid && (point.min !== null || point.max !== null))) {
          throw new Error("Ungültiger WAV-Waveform-Punkt.");
        }
      }
    }
  }

  if (source.channel_count === 2) {
    const stereo = report.stereo_metrics;
    if (!stereo ||
        !Number.isSafeInteger(stereo.finite_pair_count) ||
        !Number.isSafeInteger(stereo.non_finite_pair_count) ||
        stereo.finite_pair_count < 0 || stereo.non_finite_pair_count < 0 ||
        stereo.finite_pair_count + stereo.non_finite_pair_count !== source.frame_count ||
        !["left_rms_dbfs", "right_rms_dbfs", "mid_rms_dbfs", "side_rms_dbfs",
          "side_to_mid_db", "correlation"].every((key) => Number.isFinite(stereo[key])) ||
        typeof stereo.side_to_mid_valid !== "boolean" ||
        typeof stereo.correlation_valid !== "boolean" ||
        (stereo.correlation_valid &&
          (stereo.finite_pair_count < 2 || stereo.correlation < -1 || stereo.correlation > 1)) ||
        (stereo.side_to_mid_valid && stereo.finite_pair_count < 2)) {
      throw new Error("Ungültige Stereo-Messwerte.");
    }
  } else if (report.stereo_metrics !== null) {
    throw new Error("Unerwartete Stereo-Messwerte für Mono- oder Mehrkanal-Audio.");
  }

  if (report.spectrum !== undefined) {
    const spectrum = report.spectrum;
    if (!spectrum || typeof spectrum !== "object" || Array.isArray(spectrum) ||
        !["available", "unavailable"].includes(spectrum.status) ||
        spectrum.method !== "third_octave_mean_power" ||
        !Number.isSafeInteger(spectrum.frame_size) || spectrum.frame_size < 0 ||
        !Number.isSafeInteger(spectrum.windows_analyzed_per_channel) ||
        spectrum.windows_analyzed_per_channel < 0 || spectrum.windows_analyzed_per_channel > 8 ||
        spectrum.channel_aggregation !== "mean_power_across_channels" ||
        typeof spectrum.contains_non_finite_samples !== "boolean" ||
        !(spectrum.error === null || (typeof spectrum.error === "string" && spectrum.error.length <= 80)) ||
        !Array.isArray(spectrum.bands) || spectrum.bands.length > 30) {
      throw new Error("Ungültige Spektral-Metadaten.");
    }
    const seenCenters = new Set();
    let validBandCount = 0;
    for (const band of spectrum.bands) {
      if (!band || typeof band !== "object" || Array.isArray(band) ||
          !Number.isFinite(band.center_hz) || band.center_hz <= 0 ||
          !Number.isFinite(band.low_hz) || band.low_hz < 0 ||
          !Number.isFinite(band.high_hz) || band.high_hz <= band.low_hz ||
          band.center_hz < band.low_hz || band.center_hz > band.high_hz ||
          seenCenters.has(band.center_hz) ||
          typeof band.valid !== "boolean" ||
          !Number.isSafeInteger(band.valid_channel_count) || band.valid_channel_count < 0 ||
          band.valid_channel_count > source.channel_count ||
          !Number.isSafeInteger(band.valid_window_count) || band.valid_window_count < 0 ||
          band.valid_window_count > source.channel_count * spectrum.windows_analyzed_per_channel ||
          !Number.isSafeInteger(band.invalid_window_count) || band.invalid_window_count < 0 ||
          band.invalid_window_count > source.channel_count * spectrum.windows_analyzed_per_channel) {
        throw new Error("Ungültiges Frequenzband im Spektrum.");
      }
      seenCenters.add(band.center_hz);
      if (band.valid) {
        if (!Number.isFinite(band.rms_linear) || band.rms_linear < 0 ||
            !Number.isFinite(band.rms_dbfs) || band.reason !== null ||
            band.valid_channel_count < 1 || band.valid_window_count < 1) {
          throw new Error("Ein gültiges Spektralband enthält keine gültige Messung.");
        }
        validBandCount += 1;
      } else if (band.rms_linear !== null || band.rms_dbfs !== null ||
                 typeof band.reason !== "string" || band.reason.length > 80) {
        throw new Error("Ein ungültiges Spektralband darf keinen Messwert enthalten.");
      }
    }
    if ((spectrum.status === "available") !== (validBandCount > 0) ||
        (spectrum.status === "unavailable" && spectrum.error === null && spectrum.bands.length === 0 &&
          spectrum.frame_size !== 0)) {
      throw new Error("Spektralstatus stimmt nicht mit den Bandmessungen überein.");
    }
  }

  return report;
}

function analyzeWavLocally(filePath) {
  const analyzerPath = join(AUDIO_RESOURCES_DIR, "aia_audio_analyze");
  return new Promise((resolveResult, rejectResult) => {
    let settled = false;
    let stdoutBytes = 0;
    const stdoutChunks = [];
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) rejectResult(error);
      else resolveResult(value);
    };
    let child;
    try {
      child = spawn(analyzerPath, [filePath], { cwd: ROOT, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      finish(new Error("Der lokale Audio-Analyzer konnte nicht gestartet werden."));
      return;
    }
    child.stdout.on("data", (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > 2 * 1024 * 1024) {
        child.kill();
        finish(new Error("Der Audio-Report überschreitet das Größenlimit."));
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.once("error", (error) => {
      finish(error?.code === "ENOENT"
        ? new Error("Audio-Analyzer fehlt. Bitte zuerst „npm run build:audio“ im Companion-Ordner ausführen.")
        : new Error("Der lokale Audio-Analyzer konnte nicht gestartet werden."));
    });
    child.once("close", (code) => {
      if (settled) return;
      if (code !== 0) {
        finish(new Error("WAV-Analyse fehlgeschlagen. Prüfe Dateiformat und Importlimits."));
        return;
      }
      try {
        finish(null, validateAudioReport(JSON.parse(Buffer.concat(stdoutChunks).toString("utf8"))));
      } catch (error) {
        finish(error instanceof SyntaxError
          ? new Error("Der Audio-Analyzer lieferte keinen gültigen JSON-Report.")
          : error);
      }
    });
    timer = setTimeout(() => {
      child.kill();
      finish(new Error("Die lokale WAV-Analyse überschritt das Zeitlimit von 60 Sekunden."));
    }, 60_000);
  });
}

function installIpc() {
  const handle = (name, action) => {
    ipcMain.handle("aia:" + name, (event, ...args) => {
      validateSender(event);
      return action(...args);
    });
  };
  handle("get-state", () => structuredClone(currentState));
  handle("check-plugin-updates", () => checkPluginUpdates());
  handle("import-audio", async () => {
    if (currentState.accountBusy || reviewBusy || audioImportBusy) {
      throw new Error("Bitte warte, bis der laufende Vorgang abgeschlossen ist.");
    }
    audioImportBusy = true;
    try {
      const selection = await dialog.showOpenDialog(mainWindow, {
        title: "WAV-Datei für lokale Analyse auswählen",
        properties: ["openFile"],
        filters: [{ name: "WAV-Audiodateien", extensions: ["wav", "wave"] }],
      });
      if (selection.canceled || selection.filePaths.length !== 1) return { cancelled: true };
      const selectedPath = selection.filePaths[0];
      if (!/\.(?:wav|wave)$/i.test(selectedPath)) throw new Error("Bitte wähle eine WAV-Datei aus.");
      const report = await analyzeWavLocally(selectedPath);
      lastAudioReport = report;
      currentState.importedAudio = {
        fileName: report.source.file_name,
        sampleRateHz: report.source.sample_rate_hz,
        channelCount: report.source.channel_count,
        durationSeconds: report.source.duration_seconds,
      };
      currentState.livePluginCapture = null;
      currentState.lastReview = null;
      publish();
      return report;
    } finally {
      audioImportBusy = false;
    }
  });
  handle("run-review", async (role) => {
    if (!lastAudioReport || !currentState.importedAudio) {
      throw new Error("Bitte zuerst eine WAV-Datei lokal analysieren.");
    }
    if (currentState.accountBusy || audioImportBusy || pluginReviewStarting) {
      throw new Error("Bitte warte, bis der laufende Vorgang abgeschlossen ist.");
    }
    const evidencePackage = buildEvidencePackage(lastAudioReport, role);
    const result = await runReview(evidencePackage);
    const summary = await summarizeReviewResult(result);
    currentState.lastReview = summary;
    publish();
    return summary;
  });
  handle("refresh-local-ai", async (baseUrl) => {
    return refreshLocalAI({ baseUrl: baseUrl ?? currentState.localAI.baseUrl, strict: true });
  });
  handle("select-model", async (slug) => {
    if (typeof slug !== "string" || !currentState.models.some((model) => model.slug === slug)) {
      throw new Error("Bitte wähle ein Modell aus der aktuellen LM-Studio-Modellliste.");
    }
    currentState.selectedModel = slug;
    await savePreferences();
    publish();
    return slug;
  });
}

async function createWindow() {
  const preloadPath = join(COMPANION_DIR, "preload.cjs");
  const htmlPath = join(COMPANION_DIR, "renderer", "index.html");
  logStartup("window:create", { preloadPath, htmlPath });

  logStartup("window:constructor-start");
  mainWindow = new BrowserWindow({
    width: 760,
    height: 680,
    minWidth: 620,
    minHeight: 560,
    title: APP_NAME,
    show: true,
    backgroundColor: "#050507",
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });
  logStartup("window:constructor-complete", {
    windowId: mainWindow.id,
    webContentsId: mainWindow.webContents.id,
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logStartup("window:load-failed", { errorCode, errorDescription, validatedURL, isMainFrame });
  });
  mainWindow.webContents.on("preload-error", (_event, path, error) => {
    logStartup("window:preload-failed", { path, message: error?.message ?? String(error) });
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logStartup("window:renderer-gone", details ?? {});
  });
  mainWindow.webContents.on("did-finish-load", () => logStartup("window:did-finish-load"));
  mainWindow.on("unresponsive", () => logStartup("window:unresponsive"));
  mainWindow.on("responsive", () => logStartup("window:responsive"));
  mainWindow.once("ready-to-show", () => {
    logStartup("window:ready-to-show");
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  });
  mainWindow.on("closed", () => {
    logStartup("window:closed");
    mainWindow = undefined;
  });

  // Show the native window synchronously. Renderer loading must never gate
  // window visibility or background service initialization.
  mainWindow.show();
  logStartup("window:shown");

  logStartup("window:load-start", { htmlPath });
  void mainWindow.loadFile(htmlPath)
    .then(() => logStartup("window:load-complete"))
    .catch((error) => {
      logStartup("window:load-rejected", {
        message: error instanceof Error ? error.message : String(error),
      });
    });
}

async function cleanup() {
  if (quitting) return;
  quitting = true;
  activeReview?.kill();
  if (socketServer) socketServer.close();
  if (socketPath) await unlink(socketPath).catch(() => {});
  if (descriptorPath) await unlink(descriptorPath).catch(() => {});
  if (socketDirectory) await rmdir(socketDirectory).catch(() => {});
}

app.on("before-quit", () => { void cleanup(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow().catch((error) => logStartup("window:recreate-failed", { message: error instanceof Error ? error.message : String(error) })); });

logStartup("app:waiting-for-ready", { appReady: app.isReady() });
const appReadyPromise = app.whenReady();
void appReadyPromise.then(
  async () => {
    logStartup("app:when-ready-resolved");
    logStartup("app:ready-handler-entered", { windowCount: BrowserWindow.getAllWindows().length });
    logStartup("app:ready-boundary-entered", { windowCount: BrowserWindow.getAllWindows().length });
    requireMacOS();
    logStartup("app:ready", {
      platform: process.platform,
      architecture: process.arch,
      electron: process.versions.electron,
      packaged: app.isPackaged,
    });

    // Register the UI bridge and create/show the native window before filesystem
    // setup, preferences reads, local AI checks, sockets, or plugin updates.
    logStartup("app:install-ipc-start");
    installIpc();
    logStartup("app:install-ipc-complete");
    try {
      await createWindow();
    } catch (error) {
      logStartup("window:create-failed", {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }

    // All non-visual initialization is deferred until after the window is visible.
    void (async () => {
      try {
        await initializeUserData();
        await readPreferences();
        publish();
      } catch (error) {
        currentState.notice = "Der lokale Benutzerbereich konnte nicht eingerichtet werden.";
        logStartup("user-data:init-failed", { message: error instanceof Error ? error.message : String(error) });
        publish();
        return;
      }

      void refreshLocalAI().catch((error) => {
        currentState.notice = safeError(error);
        logStartup("local-ai:init-failed", { message: safeError(error) });
        publish();
      });
      void startLocalSocket().catch((error) => {
        currentState.localService = { status: "error" };
        currentState.notice = "Der lokale Plugin-Dienst konnte nicht gestartet werden.";
        logStartup("local-socket:init-failed", { message: error instanceof Error ? error.message : String(error) });
        publish();
      });

      // Check GitHub releases at startup and every six hours. On macOS, closing the
      // window does not quit the companion, so it can finish checks while Studio One runs.
      void checkPluginUpdates().catch((error) => {
        logStartup("plugin-update:init-failed", { message: error instanceof Error ? error.message : String(error) });
      });
      const pluginUpdateTimer = setInterval(() => {
        void checkPluginUpdates().catch((error) => logStartup("plugin-update:timer-failed", {
          message: error instanceof Error ? error.message : String(error),
        }));
      }, 6 * 60 * 60 * 1000);
      pluginUpdateTimer.unref?.();
    })();
  },
  (error) => logStartup("app:when-ready-rejected", {
    message: error instanceof Error ? error.message : String(error),
  }),
).catch((error) => {
  logStartup("app:ready-handler-failed", {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
});

