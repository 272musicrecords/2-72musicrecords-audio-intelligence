(() => {
  const state = {
    session: { status: "disconnected", sharing: false },
    profiles: [],
    models: [],
    selectedModel: "",
    accountBusy: false,
    reviewBusy: false,
    localService: { status: "unknown" },
    notice: "Browser-Vorschau: ChatGPT-Anmeldung und Companion-Socket sind nicht verbunden.",
  };
  const unavailable = (action) => Promise.reject(new Error(`${action} ist in der Browser-Vorschau nicht verfügbar.`));
  const copyState = () => ({
    ...state,
    session: { ...state.session },
    profiles: [...state.profiles],
    models: [...state.models],
    localService: { ...state.localService },
  });

  Object.defineProperty(window, "aia", {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({
      getState: async () => copyState(),
      importAudio: () => unavailable("WAV-Import (nur in der nativen macOS-App verfügbar)"),
      onState(listener) {
        if (typeof listener !== "function") throw new TypeError("listener must be a function");
        queueMicrotask(() => listener(copyState()));
        return () => {};
      },
      signIn: () => unavailable("ChatGPT-Anmeldung"),
      enablePlanUsage: () => unavailable("Planfreigabe"),
      disconnect: () => unavailable("Verbindung trennen"),
      refreshModels: () => unavailable("Modellaktualisierung"),
      selectModel: () => unavailable("Modellauswahl"),
      openUsage: () => unavailable("Externe Nutzungsseite öffnen"),
    }),
  });
})();
