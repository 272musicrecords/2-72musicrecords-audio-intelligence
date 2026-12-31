import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mainPath = resolve(root, "companion/main.mjs");
const mainSource = readFileSync(mainPath, "utf8");

test("companion main keeps the node:url pathToFileURL import without a duplicate declaration", () => {
  assert.match(mainSource, /import\s*\{[^}]*\bpathToFileURL\b[^}]*\}\s*from\s*["']node:url["']/s);
  assert.doesNotMatch(mainSource, /^\s*(?:const|let|var)\s+pathToFileURL\b/m);

  const check = spawnSync(process.execPath, ["--check", mainPath], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr || check.error?.message || "main.mjs syntax check failed");
});

test("Companion installs and updates the Studio One VST3 bundle instead of the legacy AU", () => {
  assert.match(mainSource, /272MusicRecordsAudioIntelligence\\.vst3/);
  assert.match(mainSource, /build", "companion-audio/);
  assert.match(mainSource, /Studio One neu starten/);
  assert.doesNotMatch(mainSource, /272MusicRecordsAudioIntelligence\\.component/);
  assert.doesNotMatch(mainSource, /Logic Pro/);
});

test("Companion build metadata packages the VST3 bundle and matching WAV analyzer", () => {
  const packageJson = JSON.parse(readFileSync(resolve(root, "companion/package.json"), "utf8"));
  assert.match(packageJson.scripts["build:audio"], /AIA_BUILD_VST3_PLUGIN=ON/);
  assert.match(packageJson.scripts["build:audio"], /AIA_BUILD_AU_PLUGIN=OFF/);
  assert.ok(packageJson.build.extraResources.some((item) => item.to.endsWith(".vst3")));
  assert.ok(packageJson.build.extraResources.some((item) => item.to === "audio/aia_audio_analyze"));
  assert.ok(!JSON.stringify(packageJson).includes(".component"));
});
