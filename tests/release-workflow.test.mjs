import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("release workflow closes every Python heredoc on its own line", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/release-vst3.yml", import.meta.url), "utf8");
  const lines = workflow.split(/\r?\n/);
  const openings = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /<<'PY'\s*$/.test(line));

  assert.ok(openings.length > 0, "expected Python heredoc blocks in release workflow");
  for (const opening of openings) {
    const closing = lines.findIndex(
      (line, index) => index > opening.index && line.trim() === "PY");
    assert.notEqual(closing, -1,
      `Python heredoc opened on line ${opening.index + 1} has no standalone PY terminator`);
  }
});

test("CI cross-builds macOS ARM64 artifacts on the Intel hosted pool", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(workflow, /os:\\s*\\[ubuntu-latest,\\s*macos-26-intel\\]/);
  assert.match(workflow, /-DCMAKE_OSX_ARCHITECTURES=x86_64;arm64/);
  assert.match(workflow, /-DAIA_PLUGIN_ARCHITECTURE=arm64/);
  assert.match(workflow, /--target-architecture arm64/);
  assert.match(workflow, /lipo "\\$PLUGIN_BINARY" -verify_arch arm64/);
  assert.match(workflow, /lipo "\\$REVIEW_RUNTIME" -verify_arch arm64/);
  assert.doesNotMatch(workflow, /Verify native Apple Silicon runner/);
});
