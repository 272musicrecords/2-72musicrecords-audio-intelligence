const { contextBridge, ipcRenderer } = require("electron");

const invoke = (name, ...args) => ipcRenderer.invoke("aia:" + name, ...args);

contextBridge.exposeInMainWorld("aia", {
  getState: () => invoke("get-state"),
  checkPluginUpdates: () => invoke("check-plugin-updates"),
  importAudio: () => invoke("import-audio"),
  runReview: (role) => invoke("run-review", role),
  refreshLocalAI: (baseUrl) => invoke("refresh-local-ai", baseUrl),
  selectModel: (slug) => invoke("select-model", slug),
  onState(listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function");
    const handler = (_event, state) => listener(state);
    ipcRenderer.on("aia:state", handler);
    return () => ipcRenderer.removeListener("aia:state", handler);
  },
});
