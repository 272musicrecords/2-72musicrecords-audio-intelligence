import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { summarizePluginCapture } from "../companion/plugin-capture.mjs";

function metric(evidence_id, value, unit, valid = true) {
  const item = { evidence_id, domain: "test", metric: evidence_id, evidence_type: "measured", valid, limitations: [] };
  if (valid) {
    item.value = value;
    item.unit = unit;
  }
  return item;
}

function packageForStereo() {
  return {
    schema_version: "1.0.0",
    analysis_id: "vst3-42",
    engine: { name: "272MusicRecords Audio Intelligence DSP Core", version: "0.1.0" },
    audio_inputs: [{
      input_id: "vst3-input-001",
      role: "full_mix",
      sample_rate_hz: 48000,
      channels: 2,
      duration_seconds: 2,
      sample_count: 96000,
    }],
    available_inputs: ["full_mix"],
    alignment: { status: "not_applicable", limitations: [] },
    waveform_envelope: {
      method: "min_max_envelope",
      source: "sampled_live_windows",
      continuous_time: false,
      points_per_channel: 3,
      channels: [
        { channel: 1, points: [
          { min: -0.5, max: 0.4, valid: true },
          { min: -0.6, max: 0.5, valid: true },
          { min: -0.4, max: 0.3, valid: true },
        ] },
        { channel: 2, points: [
          { min: -0.3, max: 0.2, valid: true },
          { min: -0.4, max: 0.35, valid: true },
          { min: -0.2, max: 0.25, valid: true },
        ] },
      ],
    },
    evidence_items: [
      metric("E-CH1-SAMPLE-PEAK", -1.2, "dBFS"),
      metric("E-CH1-RMS", -12.4, "dBFS"),
      metric("E-CH1-NON-FINITE", 0, "samples"),
      metric("E-CH2-SAMPLE-PEAK", -1.8, "dBFS"),
      metric("E-CH2-RMS", -13.1, "dBFS"),
      metric("E-CH2-NON-FINITE", 2, "samples"),
      metric("E-STEREO-MID-RMS", -11.9, "dBFS"),
      metric("E-STEREO-SIDE-RMS", -20.1, "dBFS"),
      metric("E-STEREO-SIDE-TO-MID", -8.2, "dB"),
      metric("E-STEREO-CORRELATION", 0.73, "coefficient"),
      metric("E-STEREO-FINITE-PAIRS", 95998, "sample_pairs"),
      metric("E-STEREO-NON-FINITE-PAIRS", 2, "sample_pairs"),
      metric("E-SPECTRUM-WINDOWS-ANALYZED", 8, "windows"),
      metric("E-SPECTRUM-CANDIDATE-WINDOWS", 12, "windows"),
      metric("E-SPECTRUM-FRAME-SIZE", 16384, "samples"),
      metric("E-SPECTRUM-NON-FINITE", 0, "boolean"),
      { ...metric("E-SPECTRUM-1000HZ", -15, "dBFS"), domain: "spectrum", metric: "third_octave_band_1000_hz_rms_dbfs" },
      metric("E-SPECTRUM-1000HZ-VALID-WINDOWS", 16, "windows"),
      metric("E-SPECTRUM-1000HZ-INVALID-WINDOWS", 0, "windows"),
      { ...metric("E-SPECTRUM-31_5HZ", -21, "dBFS"), domain: "spectrum", metric: "third_octave_band_31_5_hz_rms_dbfs" },
      metric("E-SPECTRUM-31_5HZ-VALID-WINDOWS", 16, "windows"),
      metric("E-SPECTRUM-31_5HZ-INVALID-WINDOWS", 0, "windows"),
      { ...metric("E-SPECTRUM-20000HZ", null, "", false), domain: "spectrum", metric: "third_octave_band_20000_hz_rms_dbfs" },
      metric("E-SPECTRUM-20000HZ-VALID-WINDOWS", 0, "windows"),
      metric("E-SPECTRUM-20000HZ-INVALID-WINDOWS", 16, "windows"),
    ],
  };
}

test("maps validated VST3 channel and stereo evidence to the Companion Analyzer", () => {
  const summary = summarizePluginCapture(packageForStereo());
  assert.equal(summary.source, "vst3_live_capture");
  assert.equal(summary.analysisId, "vst3-42");
  assert.equal(summary.sampleRateHz, 48000);
  assert.equal(summary.durationSeconds, 2);
  assert.equal(summary.channels.length, 2);
  assert.equal(summary.channels[0].peakDbfs, -1.2);
  assert.equal(summary.channels[1].nonFiniteSampleCount, 2);
  assert.equal(summary.stereo.midRmsDbfs, -11.9);
  assert.equal(summary.stereo.sideRmsDbfs, -20.1);
  assert.equal(summary.stereo.sideToMidDb, -8.2);
  assert.equal(summary.stereo.correlation, 0.73);
  assert.equal(summary.stereo.finiteSamplePairCount, 95998);
  assert.equal(summary.waveform.source, "sampled_live_windows");
  assert.equal(summary.waveform.continuousTime, false);
  assert.equal(summary.waveform.pointsPerChannel, 3);
  assert.equal(summary.waveform.channels[0].points[0].min, -0.5);
  assert.equal(summary.waveform.channels[1].points[2].max, 0.25);
  assert.equal(summary.spectrum.status, "available");
  assert.equal(summary.spectrum.windows_analyzed_per_channel, 8);
  const oneK = summary.spectrum.bands.find((band) => band.center_hz === 1000);
  assert.equal(oneK.valid, true);
  assert.equal(oneK.rms_dbfs, -15);
  assert.equal(oneK.valid_window_count, 16);
  const oneThirdHz = summary.spectrum.bands.find((band) => band.center_hz === 31.5);
  assert.equal(oneThirdHz.valid, true);
  assert.equal(oneThirdHz.rms_dbfs, -21);
  const twentyK = summary.spectrum.bands.find((band) => band.center_hz === 20000);
  assert.equal(twentyK.valid, false);
  assert.equal(twentyK.rms_dbfs, null);
});

