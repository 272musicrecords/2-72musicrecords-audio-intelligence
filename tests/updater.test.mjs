import test from "node:test";
import assert from "node:assert/strict";
import {
  compareReleaseVersions,
  parseReleaseVersion,
  validateArchiveEntryNames,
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

test("accepts only a self-contained Audio Unit component archive", () => {
  assert.equal(validateArchiveEntryNames([
    "272MusicRecordsAudioIntelligence.component/",
    "272MusicRecordsAudioIntelligence.component/Contents/",
    "272MusicRecordsAudioIntelligence.component/Contents/Info.plist",
    "272MusicRecordsAudioIntelligence.component/Contents/MacOS/",
    "272MusicRecordsAudioIntelligence.component/Contents/MacOS/AIAudioUnit",
  ]), true);
});

test("rejects path traversal, absolute paths and unexpected files", () => {
  const valid = [
    "272MusicRecordsAudioIntelligence.component/Contents/Info.plist",
    "272MusicRecordsAudioIntelligence.component/Contents/MacOS/AIAudioUnit",
  ];
  assert.throws(() => validateArchiveEntryNames([
    ...valid,
    "272MusicRecordsAudioIntelligence.component/../../Library/LaunchAgents/evil.plist",
  ]));
  assert.throws(() => validateArchiveEntryNames([
    ...valid,
    "/tmp/evil",
  ]));
  assert.throws(() => validateArchiveEntryNames([
    ...valid,
    "other-file",
  ]));
});
