import assert from "node:assert/strict";
import { test } from "node:test";
import { buildEvidencePackage } from "../companion/evidence-package.mjs";

function report() {
  return {
    schema_version: "1.0",
    status: "ok",
    analysis_type: "sample_peak_rms",
    source: {
      file_name: "private-song.wav",
      encoding: "pcm_integer",
      bits_per_sample: 24,
      sample_rate_hz: 48000,
      channel_count: 2,
      frame_count: 4,
      duration_seconds: 4 / 48000,
    },
    channels: [
      { channel: 1, sample_count: 4, finite_sample_count: 4, non_finite_sample_count: 0, sample_peak_dbfs: -1, rms_dbfs: -4 },
      { channel: 2, sample_count: 4, finite_sample_count: 4, non_finite_sample_count: 0, sample_peak_dbfs: -2, rms_dbfs: -5 },
    ],
    stereo_metrics: {
      finite_pair_count: 4,
      non_finite_pair_count: 0,
      left_rms_dbfs: -4,
      right_rms_dbfs: -5,
      mid_rms_dbfs: -3,
      side_rms_dbfs: -9,
      side_to_mid_db: -6,
      side_to_mid_valid: true,
      correlation: 0.8,
      correlation_valid: true,
    },
    limitations: [],
  };
}

test("builds an evidence package from measured WAV fields without sending filename or path", () => {
  const evidence = buildEvidencePackage(report(), "full_mix", "AIA-TEST-1");
  assert.equal(evidence.schema_version, "1.0.0");
  assert.equal(evidence.analysis_id, "AIA-TEST-1");
  assert.deepEqual(evidence.available_inputs, ["full_mix"]);
  assert.equal(evidence.audio_inputs[0].role, "full_mix");
  assert.equal(evidence.audio_inputs[0].sample_count, 4);
  assert.equal(evidence.audio_inputs[0].duration_seconds, 4 / 48000);
  assert.equal(JSON.stringify(evidence).includes("private-song.wav"), false);
  assert.ok(evidence.evidence_items.some((item) => item.domain === "sample_peak" && item.value === -1));
  assert.ok(evidence.evidence_items.some((item) => item.domain === "rms" && item.value === -5));
  assert.ok(evidence.evidence_items.some((item) => item.domain === "phase" && item.valid && item.value === 0.8));
  assert.ok(evidence.evidence_items.some((item) => item.domain === "stereo_width" && item.valid && item.value === -6));
  const validBits = evidence.evidence_items.find((item) => item.evidence_id === "E-SOURCE-VALID-BIT-DEPTH");
  const channelMask = evidence.evidence_items.find((item) => item.evidence_id === "E-SOURCE-CHANNEL-MASK");
  assert.equal(validBits.value, 24);
  assert.equal(channelMask.valid, false);
  assert.equal(Object.hasOwn(channelMask, "value"), false);
});

function oneSecondLoudnessReport(sampleRate = 48000) {
  const input = report();
  input.source.sample_rate_hz = sampleRate;
  input.source.frame_count = sampleRate;
  input.source.duration_seconds = 1;
  for (const channel of input.channels) {
    channel.sample_count = sampleRate;
    channel.finite_sample_count = sampleRate;
  }
  input.stereo_metrics.finite_pair_count = sampleRate;
  return input;
}

test("passes BS.1770-6 integrated LUFS and gate evidence to the review roles", () => {
  const input = oneSecondLoudnessReport();
  input.loudness = {
    method: "ITU-R BS.1770-6 Annex 1", status: "available", reason: null,
    integrated_lufs: -3.01, absolute_gated_lufs: -3.01, relative_gate_lufs: -13.01,
    total_gating_blocks: 7, absolute_gated_blocks: 7, relative_gated_blocks: 7,
  };
  const evidence = buildEvidencePackage(input);
  const integrated = evidence.evidence_items.find((item) => item.evidence_id === "E-LOUDNESS-INTEGRATED");
  const absolute = evidence.evidence_items.find((item) => item.evidence_id === "E-LOUDNESS-ABSOLUTE-GATED");
  const blocks = evidence.evidence_items.find((item) => item.evidence_id === "E-LOUDNESS-RELATIVE-BLOCKS");
  assert.equal(integrated.domain, "integrated_loudness");
  assert.equal(integrated.metric, "integrated_lufs");
  assert.equal(integrated.value, -3.01);
  assert.equal(integrated.unit, "LUFS");
  assert.equal(absolute.value, -3.01);
  assert.equal(blocks.value, 7);
  assert.match(integrated.method, /ITU-R BS.1770-6/);
  assert.equal(JSON.stringify(evidence).includes("private-song.wav"), false);
});

