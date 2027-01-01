import { execFileSync } from "node:child_process";
import { chmod, cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const buildDirectory = join(root, "build");
const stageDirectory = join(buildDirectory, "companion-audio");
const bundleName = "272MusicRecordsAudioIntelligence.vst3";
const auBundleName = "272MusicRecordsAudioIntelligence.component";
const auBundlePath = join(buildDirectory, auBundleName);
const analyzerPath = join(buildDirectory, "aia_audio_analyze");
const reviewRuntimePath = join(buildDirectory, "pyinstaller", "aia_review_bridge");
const reviewExecutableName = process.platform === "win32" ? "aia_review_bridge.exe" : "aia_review_bridge";
const reviewExecutablePath = join(reviewRuntimePath, reviewExecutableName);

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
const reviewRuntimeStat = await stat(reviewRuntimePath).catch(() => null);
const reviewExecutableStat = await stat(reviewExecutablePath).catch(() => null);
if (!reviewRuntimeStat?.isDirectory() || !reviewExecutableStat?.isFile()) {
  throw new Error("Die eigenständige 101-Rollen-Laufzeit fehlt. Bitte zuerst PyInstaller ausführen.");
}
const bundles = await findBundles(buildDirectory);
if (bundles.length !== 1) {
  throw new Error("Es muss genau ein VST3-Bundle vorhanden sein; gefunden: " + bundles.length);
}

let auBundleAvailable = false;
if (process.platform === "darwin") {
  const auStat = await stat(auBundlePath).catch(() => null);
  if (!auStat?.isDirectory()) {
    throw new Error("Die AUv2-Komponente für Logic Pro fehlt. Bitte CMake mit AIA_BUILD_AU_PLUGIN=ON ausführen.");
  }
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", bundles[0]], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundles[0]], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", auBundlePath], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", auBundlePath], { stdio: "inherit" });
  auBundleAvailable = true;
}

await rm(stageDirectory, { recursive: true, force: true });
await mkdir(stageDirectory, { recursive: true });
await cp(bundles[0], join(stageDirectory, bundleName), { recursive: true, errorOnExist: true });
if (auBundleAvailable) {
  await cp(auBundlePath, join(stageDirectory, auBundleName), { recursive: true, errorOnExist: true });
}
await cp(analyzerPath, join(stageDirectory, "aia_audio_analyze"));
await mkdir(join(stageDirectory, "review"), { recursive: true });
const stagedReviewRuntime = join(stageDirectory, "review", "aia_review_bridge");
await cp(reviewRuntimePath, stagedReviewRuntime, {
  recursive: true,
  errorOnExist: true,
});
await chmod(join(stagedReviewRuntime, reviewExecutableName), 0o755);
console.log("Companion-Ressourcen bereitgestellt:");
console.log(" - " + bundleName);
if (auBundleAvailable) console.log(" - " + auBundleName + " (AUv2 für Logic Pro)");
console.log(" - aia_audio_analyze");
console.log(" - review/aia_review_bridge (gebündelte Python-Laufzeit)");
