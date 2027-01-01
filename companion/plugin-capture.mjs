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

function summarizeWaveformEnvelope(envelope, expectedChannels) {
  if (envelope === undefined || envelope === null) return null;
  if (!isRecord(envelope) ||
      envelope.method !== "min_max_envelope" ||
      envelope.source !== "sampled_live_windows" ||
      envelope.continuous_time !== false ||
      !Number.isSafeInteger(envelope.points_per_channel) ||
      envelope.points_per_channel < 0 || envelope.points_per_channel > 512 ||
      !Array.isArray(envelope.channels)) {
    throw new TypeError("Ungültige VST3-Waveform-Metadaten.");
  }
  if (envelope.points_per_channel === 0 && envelope.channels.length === 0) return null;
  if (envelope.points_per_channel < 1 || envelope.channels.length !== expectedChannels) {
    throw new TypeError("Unvollständige VST3-Waveform-Kanäle.");
  }

  const channels = envelope.channels.map((channel, index) => {
    if (!isRecord(channel) || channel.channel !== index + 1 ||
        !Array.isArray(channel.points) ||
        channel.points.length !== envelope.points_per_channel) {
      throw new TypeError("Ungültige VST3-Waveform-Kanalzuordnung.");
    }
    const points = channel.points.map((point) => {
      if (!isRecord(point) || typeof point.valid !== "boolean") {
        throw new TypeError("Ungültiger VST3-Waveform-Punkt.");
      }
      if (!point.valid) {
        if (point.min !== null || point.max !== null) {
          throw new TypeError("Ungültige Waveform-Punkte dürfen keine Zahlen enthalten.");
        }
        return { min: null, max: null, valid: false };
      }
      if (!finiteNumber(point.min) || !finiteNumber(point.max) || point.min > point.max) {
        throw new TypeError("VST3-Waveform-Punkt enthält einen ungültigen Min/Max-Wert.");
      }
      return { min: point.min, max: point.max, valid: true };
    });
    return { channel: channel.channel, points };
  });

  return {
    method: envelope.method,
    source: envelope.source,
    continuousTime: false,
    pointsPerChannel: envelope.points_per_channel,
    channels,
  };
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

  const spectrumWindows = readCount(metrics, "E-SPECTRUM-WINDOWS-ANALYZED");
  const spectrumFrameSize = readCount(metrics, "E-SPECTRUM-FRAME-SIZE");
  const spectrumNonFinite = readMetric(metrics, "E-SPECTRUM-NON-FINITE");
  let spectrum = null;
  if (spectrumWindows !== null && spectrumFrameSize !== null && spectrumFrameSize > 0) {
    const bands = [];
    const bandPattern = /^third_octave_band_(\d+(?:_\d+)?)_hz_rms_dbfs$/;
    for (const item of evidencePackage.evidence_items) {
      if (item.domain !== "spectrum" || typeof item.metric !== "string") continue;
      const match = bandPattern.exec(item.metric);
      if (!match) continue;
      const centerHz = Number(match[1].replace("_", "."));
      if (!Number.isFinite(centerHz) || centerHz <= 0) continue;
      const frequencyToken = match[1];
      const prefix = "E-SPECTRUM-" + frequencyToken + "HZ";
      const validCount = readCount(metrics, prefix + "-VALID-WINDOWS");
      const invalidCount = readCount(metrics, prefix + "-INVALID-WINDOWS");
      const valid = item.valid === true && finiteNumber(item.value) && item.unit === "dBFS";
      bands.push({
        center_hz: centerHz,
        low_hz: centerHz / 1.122462048309373,
        high_hz: centerHz * 1.122462048309373,
        rms_linear: valid ? 10 ** (item.value / 20) : null,
        rms_dbfs: valid ? item.value : null,
        valid_window_count: validCount ?? 0,
        invalid_window_count: invalidCount ?? spectrumWindows * input.channels,
        error: valid ? null : "invalid_or_unavailable_band",
        valid,
      });
    }
    bands.sort((left, right) => left.center_hz - right.center_hz);
    const validBandCount = bands.filter((band) => band.valid).length;
    spectrum = {
      status: validBandCount > 0 ? "available" : "unavailable",
      method: "third_octave_mean_power",
      frame_size: spectrumFrameSize,
      windows_analyzed_per_channel: spectrumWindows,
      channel_aggregation: "mean_power_across_channels",
      contains_non_finite_samples: spectrumNonFinite === 1,
      error: spectrumWindows === 0 ? "insufficient_samples" : null,
      bands,
      source: "vst3_live_capture",
    };
  }

  const waveform = summarizeWaveformEnvelope(
    evidencePackage.waveform_envelope, input.channels);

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
    spectrum,
    waveform,
  };
}
