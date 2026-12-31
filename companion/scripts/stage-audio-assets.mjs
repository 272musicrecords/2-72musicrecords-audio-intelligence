import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const buildDirectory = join(root, "build");
const stageDirectory = join(buildDirectory, "companion-audio");
const bundleName = "272MusicRecordsAudioIntelligence.vst3";
const analyzerPath = join(buildDirectory, "aia_audio_analyze");

async function findBundles(directory, matches = []) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.name === bundleName && entry.isDirectory()) {
      matches.push(path);
    } else if (entry.isDirectory() && entry.name !== "companion-audio" &&
               entry.name !== "node_modules" && entry.name !== ".git") {
      await findBundles(path, matches);
    }
  }
  return matches;
}

const analyzerStat = await stat(analyzerPath).catch(() => null);
if (!analyzerStat?.isFile()) {
  throw new Error("Der lokale WAV-Analyzer fehlt. CMake-Build wurde nicht vollständig abgeschlossen.");
}
const bundles = await findBundles(buildDirectory);
if (bundles.length !== 1) {
  throw new Error("Es muss genau ein VST3-Bundle vorhanden sein; gefunden: " + bundles.length);
}

if (process.platform === "darwin") {
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", bundles[0]], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundles[0]], { stdio: "inherit" });
}

await rm(stageDirectory, { recursive: true, force: true });
await mkdir(stageDirectory, { recursive: true });
await cp(bundles[0], join(stageDirectory, bundleName), { recursive: true, errorOnExist: true });
await cp(analyzerPath, join(stageDirectory, "aia_audio_analyze"));
console.log("Companion-Audioressourcen bereitgestellt:");
console.log(" - " + bundleName);
console.log(" - aia_audio_analyze");