test("records unsupported-rate loudness as unavailable without fabricated LUFS or block counts", () => {
  const input = oneSecondLoudnessReport(96000);
  input.loudness = {
    method: "ITU-R BS.1770-6 Annex 1", status: "unavailable", reason: "unsupported_sample_rate",
    integrated_lufs: null, absolute_gated_lufs: null, relative_gate_lufs: null,
    total_gating_blocks: 0, absolute_gated_blocks: 0, relative_gated_blocks: 0,
  };
  const evidence = buildEvidencePackage(input);
  const integrated = evidence.evidence_items.find((item) => item.evidence_id === "E-LOUDNESS-INTEGRATED");
  const absolute = evidence.evidence_items.find((item) => item.evidence_id === "E-LOUDNESS-ABSOLUTE-GATED");
  const totalBlocks = evidence.evidence_items.find((item) => item.evidence_id === "E-LOUDNESS-TOTAL-BLOCKS");
  assert.equal(integrated.valid, false);
  assert.equal(Object.hasOwn(integrated, "value"), false);
  assert.match(integrated.limitations.at(-1), /unsupported_sample_rate/);
  assert.equal(absolute.valid, false);
  assert.equal(Object.hasOwn(absolute, "value"), false);
  assert.equal(totalBlocks.valid, false);
  assert.equal(Object.hasOwn(totalBlocks, "value"), false);
});

test("rejects loudness gating counts that do not match the source duration", () => {
  const input = oneSecondLoudnessReport();
  input.loudness = {
    method: "ITU-R BS.1770-6 Annex 1", status: "available", reason: null,
    integrated_lufs: -3.01, absolute_gated_lufs: -3.01, relative_gate_lufs: -13.01,
    total_gating_blocks: 6, absolute_gated_blocks: 6, relative_gated_blocks: 6,
  };
  assert.throws(() => buildEvidencePackage(input), /block count does not match/);
});

test("adds measured third-octave bands to DSP evidence and keeps invalid bands non-numeric", () => {
  const input = report();
  input.spectrum = {
    status: "available",
    method: "third_octave_mean_power",
    frame_size: 16384,
    windows_analyzed_per_channel: 1,
    channel_aggregation: "mean_power_across_channels",
    contains_non_finite_samples: false,
    error: null,
    bands: [
      {
        center_hz: 1000, low_hz: 890.9, high_hz: 1122.5,
        valid: true, rms_linear: 0.5, rms_dbfs: -6.0206,
        valid_channel_count: 2, valid_window_count: 2,
        invalid_window_count: 0, reason: null,
      },
      {
        center_hz: 5000, low_hz: 4454.5, high_hz: 5612.3,
        valid: false, rms_linear: null, rms_dbfs: null,
        valid_channel_count: 0, valid_window_count: 0,
        invalid_window_count: 2, reason: "frequency_resolution_too_low",
      },
    ],
  };

  const evidence = buildEvidencePackage(input);
  const measured = evidence.evidence_items.find((item) => item.evidence_id === "E-SPECTRUM-1000HZ");
  const unavailable = evidence.evidence_items.find((item) => item.evidence_id === "E-SPECTRUM-5000HZ");
  assert.equal(measured.domain, "spectrum");
  assert.equal(measured.metric, "third_octave_band_1000_hz_rms_dbfs");
  assert.equal(measured.value, -6.0206);
  assert.equal(measured.unit, "dBFS");
  assert.equal(unavailable.valid, false);
  assert.equal(Object.hasOwn(unavailable, "value"), false);
  assert.match(unavailable.limitations.at(-1), /frequency_resolution_too_low/);
});

test("supports a single vocal stem without falsely claiming stem alignment", () => {
  const evidence = buildEvidencePackage(report(), "vocal_stem", "AIA-TEST-2");
  assert.deepEqual(evidence.available_inputs, ["vocal_stem"]);
  assert.equal(evidence.alignment.status, "not_applicable");
  assert.match(evidence.alignment.limitations[0], /keine Stem-Ausrichtung/);
});

test("rejects unsupported roles, malformed channels and mismatched durations", () => {
  assert.throws(() => buildEvidencePackage(report(), "master_bus"), /Unsupported audio input role/);
  const badChannels = report();
  badChannels.channels.pop();
  assert.throws(() => buildEvidencePackage(badChannels), /one measurement record per channel/);
  const badDuration = report();
  badDuration.source.duration_seconds = 10;
  assert.throws(() => buildEvidencePackage(badDuration), /duration does not match/);
});

test("marks undefined stereo metrics invalid instead of inventing a numeric result", () => {
  const input = report();
  input.stereo_metrics.correlation_valid = false;
  input.stereo_metrics.side_to_mid_valid = false;
  const evidence = buildEvidencePackage(input);
  const correlation = evidence.evidence_items.find((item) => item.evidence_id === "E-STEREO-CORRELATION");
  const width = evidence.evidence_items.find((item) => item.evidence_id === "E-STEREO-WIDTH-RATIO");
  assert.equal(correlation.valid, false);
  assert.equal(Object.hasOwn(correlation, "value"), false);
  assert.equal(width.valid, false);
  assert.equal(Object.hasOwn(width, "value"), false);
});

