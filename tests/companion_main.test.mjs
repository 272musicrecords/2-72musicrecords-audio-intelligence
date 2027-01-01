import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mainPath = resolve(root, "companion/main.mjs");
const mainSource = readFileSync(mainPath, "utf8");
const vst3Source = readFileSync(resolve(root, "src/vst3/AudioIntelligenceVST3.cpp"), "utf8");

test("companion main keeps the node:url pathToFileURL import without a duplicate declaration", () => {
  assert.match(mainSource, /import\s*\{[^}]*\bpathToFileURL\b[^}]*\}\s*from\s*["']node:url["']/s);
  assert.doesNotMatch(mainSource, /^\s*(?:const|let|var)\s+pathToFileURL\b/m);

  const check = spawnSync(process.execPath, ["--check", mainPath], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr || check.error?.message || "main.mjs syntax check failed");
});

test("Electron main does not top-level-await the ready promise", () => {
  assert.match(mainSource, /const appReadyPromise = app\.whenReady\(\);/);
  assert.match(mainSource, /void appReadyPromise\.then\(\s*async \(\) => \{/);
  assert.doesNotMatch(mainSource, /^[\t ]*await[\t ]+appReadyPromise\b/m);
  assert.match(mainSource, /logStartup\("app:ready-handler-entered"/);
  assert.match(mainSource, /await createWindow\(\);/);
  assert.match(mainSource, /logStartup\("window:constructor-start"/);
});

test("Companion validates integrated loudness and WAVE_FORMAT_EXTENSIBLE metadata", () => {
  assert.match(mainSource, /import \{ buildEvidencePackage, validateLoudnessResult \} from "\.\/evidence-package\.mjs"/);
  assert.match(mainSource, /validateLoudnessResult\(report\.loudness, source\)/);
  assert.match(mainSource, /import \{ validateWavMetadata \} from "\.\/wav-metadata\.mjs"/);
  assert.match(mainSource, /validateWavMetadata\(source\)/);
  const packageJson = JSON.parse(readFileSync(resolve(root, "companion/package.json"), "utf8"));
  assert.ok(packageJson.build.files.includes("wav-metadata.mjs"));
});

test("Companion VST3 bridge uses an owner-only short Unix-domain socket directory", () => {
  assert.match(mainSource, /socketDirectory = join\("\/tmp", "272mr-"/);
  assert.match(mainSource, /await mkdir\(socketDirectory, \{ mode: 0o700 \}\)/);
  assert.ok(mainSource.includes('socketPath = join(socketDirectory, "bridge.sock")'));
  assert.match(mainSource, /await rmdir\(socketDirectory\)/);
  assert.match(mainSource, /request\.type === "review"[\s\S]*?startPluginReview\(request\.evidence_package\)/);
  assert.match(mainSource, /async function startPluginReview/);
});


test("VST3 parses Companion status and review acknowledgement inside the JSON result envelope", () => {
  assert.match(mainSource, /\{ id, ok: true, result \}/);
  assert.match(vst3Source, /const std::size_t resultAt = response\.find\("\\\"result\\\""/);
  assert.match(vst3Source, /readJsonBoolField\(response, "reviewBusy", false, resultAt\)/);
  assert.match(vst3Source, /const std::size_t resultAt = accepted\.find\("\\\"result\\\""/);
  assert.match(vst3Source, /readJsonBoolField\(accepted, "accepted", false, resultAt\)/);
});

test("Companion installs the Studio One VST3 and separately seeds the Logic Pro AUv2", () => {
  assert.ok(mainSource.includes("272MusicRecordsAudioIntelligence.vst3"));
  assert.ok(mainSource.includes("272MusicRecordsAudioIntelligence.component"));
  assert.match(mainSource, /build", "companion-audio/);
  assert.match(mainSource, /installBundledAudioUnitIfMissing/);
  assert.match(mainSource, /const audioUnit = await installBundledAudioUnitIfMissing/);
  assert.match(mainSource, /audioUnitStatus: audioUnit\.status/);
  assert.match(mainSource, /Studio One neu starten/);
  assert.match(mainSource, /Logic Pro neu starten/);
  assert.match(mainSource, /AUv2-Installation fehlgeschlagen/);
  assert.match(
    mainSource,
    /installBundledAudioUnitIfMissing[\s\S]*?catch\(\(error\) => \(\{[\s\S]*?\}\)\)[\s\S]*?checkAndInstallPluginUpdate/
  );
});


test("VST3 review bridge streams per-role progress and preserves an honest ledger on abort", () => {
  assert.match(mainSource, /message\.type === "review_progress"/);
  assert.match(mainSource, /function applyReviewProgress\(progress\)/);
  assert.match(mainSource, /async function createPendingReviewSummary\(evidencePackage\)/);
  assert.match(mainSource, /status: "pending"/);
  assert.match(mainSource, /status: "skipped"/);
  assert.match(mainSource, /completion: \{/);
  assert.match(mainSource, /reviewRoles: previousRoles\.map/);
});

test("packaged Companion starts the bundled review runtime and not system Python", () => {
  assert.match(mainSource, /process\.resourcesPath, "review", "aia_review_bridge"/);
  assert.match(mainSource, /app\.isPackaged \? reviewRuntime : \(process\.env\.AIA_PYTHON \|\| "python3"\)/);
  assert.match(mainSource, /AIA_RESOURCE_ROOT: ROOT/);
  assert.match(mainSource, /async function startLocalSocket/);
  assert.match(mainSource, /await new Promise\(\(resolveListen, rejectListen\)/);
});


test("Companion uses the local LM Studio provider and contains no ChatGPT OAuth dependency", () => {
  assert.match(mainSource, /import \{ DEFAULT_BASE_URL, listLocalModels, normalizeLocalAIBaseUrl, requestLocalChatCompletion \} from "\.\/local-ai\.mjs"/);
  assert.match(mainSource, /await refreshLocalAI\(\{ strict: true \}\)/);
  assert.match(mainSource, /currentState\.localAI\.baseUrl/);
  assert.match(mainSource, /handle\("refresh-local-ai"/);
  assert.doesNotMatch(mainSource, /createChatGPT|CHATGPT_USAGE_URL|@siwc\/local|auth\.openai\.com/);
  const packageJson = JSON.parse(readFileSync(resolve(root, "companion/package.json"), "utf8"));
  assert.equal(packageJson.dependencies, undefined);
  assert.ok(packageJson.build.files.includes("local-ai.mjs"));
});
