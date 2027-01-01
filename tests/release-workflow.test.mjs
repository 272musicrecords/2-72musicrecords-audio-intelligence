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