test("passes validated per-channel ITU true peak into the review evidence", () => {
  const input = report();
  for (const [index, channel] of input.channels.entries()) {
    channel.sample_peak_linear = index === 0 ? 0.9 : 0.8;
    channel.true_peak_status = "available";
    channel.true_peak_reason = null;
    channel.true_peak_linear = index === 0 ? 0.91 : 0.81;
    channel.true_peak_dbtp = 20 * Math.log10(channel.true_peak_linear);
    channel.true_peak_oversampling_factor = 4;
    channel.true_peak_oversampled_sample_rate_hz = 192000;
  }
  const evidence = buildEvidencePackage(input);
  const left = evidence.evidence_items.find((item) => item.evidence_id === "E-CH1-TRUE-PEAK");
  const right = evidence.evidence_items.find((item) => item.evidence_id === "E-CH2-TRUE-PEAK");
  assert.equal(left.domain, "true_peak");
  assert.equal(left.metric, "true_peak_dbtp");
  assert.equal(left.unit, "dBTP");
  assert.ok(Math.abs(left.value - 20 * Math.log10(0.91)) < 1e-9);
  assert.ok(Math.abs(right.value - 20 * Math.log10(0.81)) < 1e-9);
  assert.match(left.method, /ITU-R BS.1770-6 Annex 2/);
});

test("records unavailable true peak without fabricating a dBTP value", () => {
  const input = report();
  for (const channel of input.channels) {
    channel.sample_peak_linear = 0.5;
    channel.true_peak_status = "unavailable";
    channel.true_peak_reason = "non_finite_samples";
    channel.true_peak_linear = null;
    channel.true_peak_dbtp = null;
    channel.true_peak_oversampling_factor = 4;
    channel.true_peak_oversampled_sample_rate_hz = 192000;
  }
  const evidence = buildEvidencePackage(input);
  const item = evidence.evidence_items.find((entry) => entry.evidence_id === "E-CH1-TRUE-PEAK");
  assert.equal(item.valid, false);
  assert.equal(Object.hasOwn(item, "value"), false);
  assert.match(item.limitations.at(-1), /non_finite_samples/);
});

test("rejects true-peak metadata whose dBTP does not match its linear value", () => {
  const input = report();
  const channel = input.channels[0];
  channel.sample_peak_linear = 0.5;
  channel.true_peak_status = "available";
  channel.true_peak_reason = null;
  channel.true_peak_linear = 0.6;
  channel.true_peak_dbtp = -2.0;
  channel.true_peak_oversampling_factor = 4;
  channel.true_peak_oversampled_sample_rate_hz = 192000;
  assert.throws(() => buildEvidencePackage(input), /linear and dBTP values are inconsistent/);
});

test("requires explicit stereo metrics only for two-channel reports", () => {
  const mono = report();
  mono.source.channel_count = 1;
  mono.channels = [mono.channels[0]];
  mono.stereo_metrics = null;
  const evidence = buildEvidencePackage(mono);
  assert.equal(evidence.audio_inputs[0].channels, 1);
  assert.equal(evidence.evidence_items.some((item) => item.domain === "phase"), false);
});

test("preserves valid signal bits separately from the WAV container depth", () => {
  const input = report();
  input.source.bits_per_sample = 32;
  input.source.valid_bits_per_sample = 24;
  input.source.channel_mask = 3;

  const evidence = buildEvidencePackage(input);
  const containerDepth = evidence.evidence_items.find(
    (item) => item.evidence_id === "E-SOURCE-BIT-DEPTH");
  const validDepth = evidence.evidence_items.find(
    (item) => item.evidence_id === "E-SOURCE-VALID-BIT-DEPTH");
  const speakerMask = evidence.evidence_items.find(
    (item) => item.evidence_id === "E-SOURCE-CHANNEL-MASK");

  assert.equal(containerDepth.value, 32);
  assert.equal(validDepth.value, 24);
  assert.equal(validDepth.unit, "bit");
  assert.equal(speakerMask.valid, true);
  assert.equal(speakerMask.value, 3);
  assert.equal(speakerMask.unit, "bitmask");
});

test("rejects invalid valid-bit depths and speaker masks", () => {
  const badValidBits = report();
  badValidBits.source.valid_bits_per_sample = 25;
  assert.throws(() => buildEvidencePackage(badValidBits), /source metadata is incomplete or invalid/);

  const badMask = report();
  badMask.source.channel_mask = 1;
  assert.throws(() => buildEvidencePackage(badMask), /source metadata is incomplete or invalid/);
});
