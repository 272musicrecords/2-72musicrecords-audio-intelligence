[object Object]
test("Companion VST3 bridge uses an owner-only short Unix-domain socket directory", () => {
  assert.match(mainSource, /socketDirectory = join\("\/tmp", "272mr-"/);
  assert.match(mainSource, /await mkdir\(socketDirectory, \{ mode: 0o700 \}\)/);
  assert.match(mainSource, /socketPath = join\(socketDirectory, "bridge\\.sock"\)/);
  assert.match(mainSource, /await rmdir\(socketDirectory\)/);
  assert.match(mainSource, /request\.type === "review"[\s\S]*?startPluginReview\(request\.evidence_package\)/);
  assert.match(mainSource, /async function startPluginReview/);
});