test("does not invent values for evidence marked invalid or missing", () => {
  const evidence = packageForStereo();
  evidence.evidence_items = evidence.evidence_items.map((item) =>
    item.evidence_id === "E-CH1-SAMPLE-PEAK" ||
    item.evidence_id === "E-STEREO-CORRELATION"
      ? { evidence_id: item.evidence_id, valid: false }
      : item);
  const summary = summarizePluginCapture(evidence);
  assert.equal(summary.channels[0].peakDbfs, null);
  assert.equal(summary.stereo.correlation, null);
  assert.equal(summary.stereo.midRmsDbfs, -11.9);
});

test("allows a live capture without a complete waveform window", () => {
  const evidence = packageForStereo();
  evidence.waveform_envelope = {
    method: "min_max_envelope",
    source: "sampled_live_windows",
    continuous_time: false,
    points_per_channel: 0,
    channels: [],
  };
  const summary = summarizePluginCapture(evidence);
  assert.equal(summary.waveform, null);
});

test("supports a mono live capture without fabricating stereo measurements", () => {
  const evidence = packageForStereo();
  evidence.audio_inputs[0].channels = 1;
  evidence.waveform_envelope.channels = evidence.waveform_envelope.channels.slice(0, 1);
  evidence.evidence_items = evidence.evidence_items.filter((item) =>
    item.evidence_id.startsWith("E-CH1-"));
  const summary = summarizePluginCapture(evidence);
  assert.equal(summary.channels.length, 1);
  assert.equal(summary.stereo, null);
});

test("rejects malformed, duplicate or out-of-range evidence", () => {
  const malformed = packageForStereo();
  malformed.audio_inputs[0].sample_rate_hz = 0;
  assert.throws(() => summarizePluginCapture(malformed), /Audio-Metadaten/);

  const duplicate = packageForStereo();
  duplicate.evidence_items.push({ ...duplicate.evidence_items[0] });
  assert.throws(() => summarizePluginCapture(duplicate), /doppelte/);

  const invalidWaveform = packageForStereo();
  invalidWaveform.waveform_envelope.channels[0].points[0].max = -0.9;
  assert.throws(() => summarizePluginCapture(invalidWaveform), /Min\/Max/);

  const invalidCorrelation = packageForStereo();
  invalidCorrelation.evidence_items.find((item) =>
    item.evidence_id === "E-STEREO-CORRELATION").value = 1.5;
  assert.equal(summarizePluginCapture(invalidCorrelation).stereo.correlation, null);
});

test("keeps live waveform envelope out of model-review evidence", async () => {
  const mainSource = await readFile(
    new URL("../companion/main.mjs", import.meta.url), "utf8");
  const start = mainSource.indexOf("async function startPluginReview(evidencePackage)");
  const end = mainSource.indexOf("\nfunction validateAudioReport(", start);
  assert.ok(start >= 0 && end > start);
  const pluginReviewHandler = mainSource.slice(start, end);
  assert.match(pluginReviewHandler, /const reviewEvidencePackage = \{ \.\.\.evidencePackage \}/);
  assert.match(pluginReviewHandler, /delete reviewEvidencePackage\.waveform_envelope/);
  assert.match(pluginReviewHandler, /createPendingReviewSummary\(reviewEvidencePackage\)/);
  assert.match(pluginReviewHandler, /runReview\(reviewEvidencePackage\)/);
  assert.doesNotMatch(pluginReviewHandler, /runReview\(evidencePackage\)/);
});

test("includes every local main-process import in the packaged Companion", async () => {
  const packageJson = JSON.parse(await readFile(
    new URL("../companion/package.json", import.meta.url), "utf8"));
  const mainSource = await readFile(
    new URL("../companion/main.mjs", import.meta.url), "utf8");
  const importedFiles = Array.from(mainSource.matchAll(/from\s+["'](\.[^"']+)["']/g),
    (match) => match[1].replace(/^\.\//, ""));
  for (const importedFile of importedFiles) {
    assert.ok(packageJson.build.files.includes(importedFile),
      `Missing packaged main-process module: ${importedFile}`);
  }
});
