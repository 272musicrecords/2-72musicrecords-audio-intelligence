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
