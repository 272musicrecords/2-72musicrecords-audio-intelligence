import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");
const plugin = readFileSync(resolve(root, "src/vst3/AudioIntelligenceVST3.cpp"), "utf8");
const processorPackageStart = plugin.indexOf("std::string buildEvidencePackage(");
const processorPackageEnd = plugin.indexOf("void updateStatusFromResponse(", processorPackageStart);
const evidenceBuilder = plugin.slice(processorPackageStart, processorPackageEnd);
const busArrangementStart = plugin.indexOf("tresult PLUGIN_API setBusArrangements");
const busArrangementEnd = plugin.indexOf("tresult PLUGIN_API canProcessSampleSize", busArrangementStart);
const busArrangement = plugin.slice(busArrangementStart, busArrangementEnd);
const processStart = plugin.indexOf("tresult PLUGIN_API process(ProcessData& data)");
const processEnd = plugin.indexOf("\nprivate:", processStart);
const audioCallback = plugin.slice(processStart, processEnd);
const captureSnapshotStart = plugin.indexOf("void captureSnapshot(");
const captureSnapshotEnd = plugin.indexOf("\n#if AIA_HAS_UNIX_SOCKET", captureSnapshotStart);
const captureSnapshot = plugin.slice(captureSnapshotStart, captureSnapshotEnd);

test("VST3 render callback contains no filesystem, socket or provider operations", () => {
  assert.ok(processStart >= 0 && processEnd > processStart);
  assert.doesNotMatch(audioCallback, /socketExchange|descriptorFilePath|std::filesystem|std::ifstream|std::thread|std::this_thread|send\(/);
  assert.match(audioCallback, /recordCapture\(/);
  assert.match(plugin, /void workerLoop\(\) noexcept/);
});

test("VST3 exposes input role, review trigger, reset, Companion and per-review progress", () => {
  for (const id of [
    "kRunReviewId", "kResetCaptureId", "kAudioRoleId",
    "kCompanionConnectedId", "kReviewStateId", "kReviewCompletedId",
  ]) {
    assert.match(plugin, new RegExp("constexpr ParamID " + id + " ="));
  }
  assert.match(plugin, /\"full_mix\", \"vocal_stem\", \"beat_stem\", \"instrument_stem\"/);
});

test("VST3 clears capture on sample-rate changes and latches role metadata", () => {
  assert.match(plugin, /previousRate = sampleRate_\.exchange\(setup\.sampleRate/);
  assert.match(plugin, /resetRequested_\.store\(true, std::memory_order_release\)/);
  assert.match(plugin, /previousChannels != static_cast<std::uint32_t>\(boundedChannels\)/);
  assert.match(plugin, /pendingRoleIndex_\.store\(/);
  assert.match(plugin, /snapshot\.roleIndex/);
  assert.doesNotMatch(plugin, /roleIndex_\.load\(std::memory_order_acquire\)/);
});

test("VST3 review evidence contains numeric measurements and no raw audio payload", () => {
  assert.ok(processorPackageStart >= 0 && processorPackageEnd > processorPackageStart);
  assert.match(evidenceBuilder, /sample_rate_hz/);
  assert.match(evidenceBuilder, /sample_peak_dbfs/);
  assert.match(evidenceBuilder, /unweighted_sample_rms_dbfs/);
  assert.match(evidenceBuilder, /non_finite_sample_count/);
  assert.doesNotMatch(evidenceBuilder, /channelBuffers|base64|audio_samples|raw_audio|file_name|file_path/);
});

test("VST3 bridge validates the private Companion descriptor and 0700 socket directory", () => {
  assert.match(plugin, /::open\(\s*path\.c_str\(\), O_RDONLY \| O_CLOEXEC \| O_NOFOLLOW \| O_NONBLOCK\)/);
  assert.match(plugin, /std::atomic<double>::is_always_lock_free/);
  assert.match(plugin, /std::atomic<std::uint64_t>::is_always_lock_free/);
  assert.match(plugin, /std::atomic<int32>::is_always_lock_free/);
  const samplerHeader = readFileSync(
    resolve(root, "include/aia/analysis/spectrum_sampler.hpp"), "utf8");
  assert.match(samplerHeader, /std::atomic<float>::is_always_lock_free/);
  assert.match(samplerHeader, /std::atomic<std::uint64_t>::is_always_lock_free/);
  assert.match(samplerHeader, /std::atomic<std::size_t>::is_always_lock_free/);
  assert.match(plugin, /::fstat\(descriptorFd, &descriptorStatus\)/);
  assert.match(plugin, /descriptorStatus\.st_uid != ::getuid\(\)/);
  assert.match(plugin, /descriptorStatus\.st_mode & 077U/);
  assert.match(plugin, /descriptorStatus\.st_size > 4096/);
  assert.doesNotMatch(plugin, /::stat\(path\.c_str\(\)|std::filesystem::file_size|std::ifstream/);
  assert.match(plugin, /directoryStatus\.st_uid != ::getuid\(\)/);
  assert.match(plugin, /directoryStatus\.st_mode & 077U/);
  assert.match(plugin, /isHexToken\(token\)/);
  assert.match(plugin, /socketPath\.substr\(directoryEnd\) != \"\/bridge\.sock\"/);
});


test("VST3 rejects invalid bus layouts before changing the accepted channel topology", () => {
  assert.ok(busArrangementStart >= 0 && busArrangementEnd > busArrangementStart);
  const validation = busArrangement.indexOf("if (inputChannels != outputChannels");
  const mutation = busArrangement.indexOf("configuredChannels_.exchange");
  assert.ok(validation >= 0 && mutation > validation);
});

test("VST3 snapshot retries when the audio callback advances during spectrum copying", () => {
  const spectrumCopy = captureSnapshot.indexOf("spectrumSampler_.copyTo(snapshot.spectrum)");
  const sequenceCheck = captureSnapshot.indexOf("const std::uint64_t afterSpectrum", spectrumCopy);
  const successfulReturn = captureSnapshot.indexOf("return;", spectrumCopy);
  assert.ok(captureSnapshotStart >= 0 && captureSnapshotEnd > captureSnapshotStart);
  assert.ok(spectrumCopy >= 0 && sequenceCheck > spectrumCopy);
  assert.ok(successfulReturn > sequenceCheck);
  assert.match(captureSnapshot.slice(sequenceCheck, successfulReturn), /before == afterSpectrum/);
  assert.match(captureSnapshot.slice(sequenceCheck, successfulReturn), /afterSpectrum & 1U/);
});
