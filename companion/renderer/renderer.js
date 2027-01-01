const byId = (id) => document.getElementById(id);
const connectLocalAI = byId("connect-local-ai");
const localAIUrl = byId("local-ai-url");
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


function renderLoudness(loudness, unavailableLabel = "Keine integrierte Loudness-Messung") {
  const primary = byId("loudness-primary-value");
  const integrated = byId("loudness-integrated");
  const shortTerm = byId("loudness-short-term");
  const momentary = byId("loudness-momentary");
  const range = byId("loudness-range");
  const status = byId("loudness-status");
  const footnote = byId("loudness-footnote");
  const unavailable = (message = unavailableLabel) => {
    primary.textContent = "—";
    integrated.textContent = "—";
    shortTerm.textContent = "—";
    momentary.textContent = "—";
    range.textContent = "—";
    status.textContent = "Nicht verfügbar";
    footnote.textContent = message;
  };

  if (!loudness || loudness.status !== "available" ||
      !Number.isFinite(loudness.integrated_lufs)) {
    const reasons = {
      insufficient_duration: "Mindestens 400 ms Audio sind für einen vollständigen Loudness-Block erforderlich.",
      unsupported_sample_rate: "Integrierte Loudness unterstützt 32–48 kHz. Höhere Raten benötigen nach BS.1770-6 eine zusätzliche Tiefpass-/Konvertierungsstufe; niedrigere Raten sind noch nicht unterstützt.",
      unsupported_channel_count: "Integrierte LUFS werden hier nur für Mono oder Stereo berechnet.",
      non_finite_samples: "Nicht-endliche Audiosamples verhindern eine gültige integrierte Loudness-Messung.",
      below_absolute_gate: "Alle Messblöcke liegen unter dem absoluten Gate von −70 LKFS.",
      channel_length_mismatch: "Die Kanäle haben unterschiedliche Sample-Anzahlen.",
    };
    unavailable(reasons[loudness?.reason] ?? unavailableLabel);
    return;
  }

  const value = loudness.integrated_lufs.toFixed(1);
  primary.textContent = value;
  integrated.textContent = value;
  shortTerm.textContent = "—";
  momentary.textContent = "—";
  range.textContent = "—";
  status.textContent = "Integrated · BS.1770-6";
  const blocks = Number.isSafeInteger(loudness.relative_gated_blocks)
    ? loudness.relative_gated_blocks
    : 0;
  const total = Number.isSafeInteger(loudness.total_gating_blocks)
    ? loudness.total_gating_blocks
    : 0;
  footnote.textContent =
    "Integrierte Loudness · " + blocks.toLocaleString("de-DE") + " von " +
    total.toLocaleString("de-DE") + " 400-ms-Blöcken nach absolutem und relativem Gate · " +
    "Short-Term, Momentary und LRA noch nicht implementiert.";
}

