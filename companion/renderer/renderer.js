const byId = (id) => document.getElementById(id);
const signIn = byId("sign-in");
const disconnect = byId("disconnect");
const enablePlan = byId("enable-plan");
const refreshModels = byId("refresh-models");
const modelSelect = byId("model");
let state = null;

function setPill(node, label, status) {
  node.textContent = label;
  node.className = "pill " + status;
}

function render(next) {
  state = next;
  const session = next.session ?? { status: "disconnected", sharing: false };
  const connected = session.status === "connected";
  const sharing = connected && session.sharing === true;
  if (sharing) {
    setPill(byId("status-pill"), "Plan-Nutzung freigegeben", "good");
    byId("status-text").textContent = "ChatGPT ist verbunden und hat die Berechtigung zur Nutzung deines Plans erteilt.";
  } else if (connected) {
    setPill(byId("status-pill"), "Nur angemeldet", "warn");
    byId("status-text").textContent = "Du bist angemeldet, aber die Freigabe zur ChatGPT-Plan-Nutzung fehlt. Es wird keine kostenpflichtige API als Ersatz verwendet.";
  } else if (session.status === "reauth_required") {
    setPill(byId("status-pill"), "Erneute Anmeldung nötig", "bad");
    byId("status-text").textContent = "Die gespeicherte Verbindung muss erneut bestätigt werden.";
  } else {
    setPill(byId("status-pill"), "Nicht verbunden", "neutral");
    byId("status-text").textContent = "Melde dich mit deinem ChatGPT-Konto an, um die Berechtigungen zu prüfen.";
  }
  byId("identity").textContent = session.identity?.email ?? session.identity?.name ?? "";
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
  if (local.status === "ready") {
    setPill(byId("local-pill"), "Lokal aktiv", "good");
    byId("local-text").textContent = "Der geschützte lokale Dienst wartet auf eine Verbindung aus dem Plugin.";
  } else {
    setPill(byId("local-pill"), "Nicht verfügbar", "bad");
    byId("local-text").textContent = "Der lokale Socket-Dienst konnte nicht gestartet werden.";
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

signIn.addEventListener("click", () => run(() => window.aia.signIn()));
enablePlan.addEventListener("click", () => run(() => window.aia.enablePlanUsage()));
disconnect.addEventListener("click", () => run(() => window.aia.disconnect()));
refreshModels.addEventListener("click", () => run(() => window.aia.refreshModels()));
modelSelect.addEventListener("change", () => run(() => window.aia.selectModel(modelSelect.value)));
byId("open-usage").addEventListener("click", () => run(() => window.aia.openUsage()));

window.aia.onState(render);
window.aia.getState().then(render).catch((error) => {
  byId("notice").textContent = error?.message ?? "Status konnte nicht geladen werden.";
});
