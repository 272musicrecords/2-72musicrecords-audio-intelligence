import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from "electron";
import { createChatGPT, CHATGPT_USAGE_URL } from "@siwc/local";
import { checkAndInstallPluginUpdate } from "./updater.mjs";
import { buildEvidencePackage } from "./evidence-package.mjs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { chmod, mkdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP_NAME = "272MusicRecords Audio Intelligence";
const APP_ID = "272musicrecords-audio-intelligence";
const APP_ENTRY_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = app.isPackaged ? process.resourcesPath : resolve(APP_ENTRY_DIR, "..");
const COMPANION_DIR = app.isPackaged ? APP_ENTRY_DIR : join(ROOT, "companion");
const AUDIO_RESOURCES_DIR = app.isPackaged ? join(process.resourcesPath, "audio") : join(ROOT, "build", "companion-audio");
const VST3_BUNDLE_NAME = "272MusicRecordsAudioIntelligence.vst3";
const MAX_SOCKET_REQUEST_BYTES = 6 * 1024 * 1024;
const MAX_BRIDGE_LINE_BYTES = 8 * 1024 * 1024;

app.setName(APP_NAME);
app.setPath("userData", join(app.getPath("appData"), APP_NAME));
app.setAppUserModelId("com.272musicrecords.audiointelligence");

let mainWindow;
let chatgpt;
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
  session: { status: "disconnected", sharing: false },
  profiles: [],
  models: [],
  selectedModel: "",
  accountBusy: false,
  reviewBusy: false,
  localService: { status: "starting" },
  notice: "",
  updates: { status: "not_checked" },
  importedAudio: null,
  lastReview: null,
};

const userData = app.getPath("userData");
const knowledgePath = join(userData, "knowledge.db");
const preferencesPath = join(userData, "preferences.json");

function publish() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("aia:state", structuredClone(currentState));
  }
}

function safeError(error) {
  if (error && typeof error.toJSON === "function") {
    const safe = error.toJSON();
    return typeof safe.message === "string" ? safe.message : "Die ChatGPT-Verbindung ist fehlgeschlagen.";
  }
  if (error instanceof Error && error.name === "AbortError") return "Der Vorgang wurde abgebrochen.";
  return "Der Vorgang konnte nicht abgeschlossen werden. Bitte prüfe Verbindung und Berechtigungen.";
}

function createCredentialEncryption() {
  return {
    id: "electron-safe-storage-v1",
    isAvailable() {
      return app.isReady() && safeStorage.isEncryptionAvailable();
    },
    encrypt(plaintext) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("macOS safe storage unavailable");
      return safeStorage.encryptString(plaintext);
    },
    decrypt(ciphertext) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("macOS safe storage unavailable");
      return safeStorage.decryptString(Buffer.from(ciphertext));
    },
  };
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
  } catch {
    currentState.selectedModel = "";
  }
}

async function savePreferences() {
  const temp = preferencesPath + ".tmp";
  await writeFile(temp, JSON.stringify({ version: 1, selectedModel: currentState.selectedModel }, null, 2), { mode: 0o600 });
  await chmod(temp, 0o600);
  await rename(temp, preferencesPath);
}

async function refreshModels() {
  currentState.models = [];
  if (currentState.session.status !== "connected" || !currentState.session.sharing) return;
  const models = await chatgpt.listModels();
  currentState.models = models.map((model) => ({ slug: model.slug, displayName: model.displayName }));
  if (!currentState.models.some((model) => model.slug === currentState.selectedModel)) {
    currentState.selectedModel = currentState.models[0]?.slug ?? "";
    await savePreferences();
  }
}

async function checkPluginUpdates() {
  if (currentState.updates?.status === "checking") return structuredClone(currentState.updates);
  currentState.updates = { status: "checking" };
  publish();
  try {
    currentState.updates = await checkAndInstallPluginUpdate({
      appDataPath: userData,
      bundlePath: join(AUDIO_RESOURCES_DIR, VST3_BUNDLE_NAME),
      arch: process.arch,
    });
    if (currentState.updates.status === "updated") {
      currentState.notice = "Plugin-Version " + currentState.updates.installedVersion +
        " wurde installiert. Studio One neu starten, damit die geladene VST3 die neue Version verwendet.";
    }
  } catch (error) {
    currentState.updates = {
      status: "error",
      message: error instanceof Error ? error.message : "Plugin-Update-Prüfung fehlgeschlagen.",
    };
  }
  publish();
  return structuredClone(currentState.updates);
}

