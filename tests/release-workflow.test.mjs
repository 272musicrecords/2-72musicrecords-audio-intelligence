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

test("CI builds Universal2 macOS bundles on the Intel hosted pool", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("os: [ubuntu-latest, macos-26-intel]"));
  assert.ok(workflow.includes("-DCMAKE_OSX_ARCHITECTURES=x86_64;arm64"));
  assert.ok(!workflow.includes("-DAIA_PLUGIN_ARCHITECTURE=arm64"));
  assert.ok(workflow.includes("--target-architecture arm64"));
  assert.ok(workflow.includes('lipo "$PLUGIN_BINARY" -verify_arch x86_64 arm64'));
  assert.ok(workflow.includes('lipo "$AU_BINARY" -verify_arch x86_64 arm64'));
  assert.ok(workflow.includes('lipo "$REVIEW_RUNTIME" -verify_arch arm64'));
  assert.ok(workflow.includes("macos-26-intel"));
});
