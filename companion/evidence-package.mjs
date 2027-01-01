import { randomUUID } from "node:crypto";

const ALLOWED_ROLES = new Set(["full_mix", "vocal_stem", "beat_stem", "instrument_stem"]);

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validate the per-channel true-peak estimate, its 4x FIR metadata and dBTP
 * conversion. Older report versions without true-peak fields remain valid.
 */
export function validateTruePeakResult(channel, source) {
  const keys = [
    "true_peak_status",
    "true_peak_reason",
    "true_peak_linear",
    "true_peak_dbtp",
    "true_peak_oversampling_factor",
    "true_peak_oversampled_sample_rate_hz",
  ];
  const present = keys.some((key) => channel[key] !== undefined);
  if (!present) return undefined;

  if (!["available", "unavailable"].includes(channel.true_peak_status) ||
      channel.true_peak_oversampling_factor !== 4 ||
      !Number.isSafeInteger(channel.true_peak_oversampled_sample_rate_hz) ||
      channel.true_peak_oversampled_sample_rate_hz !== source.sample_rate_hz * 4) {
    throw new TypeError("True-peak metadata or oversampling rate is invalid.");
  }

  if (channel.true_peak_status === "available") {
    if (channel.true_peak_reason !== null ||
        !finite(channel.true_peak_linear) || channel.true_peak_linear < 0 ||
        !finite(channel.true_peak_dbtp) ||
        channel.true_peak_linear + 1e-9 < channel.sample_peak_linear) {
      throw new TypeError("An available true-peak result requires a finite value at least as high as sample peak.");
    }
    const expectedDbtp = channel.true_peak_linear > 0
      ? 20 * Math.log10(channel.true_peak_linear)
      : -120;
    if (Math.abs(channel.true_peak_dbtp - expectedDbtp) > 1e-6) {
      throw new TypeError("True-peak linear and dBTP values are inconsistent.");
    }
  } else if (typeof channel.true_peak_reason !== "string" ||
             channel.true_peak_reason.length === 0 ||
             channel.true_peak_linear !== null ||
             channel.true_peak_dbtp !== null) {
    throw new TypeError("Unavailable true peak must include a reason and no numeric result.");
  }
  return channel;
}

/** Validate a BS.1770-6 result against its source and gating-block counts. */
export function validateLoudnessResult(loudness, source) {
  if (loudness === undefined) return undefined;
  if (!loudness || typeof loudness !== "object" || Array.isArray(loudness) ||
      loudness.method !== "ITU-R BS.1770-6 Annex 1" ||
      !["available", "unavailable"].includes(loudness.status) ||
      !(loudness.reason === null ||
        (typeof loudness.reason === "string" && loudness.reason.length > 0 && loudness.reason.length <= 80)) ||
      !Number.isSafeInteger(loudness.total_gating_blocks) || loudness.total_gating_blocks < 0 ||
      !Number.isSafeInteger(loudness.absolute_gated_blocks) || loudness.absolute_gated_blocks < 0 ||
      !Number.isSafeInteger(loudness.relative_gated_blocks) || loudness.relative_gated_blocks < 0 ||
      loudness.absolute_gated_blocks > loudness.total_gating_blocks ||
      loudness.relative_gated_blocks > loudness.absolute_gated_blocks) {
    throw new TypeError("Integrated loudness metadata is incomplete or invalid.");
  }

  const supportedDomain = source.channel_count <= 2 &&
    source.sample_rate_hz >= 32000 && source.sample_rate_hz <= 48000;
  const blockSamples = Math.round(source.sample_rate_hz * 0.4);
  const hopSamples = Math.round(source.sample_rate_hz * 0.1);
  const expectedBlocks = supportedDomain && source.frame_count >= blockSamples
    ? 1 + Math.floor((source.frame_count - blockSamples) / hopSamples)
    : 0;
  if ((loudness.status === "available" && loudness.total_gating_blocks !== expectedBlocks) ||
      (loudness.total_gating_blocks > 0 && loudness.total_gating_blocks !== expectedBlocks)) {
    throw new TypeError("Integrated loudness block count does not match the WAV source.");
  }

  if (loudness.status === "available") {
    if (loudness.reason !== null ||
        !finite(loudness.integrated_lufs) ||
        !finite(loudness.absolute_gated_lufs) ||
        !finite(loudness.relative_gate_lufs) ||
        loudness.total_gating_blocks === 0 ||
        loudness.absolute_gated_blocks === 0 ||
        loudness.relative_gated_blocks === 0) {
      throw new TypeError("An available integrated loudness result requires valid gated measurements.");
    }
  } else {
    if (typeof loudness.reason !== "string" || loudness.reason.length === 0 ||
        loudness.integrated_lufs !== null) {
      throw new TypeError("An unavailable integrated loudness result must include a reason and no LUFS value.");
    }
    if (loudness.absolute_gated_blocks === 0) {
      if (loudness.absolute_gated_lufs !== null || loudness.relative_gate_lufs !== null) {
        throw new TypeError("A loudness result without absolute-gated blocks must not contain gate levels.");
      }
    } else if (!finite(loudness.absolute_gated_lufs) ||
               !finite(loudness.relative_gate_lufs)) {
      throw new TypeError("Absolute-gated loudness must be finite when gated blocks exist.");
    }
  }

  if (loudness.absolute_gated_blocks > 0 &&
      Math.abs(loudness.relative_gate_lufs - (loudness.absolute_gated_lufs - 10.0)) > 1e-6) {
    throw new TypeError("The relative loudness gate must be 10 LU below the absolute-gated result.");
  }
  return loudness;
}