async function refreshConnectionState() {
  currentState.session = await chatgpt.getSession();
  currentState.profiles = await chatgpt.listProfiles().catch(() => []);
  await refreshModels().catch((error) => { currentState.notice = safeError(error); });
  publish();
  return structuredClone(currentState);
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
      session: {
        status: currentState.session.status,
        sharing: currentState.session.sharing,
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
  if (!currentState.session.sharing || currentState.session.status !== "connected") {
    throw new Error("ChatGPT-Plan-Nutzung ist nicht freigegeben. Es gibt keinen API-Abrechnungs-Fallback.");
  }
  if (!currentState.selectedModel || !currentState.models.some((model) => model.slug === currentState.selectedModel)) {
    throw new Error("Es ist kein für dieses Konto freigegebenes Modell ausgewählt.");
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
  const input = JSON.stringify({
    phase,
    role: request.role,
    payload: request.payload,
  });
  const result = await chatgpt.streamResponse({
    model: currentState.selectedModel,
    instructions,
    input,
    signal,
  });
  let parsed;
  try {
    parsed = JSON.parse(result.text);
  } catch {
    throw new Error("Die KI-Antwort war kein gültiges JSON und wurde verworfen.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Die KI-Antwort war kein JSON-Objekt und wurde verworfen.");
  }
  return parsed;
}

async function runReview(evidencePackage) {
  if (reviewBusy) throw new Error("Eine Analyse läuft bereits.");
  const session = await chatgpt.getSession();
  currentState.session = session;
  if (session.status !== "connected" || !session.sharing) {
    publish();
    throw new Error("Bitte melde dich mit ChatGPT an und erteile ausdrücklich die Berechtigung zur Plan-Nutzung.");
  }
  await refreshModels();
  if (!currentState.selectedModel) throw new Error("Für dein Konto ist derzeit kein Modell verfügbar.");
  reviewBusy = true;
  currentState.reviewBusy = true;
  currentState.notice = "";
  publish();

  const reviewRuntimeName = process.platform === "win32" ? "aia_review_bridge.exe" : "aia_review_bridge";
  const reviewRuntime = app.isPackaged
    ? join(process.resourcesPath, "review", "aia_review_bridge", reviewRuntimeName)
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
      max_concurrency: 3,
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
    await refreshConnectionState().catch(() => {});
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
  pluginReviewStarting = true;
  currentState.reviewBusy = true;
  currentState.notice = "VST3 hat eine 101-Rollen-Review angefordert.";
  try {
    currentState.lastReview = await createPendingReviewSummary(evidencePackage);
  } catch (error) {
    pluginReviewStarting = false;
    currentState.reviewBusy = false;
    throw error;
  }
  publish();
  void runReview(evidencePackage)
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
  const performSignIn = async (reconsent) => {
    if (currentState.accountBusy || reviewBusy || pluginReviewStarting) throw new Error("Bitte zuerst den laufenden Vorgang beenden.");
    currentState.accountBusy = true;
    publish();
    try {
      await chatgpt.signIn(reconsent ? { reconsent: true } : {});
      await refreshConnectionState();
      if (currentState.session.sharing) currentState.notice = "ChatGPT-Plan-Nutzung ist freigegeben. Die Verfügbarkeit bleibt von deinen OpenAI-Kontingenten abhängig.";
      else currentState.notice = reconsent
        ? "Die Plan-Nutzung wurde von OpenAI für dieses Konto nicht freigegeben. Es erfolgt keine API-Abrechnung."
        : "Anmeldung erfolgt. Die Nutzung des ChatGPT-Plans ist eine separate Berechtigung.";
      return structuredClone(currentState);
    } catch (error) {
      currentState.notice = safeError(error);
      throw new Error(currentState.notice);
    } finally {
      currentState.accountBusy = false;
      publish();
    }
  };
  handle("sign-in", () => performSignIn(false));
  handle("enable-plan-usage", () => performSignIn(true));
  handle("disconnect", async () => {
    if (currentState.accountBusy || reviewBusy || pluginReviewStarting) throw new Error("Bitte zuerst den laufenden Vorgang beenden.");
    currentState.accountBusy = true;
    publish();
    try {
      await chatgpt.disconnect();
      currentState.notice = "Lokale ChatGPT-Verbindung getrennt.";
      await refreshConnectionState();
    } finally {
      currentState.accountBusy = false;
      publish();
    }
    return structuredClone(currentState);
  });
  handle("refresh-models", async () => {
    await refreshModels();
    publish();
    return structuredClone(currentState);
  });
  handle("select-model", async (slug) => {
    if (typeof slug !== "string" || !currentState.models.some((model) => model.slug === slug)) {
      throw new Error("Bitte wähle ein Modell aus der aktuellen Kontoliste.");
    }
    currentState.selectedModel = slug;
    await savePreferences();
    publish();
    return slug;
  });
  handle("open-usage", async () => {
    await shell.openExternal(CHATGPT_USAGE_URL);
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 760,
    height: 680,
    minWidth: 620,
    minHeight: 560,
    title: APP_NAME,
    show: false,
    backgroundColor: "#050507",
    webPreferences: {
      preload: join(COMPANION_DIR, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.on("closed", () => { mainWindow = undefined; });
  await mainWindow.loadFile(join(COMPANION_DIR, "renderer", "index.html"));
  mainWindow.show();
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
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });

await app.whenReady();
requireMacOS();
await mkdir(userData, { recursive: true, mode: 0o700 });
await chmod(userData, 0o700);
chatgpt = createChatGPT({
  appName: APP_NAME,
  appId: APP_ID,
  redirectPort: 0,
  sendHostId: true,
  storageDir: join(userData, "chatgpt-auth"),
  credentialEncryption: createCredentialEncryption(),
  openBrowser: async (url) => {
    const target = new URL(url);
    if (target.origin !== "https://auth.openai.com") throw new Error("Unerwartetes Anmeldeziel.");
    await shell.openExternal(target.href);
  },
});
chatgpt.subscribe((session) => {
  currentState.session = session;
  publish();
});
await readPreferences();
await refreshConnectionState().catch((error) => { currentState.notice = safeError(error); });
await startLocalSocket();
installIpc();
await createWindow();

// Check GitHub releases at startup and every six hours. On macOS, closing the
// window does not quit the companion, so it can finish checks while Studio One runs.
void checkPluginUpdates();
const pluginUpdateTimer = setInterval(() => { void checkPluginUpdates(); }, 6 * 60 * 60 * 1000);
pluginUpdateTimer.unref?.();

