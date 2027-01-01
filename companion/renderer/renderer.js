const byId = (id) => document.getElementById(id);
const signIn = byId("sign-in");
const disconnect = byId("disconnect");
const enablePlan = byId("enable-plan");
const refreshModels = byId("refresh-models");
const modelSelect = byId("model");
const pageTitle = byId("page-title");
const analyzerModes = byId("analyzer-modes");
const importWavButton = byId("import-wav");
const audioRoleSelect = byId("audio-role");
const runReviewButton = byId("run-review");
const checkUpdatesButton = byId("check-updates");
let state = null;

const viewTitles = {
  analyzer: "Analyzer",
  projects: "Projekte",
  findings: "Findings",
  "review-team": "Review-Team",
  reports: "Berichte",
  settings: "Einstellungen",
};

function setPill(node, label, status) {
  node.textContent = label;
  node.className = "pill " + status;
}

function setLight(node, tone) {
  node.classList.remove("is-good", "is-warning", "is-error", "is-muted");
  node.classList.add(tone);
}

function activateView(name) {
  if (!Object.hasOwn(viewTitles, name)) return;
  document.querySelectorAll("[data-view-target]").forEach((item) => {
    const current = item.dataset.viewTarget === name;
    if (item.classList.contains("nav-item")) {
      item.classList.toggle("is-current", current);
      if (current) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
  });
  document.querySelectorAll(".page-view").forEach((view) => {
    view.hidden = view.id !== name + "-view";
  });
  pageTitle.textContent = viewTitles[name];
  pageTitle.hidden = name === "analyzer";
  analyzerModes.hidden = name !== "analyzer";
  document.body.dataset.activeView = name;
}

document.querySelectorAll("[data-view-target]").forEach((item) => {
  item.addEventListener("click", () => activateView(item.dataset.viewTarget));
});


function renderAudioReport(report) {
  const source = report.source;
  const duration = source.duration_seconds < 60
    ? source.duration_seconds.toFixed(2) + " s"
    : Math.floor(source.duration_seconds / 60) + " min " + Math.round(source.duration_seconds % 60) + " s";
  const encoding = source.encoding === "ieee_float" ? "Float" : "PCM";
  byId("audio-source-name").textContent = source.file_name;
  byId("audio-source-details").textContent =
    encoding + " " + source.bits_per_sample + "-Bit · " +
    source.sample_rate_hz.toLocaleString("de-DE") + " Hz · " +
    source.channel_count + " Kanal/Kanäle · " + duration + " · lokal gemessen";
  byId("audio-import-status").textContent = report.channels.some((channel) => channel.non_finite_sample_count > 0)
    ? "Messung · Samples prüfen"
    : "Analyse abgeschlossen";
  byId("peak-status").textContent = "Sample Peak / RMS";
  byId("peak-footnote").textContent =
    "Sample Peak und ungewichteter RMS · " + source.frame_count.toLocaleString("de-DE") +
    " Samples je Kanal · kein True-Peak- oder LUFS-Ergebnis";
  byId("meter-channel-label").textContent = "Messwerte je Kanal rechts";
  byId("sample-peak-summary").textContent = "Je Kanal oben";
  byId("rms-summary").textContent = "Je Kanal oben";

  const list = byId("peak-readouts");
  list.replaceChildren();
  for (const channel of report.channels) {
    const card = document.createElement("div");
    card.className = "channel-readout";
    const title = document.createElement("strong");
    title.className = "channel-readout-title";
    title.textContent = "KANAL " + channel.channel;
    card.append(title);

    for (const [label, value] of [
      ["Peak", channel.sample_peak_dbfs],
      ["RMS", channel.rms_dbfs],
    ]) {
      const row = document.createElement("div");
      row.className = "channel-metric";
      const name = document.createElement("span");
      name.textContent = label;
      const reading = document.createElement("strong");
      reading.textContent = value.toFixed(2) + " dBFS";
      row.append(name, reading);
      card.append(row);
    }
    if (channel.non_finite_sample_count > 0) {
      const warning = document.createElement("small");
      warning.className = "channel-readout-note";
      warning.textContent = channel.non_finite_sample_count.toLocaleString("de-DE") +
        " nicht-endliche Samples ausgeschlossen";
      card.append(warning);
    }
    list.append(card);
  }

  const stereo = report.stereo_metrics;
  const phaseStatus = byId("phase-status");
  if (stereo === null) {
    phaseStatus.textContent = source.channel_count === 1
      ? "Mono · keine Stereomessung"
      : "Mehrkanal · kein Stereo-Summary";
    byId("vectorscope-empty").textContent = "Keine 2-Kanal-Vectorscope-Daten";
    byId("stereo-correlation").textContent = "Nicht verfügbar";
    byId("stereo-mid-rms").textContent = "Nicht verfügbar";
    byId("stereo-side-rms").textContent = "Nicht verfügbar";
    byId("stereo-width-ratio").textContent = "Nicht verfügbar";
    byId("phase-footnote").textContent =
      "Der aktuelle Stereo-DSP berechnet diese Kennzahlen nur für genau zwei Kanäle.";
    return;
  }

  const enoughPairs = stereo.finite_pair_count >= 2;
  phaseStatus.textContent = enoughPairs ? "Stereo-Messung vorhanden" : "Zu wenige gültige Sample-Paare";
  byId("vectorscope-empty").textContent = "Vectorscope nicht berechnet";
  byId("stereo-correlation").textContent =
    enoughPairs && stereo.correlation_valid ? stereo.correlation.toFixed(3) : "Nicht verfügbar";
  byId("stereo-mid-rms").textContent =
    enoughPairs ? stereo.mid_rms_dbfs.toFixed(2) + " dBFS" : "Nicht verfügbar";
  byId("stereo-side-rms").textContent =
    enoughPairs ? stereo.side_rms_dbfs.toFixed(2) + " dBFS" : "Nicht verfügbar";
  byId("stereo-width-ratio").textContent =
    enoughPairs && stereo.side_to_mid_valid ? stereo.side_to_mid_db.toFixed(2) + " dB" : "Nicht verfügbar";
  byId("phase-footnote").textContent =
    "Zero-lag-Korrelation allein belegt keine Phasenkohärenz oder Mono-Kompatibilität. Side/Mid ist ein RMS-Verhältnis, keine psychoakustische Stereo-Breitenbewertung. Vectorscope nicht berechnet.";
}

function renderReviewSummary(review) {
  const empty = byId("review-team-empty");
  const result = byId("review-team-result");
  const status = byId("review-team-status");
  if (!review) {
    empty.hidden = false;
    result.hidden = true;
    status.textContent = "Noch nicht gestartet";
    return;
  }
  empty.hidden = true;
  result.hidden = false;
  const completion = review.completion ?? {};
  byId("review-completed").textContent = String(completion.completed ?? 0) + " / " + String(completion.total ?? review.totalReviewContexts ?? 101);
  byId("review-insufficient").textContent = String(completion.insufficient_input ?? 0);
  byId("review-failed").textContent = String((completion.failed ?? 0) + (completion.timed_out ?? 0) + (completion.skipped ?? 0));
  byId("review-findings").textContent = String(review.findingCount ?? 0);
  const readinessLabels = {
    ready_for_engineer_review: "Bereit zur Engineer-Prüfung",
    review_required: "Weitere Prüfung erforderlich",
    not_ready: "Nicht bereit",
    insufficient_data: "Nicht genügend Daten",
  };
  byId("review-readiness").textContent = readinessLabels[review.readiness] ?? "Keine Freigabe";
  byId("review-chief-summary").textContent = review.chiefSummary ?? "Keine Chief-Zusammenfassung vorhanden.";
  const list = byId("review-department-list");
  list.replaceChildren();
  for (const department of review.departments ?? []) {
    const row = document.createElement("div");
    row.className = "review-department-row";
    const role = document.createElement("span");
    role.textContent = department.roleId ?? "Unbekannter Fachbereich";
    const label = document.createElement("strong");
    label.textContent = department.reviewStatus ?? department.executionStatus ?? "unbekannt";
    row.append(role, label);
    list.append(row);
  }
  status.textContent = review.status === "completed" ? "101 Kontexte abgeschlossen" : "Teilprüfung · Eingaben fehlen";
}

function render(next) {
  if (!next || typeof next !== "object") return;
  state = next;
  const session = next.session ?? { status: "disconnected", sharing: false };
  const connected = session.status === "connected";
  const sharing = connected && session.sharing === true;
  runReviewButton.hidden = !next.importedAudio;
  runReviewButton.disabled = !next.importedAudio || !sharing || !next.selectedModel || Boolean(next.reviewBusy || next.accountBusy);
  runReviewButton.textContent = next.reviewBusy ? "Review läuft …" : "101-Rollen-Review starten";
  audioRoleSelect.disabled = !next.importedAudio || Boolean(next.reviewBusy || next.accountBusy);
  renderReviewSummary(next.lastReview);
  let accountLabel = "ChatGPT · Nicht verbunden";
  let accountDetail = "Keine Kontoverbindung";
  let accountTone = "is-muted";

  if (sharing) {
    setPill(byId("status-pill"), "Plan-Nutzung freigegeben", "good");
    byId("status-text").textContent = "ChatGPT ist verbunden und hat die Berechtigung zur Nutzung deines Plans erteilt.";
    accountLabel = "ChatGPT · Verbunden";
    accountDetail = "Plan-Nutzung freigegeben";
    accountTone = "is-good";
  } else if (connected) {
    setPill(byId("status-pill"), "Nur angemeldet", "warn");
    byId("status-text").textContent = "Du bist angemeldet, aber die Freigabe zur ChatGPT-Plan-Nutzung fehlt. Es wird keine kostenpflichtige API als Ersatz verwendet.";
    accountLabel = "ChatGPT · Verbunden";
    accountDetail = "Plan-Nutzung nicht freigegeben";
    accountTone = "is-warning";
  } else if (session.status === "reauth_required") {
    setPill(byId("status-pill"), "Erneute Anmeldung nötig", "bad");
    byId("status-text").textContent = "Die gespeicherte Verbindung muss erneut bestätigt werden.";
    accountLabel = "ChatGPT · Anmeldung nötig";
    accountDetail = "Erneute Anmeldung erforderlich";
    accountTone = "is-error";
  } else {
    setPill(byId("status-pill"), "Nicht verbunden", "neutral");
    byId("status-text").textContent = "Melde dich mit deinem ChatGPT-Konto an, um die Berechtigungen zu prüfen.";
  }

  byId("identity").textContent = session.identity?.email ?? session.identity?.name ?? "";
  byId("account-summary").textContent = accountLabel;
  byId("account-summary").dataset.status = accountTone;
  byId("sidebar-account-label").textContent = accountLabel;
  byId("sidebar-account-detail").textContent = accountDetail;
  setLight(byId("sidebar-account-light"), accountTone);

  signIn.hidden = connected;
  signIn.disabled = Boolean(next.accountBusy || next.reviewBusy);
  enablePlan.hidden = !connected || sharing;
  enablePlan.disabled = Boolean(next.accountBusy || next.reviewBusy);
  disconnect.disabled = !connected || Boolean(next.accountBusy || next.reviewBusy);
  refreshModels.disabled = !sharing || Boolean(next.accountBusy || next.reviewBusy);
  modelSelect.disabled = !sharing || !Array.isArray(next.models) || next.models.length === 0 || Boolean(next.reviewBusy);
  modelSelect.replaceChildren();

  if (next.models?.length) {
    for (const model of next.models) {
      const option = document.createElement("option");
      option.value = model.slug;
      option.textContent = model.displayName + " (" + model.slug + ")";
      modelSelect.append(option);
    }
    modelSelect.value = next.selectedModel || next.models[0].slug;
  } else {
    const option = document.createElement("option");
    option.textContent = sharing ? "Keine Modelle freigegeben" : "Erst Plan-Nutzung freigeben";
    modelSelect.append(option);
  }

  const local = next.localService ?? {};
  const bridgeState = byId("bridge-state");
  bridgeState.dataset.status = local.status ?? "unknown";
  if (local.status === "ready") {
    setPill(byId("local-pill"), "Socket bereit", "good");
    byId("local-text").textContent = "Der lokale Socket-Dienst ist bereit. Das AU-Meter und der Companion-Review werden noch nicht direkt über die DAW-Audiospur gekoppelt.";
    byId("bridge-summary").textContent = "Lokaler Socket bereit";
    byId("sidebar-bridge-label").textContent = "Lokaler Socket bereit";
    setLight(byId("bridge-dot"), "is-good");
    setLight(byId("sidebar-bridge-light"), "is-good");
  } else if (local.status === "starting") {
    setPill(byId("local-pill"), "Startet", "neutral");
    byId("local-text").textContent = "Der Status des lokalen Unix-Domain-Sockets wird geprüft.";
    byId("bridge-summary").textContent = "Lokaler Dienst startet";
    byId("sidebar-bridge-label").textContent = "Lokaler Dienst startet";
    setLight(byId("bridge-dot"), "is-muted");
    setLight(byId("sidebar-bridge-light"), "is-muted");
  } else if (local.status === "error") {
    setPill(byId("local-pill"), "Nicht verfügbar", "bad");
    byId("local-text").textContent = "Der lokale Socket-Dienst konnte nicht gestartet werden.";
    byId("bridge-summary").textContent = "Lokaler Dienst nicht verfügbar";
    byId("sidebar-bridge-label").textContent = "Lokaler Dienst nicht verfügbar";
    setLight(byId("bridge-dot"), "is-error");
    setLight(byId("sidebar-bridge-light"), "is-error");
  } else {
    setPill(byId("local-pill"), "Status unbekannt", "neutral");
    byId("local-text").textContent = "Der Status des lokalen Socket-Dienstes ist nicht verfügbar.";
    byId("bridge-summary").textContent = "Verbindungsstatus unbekannt";
    byId("sidebar-bridge-label").textContent = "Status unbekannt";
    setLight(byId("bridge-dot"), "is-muted");
    setLight(byId("sidebar-bridge-light"), "is-muted");
  }
  const updates = next.updates ?? { status: "not_checked" };
  const updateStatus = byId("update-status");
  checkUpdatesButton.disabled = updates.status === "checking";
  if (updates.status === "checking") {
    updateStatus.textContent = "Prüfe GitHub auf neue Versionen …";
  } else if (updates.status === "updated") {
    updateStatus.textContent = "Version " + updates.installedVersion + " installiert. Logic Pro beim nächsten passenden Zeitpunkt neu starten, damit sie geladen wird.";
  } else if (updates.status === "current") {
    updateStatus.textContent = "Version " + updates.installedVersion + " ist aktuell.";
  } else if (updates.status === "no_release") {
    updateStatus.textContent = "Noch kein stabiles GitHub-Release vorhanden. Die automatische Prüfung bleibt aktiv.";
  } else if (updates.status === "error") {
    updateStatus.textContent = updates.message ?? "Update-Prüfung fehlgeschlagen.";
  } else {
    updateStatus.textContent = "Automatische GitHub-Prüfung beim Start und alle sechs Stunden.";
  }
  byId("notice").textContent = next.notice ?? "";
}

async function run(action) {
  try {
    await action();
  } catch (error) {
    byId("notice").textContent = error?.message ?? "Vorgang fehlgeschlagen.";
  }
}

function callPreload(method, ...args) {
  const action = window.aia?.[method];
  if (typeof action !== "function") {
    throw new Error("Die sichere lokale Companion-Verbindung ist nicht verfügbar.");
  }
  return action(...args);
}

importWavButton.addEventListener("click", () => run(async () => {
  importWavButton.disabled = true;
  importWavButton.textContent = "Analysiere lokal …";
  byId("audio-import-status").textContent = "Analyse läuft …";
  try {
    const report = await callPreload("importAudio");
    if (report?.cancelled) {
      byId("audio-import-status").textContent = "Auswahl abgebrochen";
      return;
    }
    renderAudioReport(report);
    byId("notice").textContent = "";
  } catch (error) {
    byId("audio-import-status").textContent = "Analyse fehlgeschlagen";
    throw error;
  } finally {
    importWavButton.disabled = false;
    importWavButton.textContent = "WAV-Datei analysieren";
  }
}));

runReviewButton.addEventListener("click", () => run(async () => {
  runReviewButton.disabled = true;
  runReviewButton.textContent = "Review läuft …";
  byId("review-team-description").textContent = "Das 101-Rollen-Review läuft mit den tatsächlich vorhandenen Messdaten. Nicht unterstützte Prüfungen bleiben ausdrücklich unvollständig.";
  activateView("review-team");
  const result = await callPreload("runReview", audioRoleSelect.value);
  renderReviewSummary(result);
  byId("notice").textContent = result.status === "completed"
    ? "Alle 101 Review-Kontexte wurden ausgeführt."
    : "Review abgeschlossen, aber nicht alle Rollen konnten wegen fehlender Eingaben oder Messdaten eine Prüfung durchführen.";
}));

signIn.addEventListener("click", () => run(() => callPreload("signIn")));
enablePlan.addEventListener("click", () => run(() => callPreload("enablePlanUsage")));
disconnect.addEventListener("click", () => run(() => callPreload("disconnect")));
refreshModels.addEventListener("click", () => run(() => callPreload("refreshModels")));
modelSelect.addEventListener("change", () => run(() => callPreload("selectModel", modelSelect.value)));
byId("open-usage").addEventListener("click", () => run(() => callPreload("openUsage")));
checkUpdatesButton.addEventListener("click", () => run(() => callPreload("checkPluginUpdates")));

if (window.aia) {
  window.aia.onState(render);
  window.aia.getState().then(render).catch((error) => {
    byId("notice").textContent = error?.message ?? "Status konnte nicht geladen werden.";
  });
} else {
  render({
    session: { status: "disconnected", sharing: false },
    localService: { status: "unknown" },
    models: [],
    notice: "Die sichere Companion-Verbindung ist in dieser Ansicht nicht verfügbar.",
  });
}
