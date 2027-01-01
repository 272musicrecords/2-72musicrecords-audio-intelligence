"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

function assertSymlinksResolve(root, appRoot) {
  const pending = [root];
  const broken = [];

  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        try {
          const resolved = fs.realpathSync(entryPath);
          const relative = path.relative(appRoot, resolved);
          if (relative.startsWith("..") || path.isAbsolute(relative)) {
            throw new Error(`symlink target escapes the app bundle: ${resolved}`);
          }
        } catch (error) {
          broken.push(`${entryPath} -> ${fs.readlinkSync(entryPath)} (${error.message})`);
        }
      } else if (entry.isDirectory()) {
        pending.push(entryPath);
      }
    }
  }

  if (broken.length > 0) {
    throw new Error(`Packaged PyInstaller runtime contains broken symlinks:\n${broken.join("\n")}`);
  }
}

module.exports = async function verifyMacOSApp(context) {
  if (process.platform !== "darwin") {
    return;
  }

  const appOutDir = context.appOutDir;
  const appBundles = fs.readdirSync(appOutDir).filter((name) => name.endsWith(".app"));
  if (appBundles.length !== 1) {
    throw new Error(`Expected exactly one macOS app bundle in ${appOutDir}; found ${appBundles.length}`);
  }

  const appPath = path.join(appOutDir, appBundles[0]);
  const reviewRuntimeDir = path.join(
    appPath,
    "Contents",
    "Frameworks",
    "aia_review_bridge"
  );
  const reviewExecutable = path.join(reviewRuntimeDir, "aia_review_bridge");
  const runtimeStat = fs.statSync(reviewExecutable);
  if (!runtimeStat.isFile() || runtimeStat.size === 0) {
    throw new Error("The packaged review bridge must be a non-empty standalone executable.");
  }
  fs.accessSync(reviewExecutable, fs.constants.X_OK);
  if (fs.existsSync(path.join(reviewRuntimeDir, "_internal"))) {
    throw new Error("The packaged review bridge contains an unexpected onedir runtime; expected a single-file build.");
  }

  execFileSync("lipo", [reviewExecutable, "-verify_arch", "arm64"], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--strict", "--verbose=2", reviewExecutable], { stdio: "inherit" });
  execFileSync(
    "codesign",
    ["--verify", "--deep", "--strict", "--verbose=2", appPath],
    { stdio: "inherit" }
  );

  const signature = spawnSync("codesign", ["-dv", "--verbose=4", appPath], {
    encoding: "utf8"
  });
  if (signature.error) {
    throw signature.error;
  }
  if (signature.status !== 0) {
    throw new Error(`codesign display failed with exit code ${signature.status}: ${signature.stderr}`);
  }
  const signatureDetails = `${signature.stdout || ""}\\n${signature.stderr || ""}`;
  if (!/Signature=adhoc/i.test(signatureDetails)) {
    throw new Error("The macOS Companion is not ad-hoc signed as expected.");
  }

  console.log("Verified macOS Companion signature and bundled Python runtime.");
};
