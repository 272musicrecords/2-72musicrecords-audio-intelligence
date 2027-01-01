# Studio One VST3 build and installation

## Product target

The primary target is a **VST3 effect for Studio One on macOS Apple Silicon**. The macOS CI builds a **Universal 2 VST3 bundle** containing both `x86_64` and `arm64` slices; Studio One on the M2 uses its native ARM64 slice. The Companion DMG and bundled Python review runtime are packaged for `arm64`. A separate **Universal 2 AUv2 meter-only component** is also built for Logic Pro; it is deliberately not presented as having the VST3 review feature set.

## Build and test

The official Steinberg VST3 SDK is fetched at the immutable revision pinned in `CMakeLists.txt`.

For a native Apple Silicon development build:

```sh
cmake -S . -B build \
  -DCMAKE_BUILD_TYPE=Release \
  -DAIA_BUILD_TESTS=ON \
  -DAIA_BUILD_VST3_PLUGIN=ON \
  -DAIA_BUILD_AU_PLUGIN=ON \
  -DCMAKE_OSX_ARCHITECTURES=arm64

cmake --build build --parallel
ctest --test-dir build --output-on-failure
node companion/scripts/stage-audio-assets.mjs
```

The build produces `272MusicRecordsAudioIntelligence.vst3` below the build tree. The Companion build also creates a private Python virtual environment, installs PyInstaller and the schema-validation dependency, and produces a standalone `aia_review_bridge` runtime. The staging script copies the VST3, WAV analyzer and complete Python runtime into `build/companion-audio`. The packaged app therefore does not depend on a system Python installation.

Both the CI and release workflows use the GitHub-hosted `macos-26-intel` runner, avoiding the capacity-constrained standard ARM64 pool. The VST3 post-build step runs Steinberg's `moduleinfotool` in-process, so the ARM64 distribution is built as Universal 2 (`x86_64` + `arm64`) and can be inspected on the Intel runner. The VST3, AUv2 and analyzer binaries are checked for both slices. The Companion DMG and PyInstaller review runtime remain ARM64-only for the M2. A separate x64 release is built natively on the Intel runner. The resulting package still requires a real Studio One host test on the target M2.

The macOS build signs the VST3 bundle ad hoc and verifies the signature. This is not a Developer ID signature and does not provide Apple notarization. A publicly distributed, notarized macOS application would require a separate Apple signing/distribution setup.

## Companion application

From the `companion` directory:

```sh
npm install --no-audit --no-fund
npm run build:audio
npm run dist:mac
```

The build script compiles the VST3 and WAV analyzer, bundles the Python 101-role review runtime with PyInstaller, and stages all resources before Electron packaging.

The generated DMG contains the Companion resources, the matching VST3 seed bundle and the separate AUv2 component. On first startup, the Companion installs the VST3 to:

`~/Library/Audio/Plug-Ins/VST3/272MusicRecordsAudioIntelligence.vst3`

It also installs the AUv2 component to:

`~/Library/Audio/Plug-Ins/Components/272MusicRecordsAudioIntelligence.component`

Restart Studio One after VST3 installation and restart Logic Pro after AUv2 installation so each host rescans its plugin format.

### Logic Pro AUv2 scope

The AUv2 component is an early, transparent pass-through meter for Logic Pro. It exposes per-channel sample peak and unweighted RMS values. It does **not** yet connect to the Companion's authenticated review bridge and does not provide the 101-role review, 1/3-octave spectrum or the VST3's live review controls. Those features remain in the VST3/Companion path. The AUv2 bundle is installed and version-checked from the Companion seed. A newer Companion DMG can replace an older AUv2 component atomically; the previous component is retained in the local plugin-backups folder for rollback. The standalone GitHub VST3 updater still updates only the VST3 bundle.

The updater checks the latest stable GitHub Release, selects the package matching the running Mac architecture, verifies the GitHub SHA-256 digest and code signature, and stages the update with rollback to the previous bundle if replacement fails. Studio One must be restarted before it loads an updated plugin.

## Companion connection and 101-role review

The plugin exposes the following parameters through the host's generic parameter surface:

- **Start 101-role review** — sends the captured measurement package to the Companion.
- **Reset captured audio** — clears the current capture before the next audio block is accumulated.
- **Audio role** — select 0 = Full Mix, 1 = Vocal Stem, 2 = Beat Stem, or 3 = Instrument Stem.
- **Companion Connected** — local Companion connection state.
- **101 Review State** — 0 = idle, 1 = running, 2 = partial, 3 = completed, 4 = failed/unavailable.
- **Review Contexts Completed** — count from 0 to 101.

Audio-thread code performs pass-through and atomic metric accumulation only. A dedicated worker reads the Companion descriptor and communicates over an owner-only local Unix-domain socket. It sends a structured evidence package containing numeric measurements and technical metadata; it never sends raw audio buffers.

The Companion executes the review hierarchy on demand through the selected and authorized provider: 90 specialist contexts, ten department leads and one Chief Senior Audio Engineer. These are separately scoped review contexts, not 101 independent foundation models. Each result is tracked individually; missing evidence remains `insufficient_input`, and failed or timed-out calls do not count as complete.

The live VST3 evidence includes sample peak, unweighted RMS, non-finite sample counts, sample rate and channel count, stereo mid/side RMS and mean-centred left/right correlation, plus a bounded third-octave spectrum. Spectrum capture stores up to eight 16384-sample windows selected across the full playback period; the FFT runs on the background worker when review is requested. Only numeric results and technical metadata are sent to the Companion. The plugin does not yet provide LUFS, oversampled true peak, time-resolved spectrogram, multitrack/stem alignment, a custom MeterLab editor or unconditional mastering-readiness sign-off. One live capture cannot satisfy roles that require missing stems or unavailable evidence.

A capture is tied to one sample rate, bus channel topology and selected input role. A sample-rate change, mono/stereo topology change or explicit reset clears the accumulated measurements before the next block. Role parameter changes are staged for the next capture, so the existing capture remains labelled with the role under which it was recorded.

## Studio One validation checklist

Before calling a release complete, verify on the target Mac:

1. Studio One discovers the VST3 from the user VST3 directory.
2. Mono and stereo playback remain transparent, with no dropouts or audio-thread stalls.
3. Peak and RMS parameters follow the incoming audio.
4. The Companion connection changes from disconnected to connected while the Companion is running.
5. The review trigger submits one request; a repeated trigger does not create duplicate concurrent reviews.
6. The Companion's Review-Team page shows actual role outcomes and the VST3 reports the returned progress.
7. Closing the Companion removes the descriptor/socket; reopening it restores the connection.
8. The update installer validates and replaces the plugin, retaining a rollback copy.

A passing CI build is not a substitute for loading the actual plugin in Studio One on the target Mac.


## Update boundaries

The in-app updater currently installs the VST3 bundle only. A new GitHub release also contains architecture-specific Companion DMGs, including the bundled 101-role runtime. Updating the Companion and its review logic requires downloading and replacing the Companion DMG manually; the application does not yet self-update. The plugin updater does not replace the Companion's Python runtime, role prompts or review orchestrator.

The DMG and VST3 bundle are currently ad-hoc signed in CI and are not notarized with an Apple Developer ID certificate. This is a private test build, not a fully signed public macOS distribution.