import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

const execFile = promisify(execFileCallback);
const OWNER = "272musicrecords";
const REPOSITORY = "2-72musicrecords-audio-intelligence";
const VST3_BUNDLE = "272MusicRecordsAudioIntelligence.vst3";
const AU_BUNDLE = "272MusicRecordsAudioIntelligence.component";
const BUNDLE_ID = "com.272musicrecords.audio-intelligence.vst3";
const AU_BUNDLE_ID = "com.272musicrecords.audio-intelligence.au";
const VST3_DIRECTORY = join(homedir(), "Library", "Audio", "Plug-Ins", "VST3");
const AU_DIRECTORY = join(homedir(), "Library", "Audio", "Plug-Ins", "Components");
const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024;

export function parseReleaseVersion(value) {
  if (typeof value !== "string") return null;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  return match ? match.slice(1).map(Number) : null;
}

export function compareReleaseVersions(left, right) {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) throw new Error("Ungültiges Plugin-Versionsformat.");
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

export function pluginAssetName(arch) {
  if (arch !== "arm64" && arch !== "x64") {
    throw new Error("Diese Mac-Architektur wird vom Plugin-Update noch nicht unterstützt.");
  }
  return "272musicrecords-audio-intelligence-vst3-macos-" + arch + ".zip";
}

export function validateArchiveEntryNames(entries) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 2000) {
    throw new Error("Das Update-Archiv enthält eine ungültige Dateiliste.");
  }
  const prefix = VST3_BUNDLE + "/";
  let hasInfo = false;
  let hasExecutable = false;
  for (const entry of entries) {
    if (typeof entry !== "string" || !entry || entry.includes("\\") || entry.startsWith("/")) {
      throw new Error("Das Update-Archiv enthält einen unzulässigen Pfad.");
    }
    const parts = entry.split("/");
    if (parts.some((part) => part === "." || part === "..")) {
      throw new Error("Das Update-Archiv enthält einen Pfad außerhalb des Plugin-Ordners.");
    }
    if (!entry.startsWith(prefix)) {
      throw new Error("Das Update-Archiv enthält unerwartete Dateien.");
    }
    if (entry === prefix + "Contents/Info.plist") hasInfo = true;
    if (/^272MusicRecordsAudioIntelligence\.vst3\/Contents\/MacOS\/[^/]+$/.test(entry)) {
      hasExecutable = true;
    }
  }
  if (!hasInfo || !hasExecutable) {
    throw new Error("Das VST3-Update-Archiv enthält keine vollständige Plugin-Bundle-Struktur.");
  }
  return true;
}

function readPlistString(plist, key) {
  const match = new RegExp("<key>" + key + "</key>\\s*<string>([^<]+)</string>").exec(plist);
  return match?.[1] ?? null;
}

function readBundleVersion(plist) {
  return readPlistString(plist, "CFBundleShortVersionString") ??
    readPlistString(plist, "CFBundleVersion");
}

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function fetchLatestRelease(fetchImpl) {
  const url = "https://api.github.com/repos/" + OWNER + "/" + REPOSITORY + "/releases/latest";
  const response = await fetchImpl(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "272MusicRecords-Audio-Intelligence-Updater",
    },
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("GitHub-Release konnte nicht geprüft werden (HTTP " + response.status + ").");
  const release = await response.json();
  if (release.draft || release.prerelease || typeof release.tag_name !== "string" ||
      !parseReleaseVersion(release.tag_name)) {
    throw new Error("Das neueste GitHub-Release hat kein gültiges stabiles Plugin-Format.");
  }
  return release;
}