function renderSpectrum(report) {
  const spectrum = report.spectrum;
  const trace = byId("spectrum-trace");
  const empty = byId("spectrum-empty");
  const status = byId("spectrum-status");
  const source = byId("spectrum-source-legend");
  const footnote = byId("spectrum-footnote");
  const allBands = Array.isArray(spectrum?.bands) ? spectrum.bands : [];
  const isValidBand = (band) => band?.valid === true &&
    Number.isFinite(band.center_hz) && band.center_hz >= 20 && band.center_hz <= 20000 &&
    Number.isFinite(band.rms_dbfs);
  const validBandCount = allBands.filter(isValidBand).length;

  // Preserve missing/invalid frequency bands as gaps. Never draw a line across
  // a range for which the analyzer did not produce valid DSP evidence.
  const segments = [];
  let currentSegment = [];
  for (const band of allBands) {
    if (isValidBand(band)) {
      currentSegment.push(band);
    } else {
      if (currentSegment.length >= 2) segments.push(currentSegment);
      currentSegment = [];
    }
  }
  if (currentSegment.length >= 2) segments.push(currentSegment);

  if (segments.length === 0) {
    trace.setAttribute("d", "");
    trace.hidden = true;
    empty.hidden = false;
    status.textContent = validBandCount >= 2
      ? "Zu wenige zusammenhängende valide Bänder"
      : spectrum?.error === "insufficient_samples"
        ? "Zu wenig Samples"
        : "Spektrum nicht verfügbar";
    source.textContent = validBandCount >= 2 ? "Quelle: lückenhafte Bandmessung" : "Quelle: keine";
    footnote.textContent = validBandCount >= 2
      ? "Valide Messbereiche sind durch Datenlücken getrennt; es wird keine Kurve über fehlende Bänder verbunden."
      : "Keine ausreichenden validen 1/3-Oktav-Bänder";
    return;
  }

  const minFrequency = 20;
  const maxFrequency = 20000;
  const left = 48;
  const right = 740;
  const top = 12;
  const bottom = 222;
  const logRange = Math.log(maxFrequency / minFrequency);
  const commands = [];
  for (const segment of segments) {
    segment.forEach((band, index) => {
      const x = left + (Math.log(band.center_hz / minFrequency) / logRange) * (right - left);
      const db = Math.max(-96, Math.min(0, band.rms_dbfs));
      const y = top + ((0 - db) / 96) * (bottom - top);
      commands.push((index === 0 ? "M " : "L ") + x.toFixed(2) + " " + y.toFixed(2));
    });
  }
  trace.setAttribute("d", commands.join(" "));
  trace.hidden = false;
  empty.hidden = true;
  status.textContent = "1/3-Oktav · " + validBandCount + " valide Bänder";
  source.textContent = spectrum.source === "vst3_live_capture"
    ? "Quelle: Studio-One-Live-Capture · Mittelwert der Kanäle"
    : "Quelle: Kanal-Mittelwert";
  footnote.textContent =
    "Gemittelte Bandenergie · bis zu " + String(spectrum.windows_analyzed_per_channel) +
    " Fenster je Kanal · Datenlücken bleiben getrennt · kein zeitaufgelöstes Spektrogramm";
}

function formatWaveformDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  if (seconds < 60) return seconds.toFixed(2) + " s";
  const minutes = Math.floor(seconds / 60);
  const remaining = (seconds % 60).toFixed(1).padStart(4, "0");
  return minutes + ":" + remaining;
}

function renderWaveform(waveform, {
  durationSeconds = null,
  sourceLabel = "Keine Daten",
  continuousTime = false,
} = {}) {
  const leftTrace = byId("waveform-trace-left");
  const rightTrace = byId("waveform-trace-right");
  const empty = byId("waveform-empty");
  const status = byId("waveform-status");
  const startLabel = byId("waveform-time-start");
  const endLabel = byId("waveform-time-end");

  leftTrace.setAttribute("d", "");
  rightTrace.setAttribute("d", "");
  leftTrace.hidden = true;
  rightTrace.hidden = true;

  if (!waveform || waveform.method !== "min_max_envelope" ||
      !Array.isArray(waveform.channels) || waveform.channels.length === 0) {
    empty.hidden = false;
    status.textContent = "Keine Daten";
    startLabel.textContent = "Zeit";
    endLabel.textContent = "Keine Zeitbasis";
    return;
  }

  const visibleChannels = waveform.channels.slice(0, 2);
  let peak = 0;
  let validPointCount = 0;
  for (const channel of visibleChannels) {
    for (const point of channel.points ?? []) {
      if (point?.valid === true && Number.isFinite(point.min) && Number.isFinite(point.max)) {
        peak = Math.max(peak, Math.abs(point.min), Math.abs(point.max));
        validPointCount += 1;
      }
    }
  }
  if (validPointCount === 0) {
    empty.hidden = false;
    status.textContent = "Keine gültigen Waveform-Punkte";
    startLabel.textContent = continuousTime ? "0 s" : "Stichprobenfenster";
    endLabel.textContent = continuousTime
      ? formatWaveformDuration(durationSeconds)
      : "Zeitachse nicht kontinuierlich";
    return;
  }

  const paths = [leftTrace, rightTrace];
  visibleChannels.forEach((channel, channelIndex) => {
    const points = channel.points;
    const center = visibleChannels.length === 1 ? 89 : channelIndex === 0 ? 44 : 134;
    const halfHeight = visibleChannels.length === 1 ? 77 : 36;
    const scale = peak > 0 ? halfHeight / peak : halfHeight;
    const commands = [];
    points.forEach((point, index) => {
      if (point?.valid !== true || !Number.isFinite(point.min) ||
          !Number.isFinite(point.max) || point.min > point.max) return;
      const x = points.length <= 1 ? 500 : 2 + (index / (points.length - 1)) * 996;
      const top = center - point.max * scale;
      const bottom = center - point.min * scale;
      commands.push("M " + x.toFixed(2) + " " + top.toFixed(2) +
        " V " + bottom.toFixed(2));
    });
    paths[channelIndex].setAttribute("d", commands.join(" "));
    paths[channelIndex].hidden = commands.length === 0;
  });

  empty.hidden = true;
  const channelLabel = waveform.channels.length > 2
    ? " · Kanäle 1–2 von " + waveform.channels.length
    : waveform.channels.length === 2 ? " · L/R" : " · Mono";
  status.textContent = sourceLabel + channelLabel + " · Min/Max";
  startLabel.textContent = continuousTime ? "0 s" : "Stichprobenfenster";
  endLabel.textContent = continuousTime
    ? formatWaveformDuration(durationSeconds)
    : "Zeitachse nicht kontinuierlich";
}

