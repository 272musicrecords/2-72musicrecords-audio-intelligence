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

const validVstEntries = [
  {
    name: "272MusicRecordsAudioIntelligence.vst3/Contents/Info.plist",
    payload: "<plist><dict><key>CFBundleIdentifier</key><string>com.272musicrecords.audio-intelligence.vst3</string></dict></plist>",
    mode: 0x81a4,
  },
  {
    name: "272MusicRecordsAudioIntelligence.vst3/Contents/MacOS/272MusicRecordsAudioIntelligence",
    payload: "test Mach-O payload",
    mode: 0x81ed,
  },
];

// A minimal deterministic ZIP writer used only to test the updater's parser.
// It deliberately creates stored entries, so no external archiver dependency
// or host unzip utility is required in the unit-test environment.
function makeZipArchive(entries) {
  const localRecords = [];
  const centralRecords = [];
  let localOffset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const localName = Buffer.from(entry.localName ?? entry.name, "utf8");
    const flags = 0x0800;
    const method = entry.method ?? 0;
    const payload = Buffer.from(entry.payload ?? "x", "utf8");
    const compressedSize = entry.compressedSize ?? payload.length;
    const uncompressedSize = entry.uncompressedSize ?? payload.length;
    if (!Number.isInteger(compressedSize) || compressedSize < 0 ||
        compressedSize > 0xffffffff ||
        !Number.isInteger(uncompressedSize) || uncompressedSize < 0 ||
        uncompressedSize > 0xffffffff) {
      throw new Error("Invalid ZIP test fixture size");
    }
    const data = Buffer.alloc(compressedSize);
    payload.copy(data, 0, 0, Math.min(payload.length, data.length));

    const local = Buffer.alloc(30 + localName.length + data.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14); // CRC is not evaluated by the metadata parser.
    local.writeUInt32LE(compressedSize, 18);
    local.writeUInt32LE(uncompressedSize, 22);
    local.writeUInt16LE(localName.length, 26);
    local.writeUInt16LE(0, 28);
    localName.copy(local, 30);
    data.copy(local, 30 + localName.length);
    localRecords.push(local);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // Unix creator, ZIP version 2.0.
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(compressedSize, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(((entry.mode ?? 0x81a4) * 0x10000) >>> 0, 38);
    central.writeUInt32LE(localOffset, 42);
    name.copy(central, 46);
    centralRecords.push(central);
    localOffset += local.length;
  }

  const centralDirectory = Buffer.concat(centralRecords);
  const localData = Buffer.concat(localRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localData.length, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([localData, centralDirectory, end]);
}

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
