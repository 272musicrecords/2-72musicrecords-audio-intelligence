import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const companionMain = resolve(repositoryRoot, "companion", "main.mjs");

test("companion main process passes Node's module syntax check", () => {
  const result = spawnSync(process.execPath, ["--check", companionMain], { encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});
