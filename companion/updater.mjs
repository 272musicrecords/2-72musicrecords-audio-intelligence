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

const MAX_UNCOMPRESSED_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_ARCHIVE_ENTRY_BYTES = 256 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 500;

function readZipUInt16(buffer, offset) {
  if (offset < 0 || offset + 2 > buffer.length) throw new Error("Das ZIP-Archiv ist abgeschnitten.");
  return buffer.readUInt16LE(offset);
}

function readZipUInt32(buffer, offset) {
  if (offset < 0 || offset + 4 > buffer.length) throw new Error("Das ZIP-Archiv ist abgeschnitten.");
  return buffer.readUInt32LE(offset);
}

function decodeZipName(buffer, flags) {
  if ((flags & 0x0800) !== 0) {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  }
  return buffer.toString("latin1");
}

export function inspectZipArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22 || buffer.length > MAX_ARCHIVE_BYTES) {
    throw new Error("Das Plugin-Update-Archiv hat eine ungültige Größe.");
  }

  const searchStart = Math.max(0, buffer.length - 22 - 65535);
  let eocdOffset = -1;
  for (let offset = buffer.length - 22; offset >= searchStart; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      const commentLength = readZipUInt16(buffer, offset + 20);
      if (offset + 22 + commentLength === buffer.length) {
        eocdOffset = offset;
        break;
      }
    }
  }
  if (eocdOffset < 0) throw new Error("Das ZIP-Archiv besitzt keinen gültigen Abschlussdatensatz.");

  const diskNumber = readZipUInt16(buffer, eocdOffset + 4);
  const centralDirectoryDisk = readZipUInt16(buffer, eocdOffset + 6);
  const entriesOnDisk = readZipUInt16(buffer, eocdOffset + 8);
  const entryCount = readZipUInt16(buffer, eocdOffset + 10);
  const centralDirectorySize = readZipUInt32(buffer, eocdOffset + 12);
  const centralDirectoryOffset = readZipUInt32(buffer, eocdOffset + 16);
  if (diskNumber !== 0 || centralDirectoryDisk !== 0 ||
      entriesOnDisk !== entryCount ||
      entryCount === 0 || entryCount > 2000 ||
      entryCount === 0xffff ||
      centralDirectorySize === 0xffffffff ||
      centralDirectoryOffset === 0xffffffff ||
      centralDirectoryOffset + centralDirectorySize !== eocdOffset) {
    throw new Error("Das ZIP-Archiv verwendet ein nicht unterstütztes oder ungültiges Layout.");
  }

  const entries = [];
  const normalizedNames = new Set();
  const localRanges = [];
  let totalUncompressed = 0;
  let offset = centralDirectoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (readZipUInt32(buffer, offset) !== 0x02014b50) {
      throw new Error("Das ZIP-Zentralverzeichnis ist beschädigt.");
    }
    const madeBy = readZipUInt16(buffer, offset + 4);
    const flags = readZipUInt16(buffer, offset + 8);
    const compressionMethod = readZipUInt16(buffer, offset + 10);
    const compressedSize = readZipUInt32(buffer, offset + 20);
    const uncompressedSize = readZipUInt32(buffer, offset + 24);
    const nameLength = readZipUInt16(buffer, offset + 28);
    const extraLength = readZipUInt16(buffer, offset + 30);
    const commentLength = readZipUInt16(buffer, offset + 32);
    const externalAttributes = readZipUInt32(buffer, offset + 38);
    const localHeaderOffset = readZipUInt32(buffer, offset + 42);
    const headerEnd = offset + 46 + nameLength + extraLength + commentLength;
    if (nameLength === 0 || headerEnd > eocdOffset ||
        compressedSize === 0xffffffff || uncompressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff ||
        (flags & 0x0001) !== 0 ||
        (compressionMethod !== 0 && compressionMethod !== 8)) {
      throw new Error("Das ZIP-Archiv enthält einen ungültigen oder verschlüsselten Eintrag.");
    }

    const nameBytes = buffer.subarray(offset + 46, offset + 46 + nameLength);
    const name = decodeZipName(nameBytes, flags);
    if (!name || name.includes("\0") || name.includes("\\")) {
      throw new Error("Das ZIP-Archiv enthält einen ungültigen Dateinamen.");
    }
    const normalizedName = name.normalize("NFC").replace(/\/+$/, "").toLowerCase();
    if (!normalizedName || normalizedNames.has(normalizedName)) {
      throw new Error("Das ZIP-Archiv enthält doppelte oder kollidierende Dateinamen.");
    }
    const pathParts = name.split("/");
    if (pathParts.some((part, partIndex) =>
      part === "." || part === ".." ||
      (part === "" && partIndex !== pathParts.length - 1))) {
      throw new Error("Das ZIP-Archiv enthält einen mehrdeutigen oder ungültigen Pfad.");
    }
    normalizedNames.add(normalizedName);

    const creatorOs = madeBy >>> 8;
    const unixMode = externalAttributes >>> 16;
    const unixType = unixMode & 0xf000;
    const isDirectory = name.endsWith("/");
    if (creatorOs === 3 && unixType !== 0 &&
        unixType !== 0x8000 && unixType !== 0x4000) {
      throw new Error("Das ZIP-Archiv enthält einen symbolischen Link oder einen Spezialdateityp.");
    }
    if (creatorOs === 3 && ((isDirectory && unixType === 0x8000) ||
        (!isDirectory && unixType === 0x4000))) {
      throw new Error("Der ZIP-Dateityp stimmt nicht mit dem Dateinamen überein.");
    }

    if (uncompressedSize > MAX_ARCHIVE_ENTRY_BYTES) {
      throw new Error("Ein Plugin-Archiv-Eintrag überschreitet das Größenlimit.");
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_ARCHIVE_BYTES) {
      throw new Error("Das entpackte Plugin-Archiv überschreitet das Größenlimit.");
    }
    if (uncompressedSize > 0 &&
        (compressedSize === 0 || uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO)) {
      throw new Error("Das Plugin-Archiv enthält ein unzulässiges Kompressionsverhältnis.");
    }

    if (readZipUInt32(buffer, localHeaderOffset) !== 0x04034b50) {
      throw new Error("Ein ZIP-Lokaleintrag besitzt einen ungültigen Header.");
    }
    const localFlags = readZipUInt16(buffer, localHeaderOffset + 6);
    const localMethod = readZipUInt16(buffer, localHeaderOffset + 8);
    const localNameLength = readZipUInt16(buffer, localHeaderOffset + 26);
    const localExtraLength = readZipUInt16(buffer, localHeaderOffset + 28);
    const localNameStart = localHeaderOffset + 30;
    const localDataStart = localNameStart + localNameLength + localExtraLength;
    if ((localFlags & 0x0001) !== 0 || localFlags !== flags || localMethod !== compressionMethod ||
        localNameLength !== nameLength ||
        decodeZipName(buffer.subarray(localNameStart, localNameStart + localNameLength), localFlags) !== name ||
        localDataStart + compressedSize > centralDirectoryOffset) {
      throw new Error("Der lokale ZIP-Eintrag stimmt nicht mit dem Zentralverzeichnis überein.");
    }

    entries.push(name);
    localRanges.push([localHeaderOffset, localDataStart + compressedSize]);
    offset = headerEnd;
  }

  localRanges.sort((left, right) => left[0] - right[0]);
  for (let index = 1; index < localRanges.length; index += 1) {
    if (localRanges[index][0] < localRanges[index - 1][1]) {
      throw new Error("Das ZIP-Archiv enthält überlappende lokale Dateieinträge.");
    }
  }

  if (offset !== centralDirectoryOffset + centralDirectorySize) {
    throw new Error("Das ZIP-Zentralverzeichnis enthält unerwartete Zusatzdaten.");
  }
  return entries;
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
    if (parts.some((part, index) =>
      part === "." || part === ".." ||
      (part === "" && index !== parts.length - 1))) {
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
  // Inspect the ZIP central directory before extraction. Reject symlinks,
  // duplicate names, unsupported compression, encrypted entries and zip bombs.
  validateArchiveEntryNames(inspectZipArchive(bytes));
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