async function downloadAsset(asset, fetchImpl, destination) {
  if (!asset || typeof asset.browser_download_url !== "string" ||
      !asset.browser_download_url.startsWith("https://github.com/")) {
    throw new Error("Das GitHub-Release enthält kein gültiges Download-Ziel.");
  }
  const response = await fetchImpl(asset.browser_download_url, {
    headers: { "User-Agent": "272MusicRecords-Audio-Intelligence-Updater" },
    redirect: "follow",
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error("Plugin-Update konnte nicht geladen werden (HTTP " + response.status + ").");
  const declaredSize = Number(response.headers.get("content-length") || 0);
  if (declaredSize > MAX_ARCHIVE_BYTES) throw new Error("Das Plugin-Update überschreitet das Downloadlimit.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_ARCHIVE_BYTES) {
    throw new Error("Das Plugin-Update hat eine ungültige Dateigröße.");
  }
  await writeFile(destination, bytes, { mode: 0o600, flag: "wx" });
  return createHash("sha256").update(bytes).digest("hex");
}

export function validateVst3BundleMetadata(plist, expectedVersion = null) {
  if (typeof plist !== "string" || plist.length > 1024 * 1024) {
    throw new Error("Die VST3-Metadaten sind ungültig.");
  }
  const identifier = readPlistString(plist, "CFBundleIdentifier");
  const executableName = readPlistString(plist, "CFBundleExecutable");
  const version = readBundleVersion(plist);
  if (identifier !== BUNDLE_ID ||
      !parseReleaseVersion(version) ||
      (expectedVersion !== null && version !== expectedVersion) ||
      !executableName ||
      executableName.includes("/") ||
      executableName === "." ||
      executableName === "..") {
    throw new Error("Die VST3-Metadaten passen nicht zur erwarteten Version.");
  }
  return { identifier, executableName, version };
}

async function verifyBundle(bundlePath, releaseVersion) {
  const plistPath = join(bundlePath, "Contents", "Info.plist");
  const plist = await readFile(plistPath, "utf8");
  const metadata = validateVst3BundleMetadata(plist, releaseVersion);
  const executablePath = join(bundlePath, "Contents", "MacOS", metadata.executableName);
  if (!(await pathExists(executablePath))) throw new Error("Die VST3-Plugin-Binärdatei fehlt.");
  const executableStat = await stat(executablePath);
  if (!executableStat.isFile() || executableStat.size === 0) {
    throw new Error("Die VST3-Plugin-Binärdatei ist ungültig.");
  }
  await execFile("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundlePath], {
    timeout: 30000,
    maxBuffer: 1024 * 1024,
  });
  return metadata;
}

async function installBundledPluginIfMissing({ bundlePath, appDataPath } = {}) {
  if (process.platform !== "darwin") {
    throw new Error("Die VST3-Installation ist derzeit nur für macOS verfügbar.");
  }
  if (typeof appDataPath !== "string" || !appDataPath) {
    throw new Error("Lokaler Anwendungsordner fehlt.");
  }

  const installedPath = join(VST3_DIRECTORY, VST3_BUNDLE);
  const installed = await pathExists(installedPath)
    ? await verifyBundle(installedPath, readBundleVersion(
        await readFile(join(installedPath, "Contents", "Info.plist"), "utf8")
      ))
    : null;

  if (typeof bundlePath !== "string" || !bundlePath || !(await pathExists(bundlePath))) {
    return installed
      ? { status: "already_installed", installedVersion: installed.version }
      : { status: "seed_missing" };
  }

  const bundledPlist = await readFile(join(bundlePath, "Contents", "Info.plist"), "utf8");
  const bundledVersion = validateVst3BundleMetadata(bundledPlist).version;
  const bundled = await verifyBundle(bundlePath, bundledVersion);
  if (installed && compareReleaseVersions(bundled.version, installed.version) <= 0) {
    return { status: "already_installed", installedVersion: installed.version };
  }

  await mkdir(VST3_DIRECTORY, { recursive: true, mode: 0o755 });
  const backupDirectory = join(appDataPath, "plugin-backups");
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  const stagingRoot = await mkdtemp(join(VST3_DIRECTORY, ".272musicrecords-vst3-seed-"));
  const stagedBundle = join(stagingRoot, VST3_BUNDLE);
  const backupPath = join(
    backupDirectory,
    "previous-vst3-" + (installed?.version ?? "none") + "-" + Date.now() + ".vst3"
  );
  try {
    await cp(bundlePath, stagedBundle, {
      recursive: true,
      errorOnExist: true,
      force: false,
      dereference: false,
    });
    await verifyBundle(stagedBundle, bundled.version);
    if (installed) await rename(installedPath, backupPath);
    try {
      await rename(stagedBundle, installedPath);
    } catch (error) {
      if (installed) await rename(backupPath, installedPath).catch(() => {});
      throw error;
    }
    return {
      status: installed ? "updated_bundled" : "installed_bundled",
      installedVersion: bundled.version,
      previousVersion: installed?.version ?? null,
      installedPath,
      previousVersionRetained: Boolean(installed),
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

async function installBundle(stagedBundle, appDataPath, releaseVersion) {
  const installedPath = join(VST3_DIRECTORY, VST3_BUNDLE);
  const previousPlist = await readFile(join(installedPath, "Contents", "Info.plist"), "utf8").catch(() => "");
  const previousVersion = readBundleVersion(previousPlist);
  const previousExists = await pathExists(installedPath);
  const backupDirectory = join(appDataPath, "plugin-backups");
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  const backupPath = join(
    backupDirectory,
    "previous-vst3-" + (previousVersion ?? "unknown") + "-" + Date.now() + ".vst3"
  );

  await verifyBundle(stagedBundle, releaseVersion);
  if (previousExists) await rename(installedPath, backupPath);
  try {
    await rename(stagedBundle, installedPath);
  } catch (error) {
    if (previousExists) await rename(backupPath, installedPath).catch(() => {});
    throw error;
  }
  return {
    installedPath,
    previousVersionRetained: previousExists,
    backupPath: previousExists ? backupPath : null,
  };
}

export function validateAudioUnitBundleMetadata(plist) {
  if (typeof plist !== "string" || plist.length > 1024 * 1024) {
    throw new Error("Die AUv2-Metadaten sind ungültig.");
  }
  const identifier = readPlistString(plist, "CFBundleIdentifier");
  const executableName = readPlistString(plist, "CFBundleExecutable");
  const version = readBundleVersion(plist);
  if (identifier !== AU_BUNDLE_ID ||
      !parseReleaseVersion(version) ||
      !executableName ||
      executableName.includes("/") ||
      executableName === "." ||
      executableName === "..") {
    throw new Error("Die AUv2-Metadaten passen nicht zur erwarteten Komponente.");
  }
  return { identifier, executableName, version };
}

async function verifyAudioUnitBundle(bundlePath) {
  const plist = await readFile(join(bundlePath, "Contents", "Info.plist"), "utf8");
  const metadata = validateAudioUnitBundleMetadata(plist);
  const executablePath = join(bundlePath, "Contents", "MacOS", metadata.executableName);
  if (!(await pathExists(executablePath))) throw new Error("Die AUv2-Plugin-Binärdatei fehlt.");
  const executableStat = await stat(executablePath);
  if (!executableStat.isFile() || executableStat.size === 0) {
    throw new Error("Die AUv2-Plugin-Binärdatei ist ungültig.");
  }
  await execFile("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundlePath], {
    timeout: 30000,
    maxBuffer: 1024 * 1024,
  });
  return metadata;
}

export async function installBundledAudioUnitIfMissing({
  bundlePath,
  appDataPath,
} = {}) {
  if (process.platform !== "darwin") {
    throw new Error("Die AUv2-Installation ist derzeit nur für macOS verfügbar.");
  }
  if (typeof appDataPath !== "string" || !appDataPath) {
    throw new Error("Lokaler Anwendungsordner fehlt.");
  }

  const installedPath = join(AU_DIRECTORY, AU_BUNDLE);
  const installed = await pathExists(installedPath)
    ? await verifyAudioUnitBundle(installedPath)
    : null;
  if (typeof bundlePath !== "string" || !bundlePath || !(await pathExists(bundlePath))) {
    return installed
      ? { status: "already_installed", installedVersion: installed.version }
      : { status: "seed_missing" };
  }

  const bundled = await verifyAudioUnitBundle(bundlePath);
  if (installed && compareReleaseVersions(bundled.version, installed.version) <= 0) {
    return { status: "already_installed", installedVersion: installed.version };
  }

  await mkdir(AU_DIRECTORY, { recursive: true, mode: 0o755 });
  const backupDirectory = join(appDataPath, "plugin-backups");
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  const stagingRoot = await mkdtemp(join(AU_DIRECTORY, ".272musicrecords-au-seed-"));
  const stagedBundle = join(stagingRoot, AU_BUNDLE);
  const backupPath = join(
    backupDirectory,
    "previous-auv2-" + (installed?.version ?? "none") + "-" + Date.now() + ".component"
  );
  try {
    await cp(bundlePath, stagedBundle, {
      recursive: true,
      errorOnExist: true,
      force: false,
      dereference: false,
    });
    await verifyAudioUnitBundle(stagedBundle);
    if (installed) await rename(installedPath, backupPath);
    try {
      await rename(stagedBundle, installedPath);
    } catch (error) {
      if (installed) await rename(backupPath, installedPath).catch(() => {});
      throw error;
    }
    return {
      status: installed ? "updated_bundled" : "installed_bundled",
      installedVersion: bundled.version,
      previousVersion: installed?.version ?? null,
      installedPath,
      previousVersionRetained: Boolean(installed),
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

export async function checkAndInstallPluginUpdate({
  appDataPath,
  bundlePath,
  arch = process.arch,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (process.platform !== "darwin") throw new Error("VST3-Updates sind derzeit nur für macOS verfügbar.");
  if (typeof appDataPath !== "string" || !appDataPath) throw new Error("Lokaler Anwendungsordner fehlt.");

  const assetName = pluginAssetName(arch);
  const installedPath = join(VST3_DIRECTORY, VST3_BUNDLE);
  const bundledSeed = bundlePath
    ? await installBundledPluginIfMissing({ bundlePath, appDataPath })
    : { status: "seed_missing" };
  const bundledInstalled = bundledSeed.status === "installed_bundled";
  const bundledUpdated = bundledSeed.status === "updated_bundled";
  let installedVersion = "0.0.0";
  if (await pathExists(installedPath)) {
    const plist = await readFile(join(installedPath, "Contents", "Info.plist"), "utf8");
    installedVersion = readBundleVersion(plist) ?? "0.0.0";
    if (!parseReleaseVersion(installedVersion)) throw new Error("Die installierte VST3-Version ist ungültig.");
  }

  const release = await fetchLatestRelease(fetchImpl);
  if (!release) return { status: "no_release", installedVersion, bundledInstalled, bundledUpdated };
  const latestVersion = release.tag_name.replace(/^v/, "");
  if (compareReleaseVersions(latestVersion, installedVersion) <= 0) {
    return { status: "current", installedVersion, latestVersion, bundledInstalled, bundledUpdated };
  }

  const asset = release.assets?.find((item) => item.name === assetName);
  if (!asset || typeof asset.digest !== "string" || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest)) {
    throw new Error("Das GitHub-Release enthält kein VST3-Update mit gültigem SHA-256-Prüfwert für diesen Mac.");
  }

  await mkdir(VST3_DIRECTORY, { recursive: true, mode: 0o755 });
  const stagingRoot = await mkdtemp(join(VST3_DIRECTORY, ".272musicrecords-vst3-update-"));
  const archivePath = join(stagingRoot, assetName);
  const extractionPath = join(stagingRoot, "extracted");
  try {
    const actualDigest = await downloadAsset(asset, fetchImpl, archivePath);
    if (actualDigest !== asset.digest.slice("sha256:".length).toLowerCase()) {
      throw new Error("Die Prüfsumme des VST3-Updates stimmt nicht. Installation wurde abgebrochen.");
    }
    await mkdir(extractionPath, { mode: 0o700 });
    const listing = await execFile("/usr/bin/unzip", ["-Z1", archivePath], {
      timeout: 30000,
      maxBuffer: 2 * 1024 * 1024,
    });
    validateArchiveEntryNames(listing.stdout.trim().split(/\r?\n/));
    await execFile("/usr/bin/unzip", ["-q", archivePath, "-d", extractionPath], {
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const stagedBundle = join(extractionPath, VST3_BUNDLE);
    await verifyBundle(stagedBundle, latestVersion);
    const install = await installBundle(stagedBundle, appDataPath, latestVersion);
    return {
      status: "updated",
      installedVersion: latestVersion,
      bundledInstalled,
      bundledUpdated,
      previousVersion: installedVersion,
      restartRequired: true,
      ...install,
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}
