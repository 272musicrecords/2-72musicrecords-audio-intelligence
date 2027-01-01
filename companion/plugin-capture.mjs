const ALLOWED_ROLES = new Set([
  "full_mix",
  "vocal_stem",
  "beat_stem",
  "instrument_stem",
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function readMetric(metrics, evidenceId) {
  const item = metrics.get(evidenceId);
  if (!item || item.valid !== true || !finiteNumber(item.value) ||
      typeof item.unit !== "string" || item.unit.length === 0) {
    return null;
  }
  return item.value;
}

function readCount(metrics, evidenceId) {
  const value = readMetric(metrics, evidenceId);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Converts the VST3's numeric-only evidence package into the small, validated
 * view model consumed by the Companion Analyzer. No audio samples or paths are
 * copied into application state.
 */
export function summarizePluginCapture(evidencePackage) {
  if (!isRecord(evidencePackage) ||
      evidencePackage.schema_version !== "1.0.0" ||
      typeof evidencePackage.analysis_id !== "string" ||
      evidencePackage.analysis_id.length === 0 ||
      !Array.isArray(evidencePackage.audio_inputs) ||
      evidencePackage.audio_inputs.length !== 1 ||
      !Array.isArray(evidencePackage.evidence_items)) {
    throw new TypeError("Ungültiges VST3-Messpaket.");
  }

  const input = evidencePackage.audio_inputs[0];
  if (!isRecord(input) ||
      typeof input.input_id !== "string" || input.input_id.length === 0 ||
      !ALLOWED_ROLES.has(input.role) ||
      !Number.isSafeInteger(input.sample_rate_hz) || input.sample_rate_hz < 1 ||
      !Number.isSafeInteger(input.channels) || input.channels < 1 || input.channels > 2 ||
      !Number.isSafeInteger(input.sample_count) || input.sample_count < 1 ||
      !finiteNumber(input.duration_seconds) || input.duration_seconds <= 0) {
    throw new TypeError("Ungültige VST3-Audio-Metadaten.");
  }

  const metrics = new Map();
  for (const item of evidencePackage.evidence_items) {
    if (!isRecord(item) ||
        typeof item.evidence_id !== "string" || item.evidence_id.length === 0 ||
        typeof item.valid !== "boolean" ||
        metrics.has(item.evidence_id)) {
      throw new TypeError("Ungültige oder doppelte VST3-Messwerte.");
    }
    metrics.set(item.evidence_id, item);
  }

  const channels = [];
  for (let channel = 1; channel <= input.channels; channel += 1) {
    const suffix = String(channel);
    const nonFiniteSampleCount = readCount(metrics, `E-CH${suffix}-NON-FINITE`);
    if (nonFiniteSampleCount !== null && nonFiniteSampleCount > input.sample_count) {
      throw new TypeError("Ungültige Sample-Integritätszählung.");
    }
    channels.push({
      channel,
      label: channel === 1 ? "L" : "R",
      peakDbfs: readMetric(metrics, `E-CH${suffix}-SAMPLE-PEAK`),
      rmsDbfs: readMetric(metrics, `E-CH${suffix}-RMS`),
      nonFiniteSampleCount,
    });
  }

  let stereo = null;
  if (input.channels === 2) {
    const finiteSamplePairCount = readCount(metrics, "E-STEREO-FINITE-PAIRS");
    const nonFiniteSamplePairCount = readCount(metrics, "E-STEREO-NON-FINITE-PAIRS");
    if (finiteSamplePairCount !== null && nonFiniteSamplePairCount !== null &&
        finiteSamplePairCount + nonFiniteSamplePairCount > input.sample_count) {
      throw new TypeError("Ungültige Stereo-Samplezählung.");
    }
    const correlation = readMetric(metrics, "E-STEREO-CORRELATION");
    stereo = {
      midRmsDbfs: readMetric(metrics, "E-STEREO-MID-RMS"),
      sideRmsDbfs: readMetric(metrics, "E-STEREO-SIDE-RMS"),
      sideToMidDb: readMetric(metrics, "E-STEREO-SIDE-TO-MID"),
      correlation: correlation !== null && correlation >= -1 && correlation <= 1
        ? correlation
        : null,
      finiteSamplePairCount,
      nonFiniteSamplePairCount,
    };
  }

  return {
    source: "vst3_live_capture",
    analysisId: evidencePackage.analysis_id,
    role: input.role,
    sampleRateHz: input.sample_rate_hz,
    channelCount: input.channels,
    durationSeconds: input.duration_seconds,
    sampleCount: input.sample_count,
    channels,
    stereo,
  };
}
