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
const COMPONENT = "272MusicRecordsAudioIntelligence.component";
const BUNDLE_ID = "com.272musicrecords.audio-intelligence.au";
const COMPONENTS_DIRECTORY = join(homedir(), "Library", "Audio", "Plug-Ins", "Components");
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

export function validateArchiveEntryNames(entries) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 2000) {
    throw new Error("Das Update-Archiv enthält eine ungültige Dateiliste.");
  }
  const prefix = COMPONENT + "/";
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
  }
  if (!entries.includes(prefix + "Contents/Info.plist") ||
      !entries.includes(prefix + "Contents/MacOS/AIAudioUnit")) {
    throw new Error("Das Update-Archiv ist unvollständig.");
  }
  return true;
}

function readPlistString(plist, key) {
  const match = new RegExp("<key>" + key + "</key>\\s*<string>([^<]+)</string>").exec(plist);
  return match?.[1] ?? null;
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

async function verifyBundle(bundlePath, releaseVersion) {
  const plistPath = join(bundlePath, "Contents", "Info.plist");
  const executablePath = join(bundlePath, "Contents", "MacOS", "AIAudioUnit");
  const plist = await readFile(plistPath, "utf8");
  if (readPlistString(plist, "CFBundleIdentifier") !== BUNDLE_ID ||
      readPlistString(plist, "CFBundleShortVersionString") !== releaseVersion ||
      readPlistString(plist, "CFBundleExecutable") !== "AIAudioUnit") {
    throw new Error("Die Plugin-Metadaten passen nicht zur erwarteten Version.");
  }
  if (!(await pathExists(executablePath))) throw new Error("Die Audio-Unit-Binärdatei fehlt.");
  await execFile("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundlePath], {
    timeout: 30000,
    maxBuffer: 1024 * 1024,
  });
}

async function installBundle(stagedBundle, appDataPath, releaseVersion) {
  await mkdir(COMPONENTS_DIRECTORY, { recursive: true, mode: 0o755 });
  const installPath = join(COMPONENTS_DIRECTORY, COMPONENT);
  const backupDirectory = join(appDataPath, "plugin-backups");
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  const backupPath = join(backupDirectory, "previous-" + releaseVersion + "-" + Date.now() + ".component");
  const hadPrevious = await pathExists(installPath);
  if (hadPrevious) await rename(installPath, backupPath);
  try {
    await rename(stagedBundle, installPath);
  } catch (error) {
    if (hadPrevious) await rename(backupPath, installPath).catch(() => {});
    throw error;
  }
  return { installedPath: installPath, previousVersionRetained: hadPrevious };
}

export async function installBundledPluginIfMissing({
  bundlePath,
  appDataPath,
} = {}) {
  if (process.platform !== "darwin") {
    throw new Error("Die Audio-Unit-Installation ist derzeit nur für macOS verfügbar.");
  }
  if (typeof appDataPath !== "string" || !appDataPath) {
    throw new Error("Lokaler Anwendungsordner fehlt.");
  }

  const installedPath = join(COMPONENTS_DIRECTORY, COMPONENT);
  if (await pathExists(installedPath)) {
    const plist = await readFile(join(installedPath, "Contents", "Info.plist"), "utf8");
    return {
      status: "already_installed",
      installedVersion: readPlistString(plist, "CFBundleShortVersionString") ?? "0.0.0",
    };
  }
  if (typeof bundlePath !== "string" || !bundlePath || !(await pathExists(bundlePath))) {
    return { status: "seed_missing" };
  }

  const plist = await readFile(join(bundlePath, "Contents", "Info.plist"), "utf8");
  const version = readPlistString(plist, "CFBundleShortVersionString");
  if (!parseReleaseVersion(version)) {
    throw new Error("Die mitgelieferte Audio-Unit-Version ist ungültig.");
  }

  await mkdir(COMPONENTS_DIRECTORY, { recursive: true, mode: 0o755 });
  const stagingRoot = await mkdtemp(join(COMPONENTS_DIRECTORY, ".272musicrecords-au-seed-"));
  const stagedBundle = join(stagingRoot, COMPONENT);
  try {
    await cp(bundlePath, stagedBundle, {
      recursive: true,
      errorOnExist: true,
      force: false,
      dereference: false,
    });
    await verifyBundle(stagedBundle, version);
    const install = await installBundle(stagedBundle, appDataPath, version);
    return { status: "installed_bundled", installedVersion: version, ...install };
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
  if (process.platform !== "darwin") throw new Error("Plugin-Updates sind derzeit nur für macOS verfügbar.");
  if (typeof appDataPath !== "string" || !appDataPath) throw new Error("Lokaler Anwendungsordner fehlt.");
  if (arch !== "arm64" && arch !== "x64") throw new Error("Diese Mac-Architektur wird vom Plugin-Update noch nicht unterstützt.");

  const installedPath = join(COMPONENTS_DIRECTORY, COMPONENT);
  if (!(await pathExists(installedPath)) && bundlePath) {
    await installBundledPluginIfMissing({ bundlePath, appDataPath });
  }
  let installedVersion = "0.0.0";
  if (await pathExists(installedPath)) {
    const plist = await readFile(join(installedPath, "Contents", "Info.plist"), "utf8");
    installedVersion = readPlistString(plist, "CFBundleShortVersionString") ?? "0.0.0";
    if (!parseReleaseVersion(installedVersion)) throw new Error("Die installierte Plugin-Version ist ungültig.");
  }

  const release = await fetchLatestRelease(fetchImpl);
  if (!release) return { status: "no_release", installedVersion };
  const latestVersion = release.tag_name.replace(/^v/, "");
  if (compareReleaseVersions(latestVersion, installedVersion) <= 0) {
    return { status: "current", installedVersion, latestVersion };
  }

  const assetName = "272musicrecords-audio-intelligence-macos-" + arch + ".zip";
  const asset = release.assets?.find((item) => item.name === assetName);
  if (!asset || typeof asset.digest !== "string" || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest)) {
    throw new Error("Das GitHub-Release enthält kein Update mit gültigem SHA-256-Prüfwert für diesen Mac.");
  }

  await mkdir(COMPONENTS_DIRECTORY, { recursive: true, mode: 0o755 });
  const stagingRoot = await mkdtemp(join(COMPONENTS_DIRECTORY, ".272musicrecords-au-update-"));
  const archivePath = join(stagingRoot, assetName);
  const extractionPath = join(stagingRoot, "extracted");
  try {
    const actualDigest = await downloadAsset(asset, fetchImpl, archivePath);
    if (actualDigest !== asset.digest.slice("sha256:".length).toLowerCase()) {
      throw new Error("Die Prüfsumme des Plugin-Updates stimmt nicht. Installation wurde abgebrochen.");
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
    const stagedBundle = join(extractionPath, COMPONENT);
    await verifyBundle(stagedBundle, latestVersion);
    const install = await installBundle(stagedBundle, appDataPath, latestVersion);
    return {
      status: "updated",
      installedVersion: latestVersion,
      previousVersion: installedVersion,
      restartRequired: true,
      ...install,
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}
