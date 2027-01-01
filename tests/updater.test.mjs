import test from "node:test";
import assert from "node:assert/strict";
import {
  compareReleaseVersions,
  inspectZipArchive,
  parseReleaseVersion,
  pluginAssetName,
  validateArchiveEntryNames,
  validateAudioUnitBundleMetadata,
  validateVst3BundleMetadata,
} from "../companion/updater.mjs";

test("parses stable semantic plugin versions", () => {
  assert.deepEqual(parseReleaseVersion("0.1.0"), [0, 1, 0]);
  assert.deepEqual(parseReleaseVersion("v1.12.3"), [1, 12, 3]);
  assert.equal(parseReleaseVersion("latest"), null);
  assert.equal(parseReleaseVersion("1.2"), null);
  assert.equal(parseReleaseVersion("01.2.3"), null);
});

test("compares plugin versions numerically", () => {
  assert.equal(compareReleaseVersions("0.10.0", "0.9.9"), 1);
  assert.equal(compareReleaseVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareReleaseVersions("0.9.9", "1.0.0"), -1);
});

test("selects the exact VST3 release asset for the current Mac architecture", () => {
  assert.equal(pluginAssetName("arm64"), "272musicrecords-audio-intelligence-vst3-macos-arm64.zip");
  assert.equal(pluginAssetName("x64"), "272musicrecords-audio-intelligence-vst3-macos-x64.zip");
  assert.throws(() => pluginAssetName("ia32"));
});

test("accepts only VST3 bundle metadata the updater can install", () => {
  const validPlist = `
    <key>CFBundleIdentifier</key><string>com.272musicrecords.audio-intelligence.vst3</string>
    <key>CFBundleExecutable</key><string>272MusicRecordsAudioIntelligence</string>
    <key>CFBundleShortVersionString</key><string>0.1.0</string>
    <key>CFBundleVersion</key><string>0.1.0</string>
  `;
  assert.deepEqual(validateVst3BundleMetadata(validPlist, "0.1.0"), {
    identifier: "com.272musicrecords.audio-intelligence.vst3",
    executableName: "272MusicRecordsAudioIntelligence",
    version: "0.1.0",
  });
  assert.throws(() => validateVst3BundleMetadata(validPlist.replace(
    "com.272musicrecords.audio-intelligence",
    "com.untrusted.audio"
  ), "0.1.0"));
  assert.throws(() => validateVst3BundleMetadata(validPlist.replace(
    "272MusicRecordsAudioIntelligence", "../Plugin"
  ), "0.1.0"));
  assert.throws(() => validateVst3BundleMetadata(validPlist.replace(
    "0.1.0", "latest"
  )));
  assert.throws(() => validateVst3BundleMetadata(validPlist, "0.2.0"));
});

test("accepts only the expected Logic Pro AUv2 bundle metadata", () => {
  const validPlist = `
    <key>CFBundleIdentifier</key><string>com.272musicrecords.audio-intelligence.au</string>
    <key>CFBundleExecutable</key><string>AIAudioUnit</string>
    <key>CFBundleShortVersionString</key><string>0.1.0</string>
  `;
  assert.deepEqual(validateAudioUnitBundleMetadata(validPlist), {
    identifier: "com.272musicrecords.audio-intelligence.au",
    executableName: "AIAudioUnit",
    version: "0.1.0",
  });
  assert.throws(() => validateAudioUnitBundleMetadata(validPlist.replace(
    "com.272musicrecords.audio-intelligence.au",
    "com.untrusted.audio"
  )));
  assert.throws(() => validateAudioUnitBundleMetadata(validPlist.replace(
    "AIAudioUnit", "../AIAudioUnit"
  )));
  assert.throws(() => validateAudioUnitBundleMetadata(validPlist.replace("0.1.0", "latest")));
});

test("parses a safe VST3 ZIP central directory", () => {
  const archive = makeZipArchive(validVstEntries);
  assert.deepEqual(inspectZipArchive(archive), validVstEntries.map((entry) => entry.name));
  assert.equal(validateArchiveEntryNames(inspectZipArchive(archive)), true);
});

test("rejects symlinks in VST3 update archives before extraction", () => {
  const archive = makeZipArchive([
    ...validVstEntries,
    {
      name: "272MusicRecordsAudioIntelligence.vst3/Contents/Resources/escape",
      payload: "../outside",
      mode: 0xa1ff,
    },
  ]);
  assert.throws(() => inspectZipArchive(archive), /symbolischen Link/);
});

test("rejects duplicate and case-colliding ZIP paths", () => {
  const archive = makeZipArchive([
    ...validVstEntries,
    { name: "272MusicRecordsAudioIntelligence.vst3/Contents/info.plist", payload: "duplicate" },
  ]);
  assert.throws(() => inspectZipArchive(archive), /doppelte oder kollidierende/);
});

test("rejects oversized and highly compressed ZIP entries", () => {
  const oversized = makeZipArchive([
    { name: "272MusicRecordsAudioIntelligence.vst3/Contents/Info.plist",
      payload: "x", compressedSize: 1, uncompressedSize: 512 * 1024 * 1024 + 1 },
  ]);
  assert.throws(() => inspectZipArchive(oversized), /Größenlimit/);

  const highRatio = makeZipArchive([
    { name: "272MusicRecordsAudioIntelligence.vst3/Contents/Info.plist",
      payload: "x", compressedSize: 1, uncompressedSize: 501 },
  ]);
  assert.throws(() => inspectZipArchive(highRatio), /Kompressionsverhältnis/);
});

test("rejects local and central ZIP header filename mismatches", () => {
  const archive = makeZipArchive([
    { name: "272MusicRecordsAudioIntelligence.vst3/Contents/Info.plist",
      localName: "outside/Info.plist", payload: "plist" },
  ]);
  assert.throws(() => inspectZipArchive(archive), /stimmt nicht/);
});

test("accepts only a self-contained macOS VST3 bundle archive", () => {
  assert.equal(validateArchiveEntryNames([
    "272MusicRecordsAudioIntelligence.vst3/",
    "272MusicRecordsAudioIntelligence.vst3/Contents/",
    "272MusicRecordsAudioIntelligence.vst3/Contents/Info.plist",
    "272MusicRecordsAudioIntelligence.vst3/Contents/MacOS/",
    "272MusicRecordsAudioIntelligence.vst3/Contents/MacOS/272MusicRecordsAudioIntelligence",
  ]), true);
});

test("rejects path traversal, absolute paths and unexpected files", () => {
  const valid = [
    "272MusicRecordsAudioIntelligence.vst3/Contents/Info.plist",
    "272MusicRecordsAudioIntelligence.vst3/Contents/MacOS/272MusicRecordsAudioIntelligence",
  ];
  assert.throws(() => validateArchiveEntryNames([
    ...valid,
    "272MusicRecordsAudioIntelligence.vst3/../../Library/LaunchAgents/evil.plist",
  ]));
  assert.throws(() => validateArchiveEntryNames([
    ...valid,
    "/tmp/evil",
  ]));
  assert.throws(() => validateArchiveEntryNames([
    ...valid,
    "other-file",
  ]));
  assert.throws(() => validateArchiveEntryNames([
    "272MusicRecordsAudioIntelligence.component/Contents/Info.plist",
    "272MusicRecordsAudioIntelligence.component/Contents/MacOS/AIAudioUnit",
  ]));
});
