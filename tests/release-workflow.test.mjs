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

test("ARM64 release bundles use Universal 2 on the Intel runner pool", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/release-vst3.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("cmake_arch: universal2"));
  assert.ok(workflow.includes("runner_arch: x86_64"));
  assert.ok(workflow.includes("runtime_arch: arm64"));
  assert.ok(workflow.includes('verify_archs: "x86_64 arm64"'));
  assert.ok(workflow.includes("TARGET_ARCHS=\"x86_64;arm64\""));
  assert.ok(workflow.includes("os: macos-26-intel"));
  assert.ok(workflow.includes("--target-architecture ${{ matrix.runtime_arch }}"));
  assert.ok(workflow.includes('lipo "$PLUGIN_BINARY" -verify_arch ${{ matrix.verify_archs }}'));
  assert.ok(!workflow.includes("os: macos-26\n"));
  assert.ok(!workflow.includes("-DAIA_PLUGIN_ARCHITECTURE="));
});

test("macOS CI compiles and runs the C++ core regression suite", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("AIA_BUILD_TESTS=ON"));
  assert.ok(workflow.includes("Test C++ core on the build host"));
  assert.ok(!workflow.includes("AIA_BUILD_TESTS=OFF"));
  const cxxStepStart = workflow.indexOf("- name: Test C++ core on the build host");
  const cxxStepEnd = workflow.indexOf("- name: Check Companion JavaScript syntax", cxxStepStart);
  assert.ok(cxxStepStart >= 0 && cxxStepEnd > cxxStepStart);
  const cxxStep = workflow.slice(cxxStepStart, cxxStepEnd);
  assert.match(cxxStep, /run: ctest --test-dir build --output-on-failure/);
  assert.doesNotMatch(cxxStep, /if:/);
});