function renderAudioReport(report) {
  const source = report.source;
  const duration = source.duration_seconds < 60
    ? source.duration_seconds.toFixed(2) + " s"
    : Math.floor(source.duration_seconds / 60) + " min " + Math.round(source.duration_seconds % 60) + " s";
  const encoding = source.encoding === "ieee_float" ? "Float" : "PCM";
  const validBits = source.valid_bits_per_sample ?? source.bits_per_sample;
  const bitDepth = validBits === source.bits_per_sample
    ? source.bits_per_sample + "-Bit"
    : source.bits_per_sample + "-Bit-Container / " + validBits + " gültige Bits";
  const channelMask = source.channel_mask ?? 0;
  const channelLayout = channelMask === 0
    ? "Lautsprecherzuordnung nicht angegeben"
    : "Lautsprecher-Maske 0x" + channelMask.toString(16).padStart(8, "0").toUpperCase();
  byId("audio-source-name").textContent = source.file_name;
  byId("audio-source-details").textContent =
    encoding + " " + bitDepth + " · " +
    source.sample_rate_hz.toLocaleString("de-DE") + " Hz · " +
    source.channel_count + " Kanal/Kanäle · " + channelLayout + " · " +
    duration + " · lokal gemessen";
  byId("audio-import-status").textContent = report.channels.some((channel) => channel.non_finite_sample_count > 0)
    ? "Messung · Samples prüfen"
    : "Analyse abgeschlossen";
  renderLoudness(report.loudness, "Für diese Datei wurde keine integrierte Loudness-Messung bereitgestellt.");
  byId("peak-status").textContent = "Sample Peak / RMS / True Peak";
  byId("peak-footnote").textContent =
    "Sample Peak und ungewichteter RMS · 4× True-Peak-Schätzung (dBTP) · Integrated LUFS separat";
  byId("meter-channel-label").textContent = "Messwerte je Kanal rechts";
  byId("sample-peak-summary").textContent = "Je Kanal oben";
  byId("rms-summary").textContent = "Je Kanal oben";
  renderSpectrum(report);
  renderWaveform(report.waveform, {
    durationSeconds: source.duration_seconds,
    sourceLabel: "WAV · vollständige Datei",
    continuousTime: report.waveform?.continuous_time === true,
  });

  const list = byId("peak-readouts");
  list.replaceChildren();
  for (const channel of report.channels) {
    const card = document.createElement("div");
    card.className = "channel-readout";
    const title = document.createElement("strong");
    title.className = "channel-readout-title";
    title.textContent = "KANAL " + channel.channel;
    card.append(title);

    const truePeakValue = channel.true_peak_status === "available" &&
      Number.isFinite(channel.true_peak_dbtp)
      ? channel.true_peak_dbtp
      : null;
    for (const [label, value, unit] of [
      ["Peak", channel.sample_peak_dbfs, "dBFS"],
      ["RMS", channel.rms_dbfs, "dBFS"],
      ["True Peak", truePeakValue, "dBTP"],
    ]) {
      const row = document.createElement("div");
      row.className = "channel-metric";
      const name = document.createElement("span");
      name.textContent = label;
      const reading = document.createElement("strong");
      reading.textContent = value === null
        ? "Nicht verfügbar"
        : value.toFixed(2) + " " + unit;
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


function renderPluginCapture(capture) {
  const roleLabels = {
    full_mix: "Full Mix",
    vocal_stem: "Vocal Stem",
    beat_stem: "Beat Stem",
    instrument_stem: "Instrument Stem",
  };
  const duration = capture.durationSeconds < 60
    ? capture.durationSeconds.toFixed(2) + " s"
    : Math.floor(capture.durationSeconds / 60) + " min " +
      Math.round(capture.durationSeconds % 60) + " s";
  const nonFinite = capture.channels.reduce(
    (sum, channel) => sum + (channel.nonFiniteSampleCount ?? 0), 0);

  byId("audio-source-name").textContent =
    "Studio-One-VST3 · " + (roleLabels[capture.role] ?? "Audio");
  byId("audio-source-details").textContent =
    capture.sampleRateHz.toLocaleString("de-DE") + " Hz · " +
    capture.channelCount + " Kanal/Kanäle · " + duration + " · " +
    capture.sampleCount.toLocaleString("de-DE") + " Frames · Live-Capture";
  byId("audio-import-status").textContent = nonFinite > 0
    ? "Live-Messung · Samples prüfen"
    : "Live-VST3-Messung";
  renderLoudness(null, "Live-VST3: Integrated LUFS ist in diesem Build noch nicht implementiert.");
  byId("peak-status").textContent = "Live · Sample Peak / RMS";
  byId("peak-footnote").textContent =
    "Host-Live-Capture · " + capture.sampleCount.toLocaleString("de-DE") +
    " Frames · Sample Peak und ungewichteter RMS · kein True-Peak- oder LUFS-Ergebnis";
  byId("meter-channel-label").textContent = "Live-VST3 · Messwerte je Kanal rechts";
  byId("sample-peak-summary").textContent = "Live je Kanal";
  byId("rms-summary").textContent = "Live je Kanal";

  if (capture.spectrum) {
    renderSpectrum({ spectrum: capture.spectrum });
  } else {
    renderSpectrum({ spectrum: null });
  }
  renderWaveform(capture.waveform, {
    durationSeconds: capture.durationSeconds,
    sourceLabel: "VST3 · verteilte Capture-Fenster",
    continuousTime: false,
  });

  const list = byId("peak-readouts");
  list.replaceChildren();
  for (const channel of capture.channels) {
    const card = document.createElement("div");
    card.className = "channel-readout";
    const title = document.createElement("strong");
    title.className = "channel-readout-title";
    title.textContent = "KANAL " + channel.label;
    card.append(title);

    for (const [label, value, unit] of [
      ["Peak", channel.peakDbfs, "dBFS"],
      ["RMS", channel.rmsDbfs, "dBFS"],
      ["True Peak", null, "dBTP"],
    ]) {
      const row = document.createElement("div");
      row.className = "channel-metric";
      const name = document.createElement("span");
      name.textContent = label;
      const reading = document.createElement("strong");
      reading.textContent = value === null
        ? "Nicht verfügbar"
        : value.toFixed(2) + " " + unit;
      row.append(name, reading);
      card.append(row);
    }
    if (channel.nonFiniteSampleCount > 0) {
      const warning = document.createElement("small");
      warning.className = "channel-readout-note";
      warning.textContent = channel.nonFiniteSampleCount.toLocaleString("de-DE") +
        " nicht-endliche Samples ausgeschlossen";
      card.append(warning);
    }
    list.append(card);
  }

  const stereo = capture.stereo;
  const phaseStatus = byId("phase-status");
  byId("vectorscope-empty").textContent = "Vectorscope nicht berechnet · keine Rohdaten gespeichert";
  if (!stereo) {
    phaseStatus.textContent = "Keine 2-Kanal-Stereomessung";
    byId("stereo-correlation").textContent = "Nicht verfügbar";
    byId("stereo-mid-rms").textContent = "Nicht verfügbar";
    byId("stereo-side-rms").textContent = "Nicht verfügbar";
    byId("stereo-width-ratio").textContent = "Nicht verfügbar";
    byId("phase-footnote").textContent =
      "Der aktuelle VST3-Bus liefert keine zwei getrennten Audiokanäle.";
    return;
  }

  const enoughPairs = (stereo.finiteSamplePairCount ?? 0) >= 2;
  phaseStatus.textContent = enoughPairs
    ? "Live-Stereomessung vorhanden"
    : "Zu wenige gültige Sample-Paare";
  byId("stereo-correlation").textContent =
    stereo.correlation === null ? "Nicht verfügbar" : stereo.correlation.toFixed(3);
  byId("stereo-mid-rms").textContent =
    stereo.midRmsDbfs === null ? "Nicht verfügbar" : stereo.midRmsDbfs.toFixed(2) + " dBFS";
  byId("stereo-side-rms").textContent =
    stereo.sideRmsDbfs === null ? "Nicht verfügbar" : stereo.sideRmsDbfs.toFixed(2) + " dBFS";
  byId("stereo-width-ratio").textContent =
    stereo.sideToMidDb === null ? "Nicht verfügbar" : stereo.sideToMidDb.toFixed(2) + " dB";
  byId("phase-footnote").textContent =
    "Live gemessene Gesamtaufnahme · Korrelation ist zero-lag und belegt weder Frequenz-Phasenkohärenz noch Mono-Kompatibilität. Side/Mid ist ein RMS-Verhältnis; Vectorscope nicht berechnet.";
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
  const research = review.knowledgeRetrieval?.publicResearch;
  const knowledgeStatus = byId("review-knowledge-status");
  if (research?.status === "loaded" && research.approvedNoteCount > 0) {
    const model = typeof research.modelName === "string" && research.modelName
      ? " · Modell: " + research.modelName
      : "";
    knowledgeStatus.textContent =
      "Öffentliche Lernbasis: " + research.approvedNoteCount + " freigegebene Wissensnotizen aus " +
      research.sourceCount + " Quellen" + model + ".";
  } else {
    knowledgeStatus.textContent = "Öffentliche Lernbasis: keine freigegebenen Wissensnotizen geladen.";
  }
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

  const roleList = byId("review-role-list");
  roleList.replaceChildren();
  const roleStatusLabels = {
    pending: "Wartet",
    completed: "Abgeschlossen",
    insufficient_input: "Eingaben fehlen",
    failed: "Fehler",
    timed_out: "Timeout",
    skipped: "Übersprungen",
  };
  for (const roleState of review.reviewRoles ?? []) {
    const row = document.createElement("div");
    row.className = "review-role-row";
    const identity = document.createElement("div");
    identity.className = "review-role-identity";
    const title = document.createElement("strong");
    title.textContent = roleState.title ?? roleState.roleId ?? "Unbekannte Prüfrolle";
    const meta = document.createElement("small");
    meta.textContent = (roleState.department ?? "Nicht zugeordnet") + " · " + (roleState.roleId ?? "ohne ID");
    identity.append(title, meta);
    const label = document.createElement("span");
    label.className = "review-role-status";
    label.textContent = roleStatusLabels[roleState.status] ?? roleState.status ?? "Unbekannt";
    row.append(identity, label);
    roleList.append(row);
  }
  const completed = Number(completion.completed ?? 0);
  const total = Number(completion.total ?? review.totalReviewContexts ?? 101);
  status.textContent = review.status === "running"
    ? "Review läuft · " + completed + " / " + total + " Rollen abgeschlossen"
    : review.status === "completed" && completed === 101
      ? "101 Kontexte abgeschlossen"
      : "Teilprüfung · " + completed + " / " + total + " abgeschlossen";
}

function render(next) {
  if (!next || typeof next !== "object") return;
  state = next;
  const localAI = next.localAI ?? { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" };
  const connected = localAI.status === "connected";
  const checking = localAI.status === "checking";
  const busy = Boolean(next.reviewBusy || next.accountBusy);

  runReviewButton.hidden = !next.importedAudio;
  runReviewButton.disabled = !next.importedAudio || !connected || !next.selectedModel || busy;
  runReviewButton.textContent = next.reviewBusy ? "Review läuft …" : "101-Rollen-Review starten";
  audioRoleSelect.disabled = !next.importedAudio || busy;
  renderReviewSummary(next.lastReview);
  if (next.livePluginCapture) renderPluginCapture(next.livePluginCapture);

  if (localAIUrl && document.activeElement !== localAIUrl) {
    localAIUrl.value = localAI.baseUrl ?? "http://127.0.0.1:1234/v1";
  }
  connectLocalAI.disabled = checking || busy;
  connectLocalAI.textContent = checking ? "Verbinde …" : connected ? "Verbindung prüfen" : "LM Studio verbinden";
  refreshModels.disabled = checking || busy;
  modelSelect.disabled = !connected || !Array.isArray(next.models) || next.models.length === 0 || busy;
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
    option.textContent = connected ? "Kein Modell geladen" : "LM Studio zuerst verbinden";
    modelSelect.append(option);
  }

  let providerLabel = "LM Studio · Nicht verbunden";
  let providerDetail = "Lokaler KI-Server nicht erreichbar";
  let providerTone = "is-muted";
  if (connected) {
    setPill(byId("status-pill"), "Lokal verbunden", "good");
    byId("status-text").textContent = localAI.message ?? "LM Studio ist lokal erreichbar.";
    providerLabel = "LM Studio · Verbunden";
    providerDetail = next.selectedModel || "Modell auswählen";
    providerTone = "is-good";
  } else if (checking) {
    setPill(byId("status-pill"), "Verbindung wird geprüft", "neutral");
    byId("status-text").textContent = localAI.message ?? "Prüfe den lokalen LM-Studio-Server …";
    providerLabel = "LM Studio · Prüft";
    providerDetail = "Lokale API";
    providerTone = "is-muted";
  } else {
    setPill(byId("status-pill"), "Nicht verbunden", "warn");
    byId("status-text").textContent = localAI.message ??
      "Starte in LM Studio den lokalen Server unter Developer und prüfe die API-Adresse.";
    providerDetail = localAI.baseUrl ?? "http://127.0.0.1:1234/v1";
    providerTone = "is-warning";
  }

  byId("identity").textContent = "Lokaler Endpunkt: " + (localAI.baseUrl ?? "http://127.0.0.1:1234/v1");
  byId("account-summary").textContent = providerLabel;
  byId("account-summary").dataset.status = providerTone;
  byId("sidebar-account-label").textContent = providerLabel;
  byId("sidebar-account-detail").textContent = providerDetail;
  setLight(byId("sidebar-account-light"), providerTone);

  const local = next.localService ?? {};
  const bridgeState = byId("bridge-state");
  bridgeState.dataset.status = local.status ?? "unknown";
  if (local.status === "ready") {
    setPill(byId("local-pill"), "Socket bereit", "good");
    byId("local-text").textContent = "Der geschützte lokale Socket ist bereit. Das Studio-One-VST3 kann Messwerte senden und den 101-Rollen-Review im Companion starten.";
    byId("bridge-summary").textContent = "Plugin-Verbindung bereit";
    byId("sidebar-bridge-label").textContent = "Plugin-Verbindung bereit";
    setLight(byId("bridge-dot"), "is-good");
    setLight(byId("sidebar-bridge-light"), "is-good");
  } else if (local.status === "starting") {
    setPill(byId("local-pill"), "Startet", "neutral");
    byId("local-text").textContent = "Der Status des lokalen Unix-Domain-Sockets wird geprüft.";
    byId("bridge-summary").textContent = "Plugin-Dienst startet";
    byId("sidebar-bridge-label").textContent = "Plugin-Dienst startet";
    setLight(byId("bridge-dot"), "is-muted");
    setLight(byId("sidebar-bridge-light"), "is-muted");
  } else if (local.status === "error") {
    setPill(byId("local-pill"), "Nicht verfügbar", "bad");
    byId("local-text").textContent = "Der lokale Socket-Dienst konnte nicht gestartet werden.";
    byId("bridge-summary").textContent = "Plugin-Dienst nicht verfügbar";
    byId("sidebar-bridge-label").textContent = "Plugin-Dienst nicht verfügbar";
    setLight(byId("bridge-dot"), "is-error");
    setLight(byId("sidebar-bridge-light"), "is-error");
  } else {
    setPill(byId("local-pill"), "Status unbekannt", "neutral");
    byId("local-text").textContent = "Der Status des lokalen Socket-Dienstes ist nicht verfügbar.";
    byId("bridge-summary").textContent = "Plugin-Status unbekannt";
    byId("sidebar-bridge-label").textContent = "Plugin-Status unbekannt";
    setLight(byId("bridge-dot"), "is-muted");
    setLight(byId("sidebar-bridge-light"), "is-muted");
  }

  const updates = next.updates ?? { status: "not_checked" };
  const updateStatus = byId("update-status");
  checkUpdatesButton.disabled = updates.status === "checking";
  const installMessages = [];
  if (updates.status === "updated") {
    installMessages.push("VST3 aktualisiert · Studio One neu starten");
  } else if (updates.bundledUpdated === true) {
    installMessages.push("VST3 aus der Companion-App aktualisiert · Studio One neu starten");
  } else if (updates.bundledInstalled === true) {
    installMessages.push("VST3 installiert · Studio One neu starten");
  }
  if (updates.audioUnitInstalled === true) {
    installMessages.push("AUv2 installiert · Logic Pro neu starten");
  } else if (updates.audioUnitUpdated === true) {
    installMessages.push("AUv2 aktualisiert · Logic Pro neu starten");
  }
  if (updates.status === "checking") {
    updateStatus.textContent = "Prüfe lokale Plugin-Installationen und GitHub-Versionen …";
  } else if (installMessages.length) {
    updateStatus.textContent = installMessages.join(" · ");
  } else if (updates.status === "current") {
    updateStatus.textContent = "VST3-Version " + updates.installedVersion + " ist aktuell.";
  } else if (updates.status === "no_release") {
    updateStatus.textContent = "Noch kein stabiles GitHub-Release vorhanden. Die automatische Prüfung bleibt aktiv.";
  } else if (updates.status === "error") {
    updateStatus.textContent = updates.message ?? "Update-Prüfung fehlgeschlagen.";
  } else {
    updateStatus.textContent = "Automatische GitHub-Prüfung beim Start und alle sechs Stunden.";
  }
  if (updates.audioUnitStatus === "error") {
    updateStatus.textContent += " · AUv2: " +
      (updates.audioUnitMessage ?? "Installation fehlgeschlagen; VST3 bleibt davon unabhängig.");
  } else if (updates.audioUnitStatus === "seed_missing") {
    updateStatus.textContent += " · AUv2-Bundle nicht mitgeliefert.";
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

connectLocalAI.addEventListener("click", () => run(() =>
  callPreload("refreshLocalAI", localAIUrl.value)
));
refreshModels.addEventListener("click", () => run(() =>
  callPreload("refreshLocalAI", localAIUrl.value)
));
modelSelect.addEventListener("change", () => run(() => callPreload("selectModel", modelSelect.value)));
checkUpdatesButton.addEventListener("click", () => run(() => callPreload("checkPluginUpdates")));

if (window.aia) {
  window.aia.onState(render);
  window.aia.getState().then(render).catch((error) => {
    byId("notice").textContent = error?.message ?? "Status konnte nicht geladen werden.";
  });
} else {
  render({
    localAI: { status: "disconnected", baseUrl: "http://127.0.0.1:1234/v1" },
    localService: { status: "unknown" },
    models: [],
    notice: "Die sichere Companion-Verbindung ist in dieser Ansicht nicht verfügbar.",
  });
}
