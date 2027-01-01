import { execFileSync } from "node:child_process";
import { chmod, cp, mkdir, readdir, rm, stat, readlink, symlink, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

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

function isPathInside(rootPath, candidatePath) {
  const relativePath = relative(rootPath, candidatePath);
  return relativePath === "" ||
    (relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath));
}

async function normalizeRuntimeSymlinks(sourceRoot, stagedRoot, currentPath = stagedRoot) {
  const entries = await readdir(currentPath, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = join(currentPath, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await readlink(entryPath);
      if (isAbsolute(target)) {
        const originalTarget = resolve(target);
        if (!isPathInside(sourceRoot, originalTarget)) {
          throw new Error(`Die Python-Laufzeit enthält einen externen Symlink: ${entryPath} -> ${target}`);
        }
        const stagedTarget = join(stagedRoot, relative(sourceRoot, originalTarget));
        const relativeTarget = relative(dirname(entryPath), stagedTarget) || ".";
        await unlink(entryPath);
        await symlink(relativeTarget, entryPath);
      } else {
        const resolvedTarget = resolve(dirname(entryPath), target);
        if (!isPathInside(stagedRoot, resolvedTarget)) {
          throw new Error(`Die Python-Laufzeit enthält einen Symlink außerhalb des Pakets: ${entryPath} -> ${target}`);
        }
      }

      await stat(entryPath).catch((error) => {
        throw new Error(`Defekter Symlink in der Python-Laufzeit: ${entryPath} (${error.message})`);
      });
    } else if (entry.isDirectory()) {
      await normalizeRuntimeSymlinks(sourceRoot, stagedRoot, entryPath);
    }
  }
}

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
// PyInstaller writes framework symlinks with absolute paths into its build
// directory. Rewrite those links to relative in-bundle links before macOS
// code signing, then fail early on any broken or escaping link.
await normalizeRuntimeSymlinks(resolve(reviewRuntimePath), resolve(stagedReviewRuntime));
await chmod(join(stagedReviewRuntime, reviewExecutableName), 0o755);
console.log("Companion-Ressourcen bereitgestellt:");
console.log(" - " + bundleName);
if (auBundleAvailable) console.log(" - " + auBundleName + " (AUv2 für Logic Pro)");
console.log(" - aia_audio_analyze");
console.log(" - review/aia_review_bridge (gebündelte Python-Laufzeit)");
