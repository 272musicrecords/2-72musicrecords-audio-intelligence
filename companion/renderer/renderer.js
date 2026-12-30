const byId = (id) => document.getElementById(id);
const signIn = byId("sign-in");
const disconnect = byId("disconnect");
const enablePlan = byId("enable-plan");
const refreshModels = byId("refresh-models");
const modelSelect = byId("model");
const pageTitle = byId("page-title");
const analyzerModes = byId("analyzer-modes");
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

function render(next) {
  if (!next || typeof next !== "object") return;
  state = next;
  const session = next.session ?? { status: "disconnected", sharing: false };
  const connected = session.status === "connected";
  const sharing = connected && session.sharing === true;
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
    byId("local-text").textContent = "Der lokale Socket-Dienst ist aktiv. Eine AU-Integration ist in diesem Build noch nicht implementiert.";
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

signIn.addEventListener("click", () => run(() => callPreload("signIn")));
enablePlan.addEventListener("click", () => run(() => callPreload("enablePlanUsage")));
disconnect.addEventListener("click", () => run(() => callPreload("disconnect")));
refreshModels.addEventListener("click", () => run(() => callPreload("refreshModels")));
modelSelect.addEventListener("change", () => run(() => callPreload("selectModel", modelSelect.value)));
byId("open-usage").addEventListener("click", () => run(() => callPreload("openUsage")));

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