function bitCount32(value) {
  let bits = value >>> 0;
  let count = 0;
  while (bits !== 0) {
    bits &= bits - 1;
    count += 1;
  }
  return count;
}

function addMeasurement(items, {
  evidenceId,
  domain,
  metric,
  value,
  unit,
  inputId,
  method,
  limitations = [],
  valid = true,
}) {
  const item = {
    evidence_id: evidenceId,
    domain,
    metric,
    evidence_type: "measured",
    method,
    input_id: inputId,
    valid,
    limitations,
  };
  if (valid) {
    if (!finite(value) || typeof unit !== "string" || !unit) {
      throw new TypeError("A valid measurement requires a finite value and unit.");
    }
    item.value = value;
    item.unit = unit;
  }
  items.push(item);
}

/**
 * Convert only metrics actually produced by the local WAV analyzer into the
 * immutable evidence contract. Filenames, paths and raw audio never leave the
 * local process.
 */
export function buildEvidencePackage(report, role = "full_mix", analysisId = randomUUID()) {
  if (!report || typeof report !== "object" || report.schema_version !== "1.0" ||
      report.status !== "ok" || report.analysis_type !== "sample_peak_rms") {
    throw new TypeError("A validated local sample_peak_rms report is required.");
  }
  if (!ALLOWED_ROLES.has(role)) throw new TypeError("Unsupported audio input role.");
  if (typeof analysisId !== "string" || !/^[A-Za-z0-9._:-]{1,80}$/.test(analysisId)) {
    throw new TypeError("Analysis ID must be short and opaque.");
  }

  const source = report.source;
  const validBits = source?.valid_bits_per_sample ?? source?.bits_per_sample;
  const channelMask = source?.channel_mask ?? 0;
  if (!source || !Number.isSafeInteger(source.sample_rate_hz) || source.sample_rate_hz < 1 ||
      !Number.isSafeInteger(source.channel_count) || source.channel_count < 1 || source.channel_count > 8 ||
      !Number.isSafeInteger(source.frame_count) || source.frame_count < 1 ||
      !finite(source.duration_seconds) || source.duration_seconds <= 0 ||
      !Number.isSafeInteger(source.bits_per_sample) || source.bits_per_sample < 1 ||
      !Number.isSafeInteger(validBits) || validBits < 1 || validBits > source.bits_per_sample ||
      !Number.isSafeInteger(channelMask) || channelMask < 0 || channelMask > 0xffffffff ||
      (channelMask !== 0 && bitCount32(channelMask) !== source.channel_count) ||
      !["pcm_integer", "ieee_float"].includes(source.encoding)) {
    throw new TypeError("WAV source metadata is incomplete or invalid.");
  }
  const expectedDuration = source.frame_count / source.sample_rate_hz;
  if (Math.abs(source.duration_seconds - expectedDuration) >
      Math.max(1e-9, 0.5 / source.sample_rate_hz)) {
    throw new TypeError("WAV duration does not match the decoded frame count.");
  }
  if (!Array.isArray(report.channels) || report.channels.length !== source.channel_count) {
    throw new TypeError("The WAV report must contain one measurement record per channel.");
  }

  const inputId = "audio-001";
  const nonFiniteCount = report.channels.reduce((sum, channel, index) => {
    if (!channel || channel.channel !== index + 1 || channel.sample_count !== source.frame_count ||
        !Number.isSafeInteger(channel.finite_sample_count) || channel.finite_sample_count < 0 ||
        !Number.isSafeInteger(channel.non_finite_sample_count) || channel.non_finite_sample_count < 0 ||
        channel.finite_sample_count + channel.non_finite_sample_count !== source.frame_count ||
        !finite(channel.sample_peak_dbfs) || !finite(channel.rms_dbfs)) {
      throw new TypeError("Channel measurements are incomplete or invalid.");
    }
    validateTruePeakResult(channel, source);
    return sum + channel.non_finite_sample_count;
  }, 0);

  const items = [];
  const method = "aia_audio_analyze 0.1.0; RIFF/WAVE header and decoded samples";
  addMeasurement(items, {
    evidenceId: "E-SOURCE-SAMPLE-RATE", domain: "sample_rate", metric: "sample_rate_hz",
    value: source.sample_rate_hz, unit: "Hz", inputId, method,
  });
  addMeasurement(items, {
    evidenceId: "E-SOURCE-BIT-DEPTH", domain: "quantization", metric: "bits_per_sample",
    value: source.bits_per_sample, unit: "bit", inputId, method,
    limitations: ["Container bit depth is read from the WAV header; it can exceed the number of valid signal bits."],
  });
  addMeasurement(items, {
    evidenceId: "E-SOURCE-VALID-BIT-DEPTH", domain: "quantization", metric: "valid_bits_per_sample",
    value: validBits, unit: "bit", inputId, method,
    limitations: ["Valid bit depth is read from the WAV header; dither quality or prior processing cannot be inferred."],
  });
  addMeasurement(items, {
    evidenceId: "E-SOURCE-CHANNEL-MASK", domain: "channel_layout", metric: "speaker_channel_mask",
    value: channelMask, unit: "bitmask", inputId, method,
    valid: channelMask !== 0,
    limitations: channelMask !== 0
      ? ["Speaker mask is declared by the WAV header; it does not prove the DAW session routing."]
      : ["The WAV header does not declare speaker positions; channel layout cannot be inferred from channel count alone."],
  });
  addMeasurement(items, {
    evidenceId: "E-SOURCE-CHANNEL-COUNT", domain: "channel_layout", metric: "channel_count",
    value: source.channel_count, unit: "channels", inputId, method,
    limitations: ["The WAV header provides channel count, not speaker assignment or session routing."],
  });
  addMeasurement(items, {
    evidenceId: "E-SOURCE-NON-FINITE", domain: "input_integrity", metric: "non_finite_sample_count",
    value: nonFiniteCount, unit: "samples", inputId, method,
    limitations: ["This count covers decoded non-finite floating-point samples only."],
  });

  if (report.loudness !== undefined) {
    const loudness = validateLoudnessResult(report.loudness, source);
    const loudnessMethod =
      "ITU-R BS.1770-6 Annex 1; K-weighted; 400 ms blocks; 75% overlap; absolute -70 LKFS; relative -10 LU gate";
    const loudnessLimitations = [
      "Integrated loudness is based on K-weighted 400 ms blocks with 100 ms hops and absolute plus relative gating.",
      "Only mono/stereo WAV files at 32–48 kHz are supported by this implementation.",
      "This is not momentary or short-term loudness, loudness range (LRA), or oversampled true peak.",
    ];
    if (loudness.status === "unavailable") {
      loudnessLimitations.push("Measurement unavailable: " + loudness.reason + ".");
    }
    addMeasurement(items, {
      evidenceId: "E-LOUDNESS-INTEGRATED",
      domain: "integrated_loudness",
      metric: "integrated_lufs",
      value: loudness.integrated_lufs,
      unit: "LUFS",
      inputId,
      method: loudnessMethod,
      limitations: loudnessLimitations,
      valid: loudness.status === "available",
    });
    addMeasurement(items, {
      evidenceId: "E-LOUDNESS-ABSOLUTE-GATED",
      domain: "integrated_loudness",
      metric: "absolute_gated_lufs",
      value: loudness.absolute_gated_lufs,
      unit: "LUFS",
      inputId,
      method: loudnessMethod,
      limitations: ["Mean K-weighted loudness of blocks above the -70 LKFS absolute gate."],
      valid: loudness.absolute_gated_blocks > 0,
    });
    const blocksWereAnalyzed = loudness.total_gating_blocks > 0;
    for (const [evidenceId, metric, value] of [
      ["E-LOUDNESS-TOTAL-BLOCKS", "total_gating_blocks", loudness.total_gating_blocks],
      ["E-LOUDNESS-ABSOLUTE-BLOCKS", "absolute_gated_blocks", loudness.absolute_gated_blocks],
      ["E-LOUDNESS-RELATIVE-BLOCKS", "relative_gated_blocks", loudness.relative_gated_blocks],
    ]) {
      addMeasurement(items, {
        evidenceId,
        domain: "loudness_gating",
        metric,
        value,
        unit: "blocks",
        inputId,
        method: loudnessMethod,
        limitations: ["Counts are derived from complete 400 ms blocks with a 100 ms hop."],
        valid: blocksWereAnalyzed,
      });
    }
  }

  for (const channel of report.channels) {
    addMeasurement(items, {
      evidenceId: `E-CH${channel.channel}-SAMPLE-PEAK`,
      domain: "sample_peak",
      metric: "sample_peak_dbfs",
      value: channel.sample_peak_dbfs,
      unit: "dBFS",
      inputId,
      method: "aia_audio_analyze sample_peak_rms; channel-local sample peak",
      limitations: [
        "Sample peak is not oversampled true peak or inter-sample peak.",
        ...(channel.non_finite_sample_count > 0 ? ["Non-finite samples were excluded from the measurement."] : []),
      ],
    });
    if (channel.true_peak_status !== undefined) {
      const truePeakValid = channel.true_peak_status === "available";
      addMeasurement(items, {
        evidenceId: `E-CH${channel.channel}-TRUE-PEAK`,
        domain: "true_peak",
        metric: "true_peak_dbtp",
        value: channel.true_peak_dbtp,
        unit: "dBTP",
        inputId,
        method: "ITU-R BS.1770-6 Annex 2; 4x oversampling; 48-tap, four-phase FIR interpolation",
        limitations: [
          "The reported sample peak is retained as a lower bound; the 4x FIR estimates inter-sample peaks.",
          "The actual oversampled sample rate is reported in the source channel record.",
          ...(truePeakValid ? [] : ["True-peak measurement unavailable: " + channel.true_peak_reason + "."]),
        ],
        valid: truePeakValid,
      });
    }
    addMeasurement(items, {
      evidenceId: `E-CH${channel.channel}-RMS`,
      domain: "rms",
      metric: "unweighted_sample_rms_dbfs",
      value: channel.rms_dbfs,
      unit: "dBFS",
      inputId,
      method: "aia_audio_analyze sample_peak_rms; unweighted sample RMS",
      limitations: [
        "Unweighted sample RMS is not a substitute for K-weighted BS.1770-6 integrated loudness or a loudness-range measurement.",
        ...(channel.non_finite_sample_count > 0 ? ["Non-finite samples were excluded from the measurement."] : []),
      ],
    });
  }

  if (source.channel_count === 2) {
    const stereo = report.stereo_metrics;
    if (!stereo || !Number.isSafeInteger(stereo.finite_pair_count) ||
        !Number.isSafeInteger(stereo.non_finite_pair_count) ||
        stereo.finite_pair_count < 0 || stereo.non_finite_pair_count < 0 ||
        stereo.finite_pair_count + stereo.non_finite_pair_count !== source.frame_count ||
        !["left_rms_dbfs", "right_rms_dbfs", "mid_rms_dbfs", "side_rms_dbfs"].every(key => finite(stereo[key])) ||
        typeof stereo.side_to_mid_valid !== "boolean" || typeof stereo.correlation_valid !== "boolean") {
      throw new TypeError("Stereo measurements are incomplete or invalid.");
    }
    const pairValid = stereo.finite_pair_count >= 2;
    const stereoMethod = "aia_audio_analyze measure_stereo; two-channel, zero-lag statistics";
    if (pairValid) {
      addMeasurement(items, {
        evidenceId: "E-STEREO-LEFT-RMS", domain: "stereo_balance", metric: "left_rms_dbfs",
        value: stereo.left_rms_dbfs, unit: "dBFS", inputId, method: stereoMethod,
      });
      addMeasurement(items, {
        evidenceId: "E-STEREO-RIGHT-RMS", domain: "stereo_balance", metric: "right_rms_dbfs",
        value: stereo.right_rms_dbfs, unit: "dBFS", inputId, method: stereoMethod,
      });
      addMeasurement(items, {
        evidenceId: "E-STEREO-MID-RMS", domain: "mid_side", metric: "mid_rms_dbfs",
        value: stereo.mid_rms_dbfs, unit: "dBFS", inputId, method: stereoMethod,
      });
      addMeasurement(items, {
        evidenceId: "E-STEREO-SIDE-RMS", domain: "mid_side", metric: "side_rms_dbfs",
        value: stereo.side_rms_dbfs, unit: "dBFS", inputId, method: stereoMethod,
      });
      addMeasurement(items, {
        evidenceId: "E-STEREO-BALANCE-DELTA", domain: "stereo_balance", metric: "left_minus_right_rms_db",
        value: stereo.left_rms_dbfs - stereo.right_rms_dbfs, unit: "dB", inputId, method: stereoMethod,
      });
    } else {
      for (const [evidenceId, domain, metric] of [
        ["E-STEREO-LEFT-RMS", "stereo_balance", "left_rms_dbfs"],
        ["E-STEREO-RIGHT-RMS", "stereo_balance", "right_rms_dbfs"],
        ["E-STEREO-MID-RMS", "mid_side", "mid_rms_dbfs"],
        ["E-STEREO-SIDE-RMS", "mid_side", "side_rms_dbfs"],
        ["E-STEREO-BALANCE-DELTA", "stereo_balance", "left_minus_right_rms_db"],
      ]) {
        addMeasurement(items, {
          evidenceId, domain, metric, inputId, method: stereoMethod, valid: false,
          limitations: ["Fewer than two finite stereo sample pairs; no valid stereo measurement is available."],
        });
      }
    }
    addMeasurement(items, {
      evidenceId: "E-STEREO-WIDTH-RATIO", domain: "stereo_width", metric: "side_to_mid_rms_db",
      value: stereo.side_to_mid_db, unit: "dB", inputId, method: stereoMethod,
      valid: pairValid && stereo.side_to_mid_valid && finite(stereo.side_to_mid_db),
      limitations: ["Side-to-mid is an RMS ratio indicator, not a perceptual stereo-width score."],
    });
    addMeasurement(items, {
      evidenceId: "E-STEREO-CORRELATION", domain: "phase", metric: "zero_lag_pearson_correlation",
      value: stereo.correlation, unit: "coefficient", inputId, method: stereoMethod,
      valid: pairValid && stereo.correlation_valid && finite(stereo.correlation),
      limitations: ["Zero-lag correlation alone does not establish phase coherence, mono compatibility or frequency-dependent alignment."],
    });
  } else if (report.stereo_metrics !== null) {
    throw new TypeError("Mono or multichannel reports must not contain a two-channel stereo summary.");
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
      throw new TypeError("Spectrum metadata is incomplete or invalid.");
    }
    const seenCenters = new Set();
    for (const band of spectrum.bands) {
      if (!band || typeof band !== "object" || Array.isArray(band) ||
          !finite(band.center_hz) || band.center_hz <= 0 ||
          !finite(band.low_hz) || band.low_hz < 0 ||
          !finite(band.high_hz) || band.high_hz <= band.low_hz ||
          band.center_hz < band.low_hz || band.center_hz > band.high_hz ||
          seenCenters.has(band.center_hz) || typeof band.valid !== "boolean" ||
          !Number.isSafeInteger(band.valid_channel_count) || band.valid_channel_count < 0 ||
          band.valid_channel_count > source.channel_count ||
          !Number.isSafeInteger(band.valid_window_count) || band.valid_window_count < 0 ||
          band.valid_window_count > source.channel_count * spectrum.windows_analyzed_per_channel ||
          !Number.isSafeInteger(band.invalid_window_count) || band.invalid_window_count < 0 ||
          band.invalid_window_count > source.channel_count * spectrum.windows_analyzed_per_channel) {
        throw new TypeError("A spectrum band contains invalid metadata.");
      }
      seenCenters.add(band.center_hz);
      const frequencyToken = String(band.center_hz).replace(".", "p");
      const limitations = [
        "1/3-octave band RMS from up to eight distributed Hann-windowed FFT windows per channel.",
        "Mean power is aggregated across available channels; this is not a narrow-bin spectrogram or a masking verdict.",
      ];
      if (spectrum.contains_non_finite_samples) {
        limitations.push("At least one analyzed window contained non-finite samples and was excluded.");
      }
      if (band.valid) {
        if (!finite(band.rms_linear) || band.rms_linear < 0 ||
            !finite(band.rms_dbfs) || band.reason !== null ||
            band.valid_channel_count < 1 || band.valid_window_count < 1) {
          throw new TypeError("A valid spectrum band requires a finite measurement.");
        }
        addMeasurement(items, {
          evidenceId: `E-SPECTRUM-${frequencyToken}HZ`,
          domain: "spectrum",
          metric: `third_octave_band_${frequencyToken}_hz_rms_dbfs`,
          value: band.rms_dbfs,
          unit: "dBFS",
          inputId,
          method: `aia_audio_analyze third_octave_mean_power; center ${band.center_hz} Hz; band ${band.low_hz}-${band.high_hz} Hz; FFT N=${spectrum.frame_size}`,
          limitations,
        });
      } else {
        if (band.rms_linear !== null || band.rms_dbfs !== null ||
            typeof band.reason !== "string" || band.reason.length > 80) {
          throw new TypeError("An invalid spectrum band must not include a numeric measurement.");
        }
        addMeasurement(items, {
          evidenceId: `E-SPECTRUM-${frequencyToken}HZ`,
          domain: "spectrum",
          metric: `third_octave_band_${frequencyToken}_hz_rms_dbfs`,
          inputId,
          method: `aia_audio_analyze third_octave_mean_power; center ${band.center_hz} Hz`,
          limitations: [...limitations, `Measurement unavailable: ${band.reason}.`],
          valid: false,
        });
      }
    }
    const validBandCount = spectrum.bands.filter((band) => band.valid).length;
    if ((spectrum.status === "available") !== (validBandCount > 0) ||
        (spectrum.status === "unavailable" && spectrum.error === null &&
         spectrum.bands.length === 0 && spectrum.frame_size !== 0)) {
      throw new TypeError("Spectrum status does not match the band measurements.");
    }
  }

  return {
    schema_version: "1.0.0",
    analysis_id: analysisId,
    engine: { name: "272MusicRecords Audio Intelligence DSP Core", version: "0.1.0" },
    audio_inputs: [{
      input_id: inputId,
      role,
      sample_rate_hz: source.sample_rate_hz,
      channels: source.channel_count,
      duration_seconds: source.duration_seconds,
      sample_count: source.frame_count,
    }],
    available_inputs: [role],
    alignment: {
      status: "not_applicable",
      limitations: ["Es wurde genau eine WAV-Datei analysiert; keine Stem-Ausrichtung wurde geprüft."],
    },
    evidence_items: items,
  };
}
