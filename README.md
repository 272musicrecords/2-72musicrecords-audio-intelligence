# 272MusicRecords Audio Intelligence

Evidence-based analysis for vocal mixing, mastering readiness and beat/vocal integration.

## Product target

- **Primary host:** PreSonus Studio One.
- **Plugin format:** VST3.
- **Current plugin build targets:** macOS and Linux CI builds; Windows packaging and host validation are still pending.
- **Analysis core:** shared C++ DSP library plus the local Companion WAV-analysis and review workflow.
- **Logic Pro / AU:** intentionally not part of the current product target or default build.

## VST3 implementation status

The first native VST3 processor has now been added to the Studio One branch:

- Stereo and mono bus configurations.
- 32-bit and 64-bit floating-point audio processing.
- Transparent pass-through: the plug-in does not intentionally alter incoming audio.
- Sample peak and unweighted RMS measurements for the first two channels.
- Read-only dBFS output parameters for left/right peak and RMS.
- Non-finite samples (NaN/Inf) are passed through unchanged and excluded from the reported measurements.
- The audio callback performs no allocation, locks, file access or network access.
- The official Steinberg VST3 SDK is pinned to a specific commit and fetched by CMake.

**Build verification (1 January 2027):** GitHub Actions run #520 passed on Linux and the macOS Intel runner. Both jobs built and ran the C++ core regression suite, including integrated-loudness reference tests; Python and JavaScript tests passed. The macOS job additionally built and verified the Universal 2 VST3/AUv2 bundles, ARM64 review runtime and Companion DMG; package metadata, ad-hoc signatures and architecture slices passed. The Studio One host test on the target M2 remains outstanding.

This confirms the build and packaging pipeline, **not** a real Studio One host test. The current milestone remains a meter/pass-through effect, not the finished MeterLab-style analyzer.

## Companion and review workflow

The existing Companion implementation remains part of the project:

- Local WAV import and technical analysis.
- Evidence-package builder that forwards measured numeric evidence, including validated integrated LUFS and gating-block counts, plus non-identifying technical metadata. File paths, filenames and raw audio are not sent to the model.
- 101 auditable review contexts: one Chief Senior Audio Engineer, ten department leads and 90 specialist contexts.
- Bounded orchestration, result validation and an execution ledger.
- Actual completion counts are shown; missing inputs, provider failures and incomplete results remain visible.

The 101 roles are review contexts orchestrated through the selected provider, not 101 separate foundation models. A full 101-context sign-off must never be shown unless all required contexts actually return valid results.

## Important limits of the current milestone

- The VST3 meters audio passing through its own plug-in instance and now includes host parameters for the review trigger, captured-audio reset, input role (Full Mix / Vocal Stem / Beat Stem / Instrument Stem), Companion connectivity, review state and completed-context count.
- A dedicated background worker reads the Companion's owner-only descriptor and private Unix-domain socket. It submits measured numeric evidence only; raw DAW audio buffers are never sent to the Companion or model provider.
- The Companion accepts the review request asynchronously, runs its 101-context hierarchy through the selected and authorized provider, and retains per-role status for the Review-Team page. The plugin and bridge still require successful CI and a real Studio One host test before release.
- The VST3 currently exposes host-readable parameters through the host's generic parameter surface; a custom MeterLab-style plug-in editor is not implemented yet.
- Current live VST3 DSP evidence includes per-channel sample peak and unweighted RMS, non-finite sample counts, stereo mid/side RMS and zero-lag L/R correlation, plus a bounded third-octave spectrum calculated from up to eight 16384-sample windows sampled across the playback period. FFT calculation is performed by the review worker rather than the audio callback. Live VST3 LUFS and true peak, loudness range, time-resolved spectrogram, multitrack/stem alignment and mastering readiness are not yet implemented. The WAV analyzer now calculates integrated mono/stereo LUFS with ITU-R BS.1770-6 Annex 1 for 32–48 kHz; higher sample rates are explicitly unavailable until the standard's high-rate low-pass stage is implemented. A sample-rate or bus-topology change starts a new capture period, and each capture keeps the selected audio role associated with its samples.
- The Companion review can start from locally imported WAV files or from the VST3's authenticated live-capture evidence package. The packaged Companion includes its own PyInstaller-based Python runtime for the 101-role orchestration; a separate Python installation is not required on the target Mac. Multi-track DAW session ingestion, synchronized multiple plug-in instances and the final custom MeterLab VST3 editor remain future work.
- A single-file review cannot complete specialists that require missing stems or measurements. Those roles must be recorded as `insufficient_input`; a partial review is not a full 101-context sign-off.
- The current Companion uses a local LM Studio endpoint on 127.0.0.1; it does not use a ChatGPT subscription, OpenAI account or cloud inference API. Audio bytes stay on the Mac and only structured DSP evidence is sent to the local model. Check the selected model's own license before any commercial deployment; model licenses differ.

## Build and test

CMake fetches the pinned Steinberg VST3 SDK and its required submodules automatically. No local SDK installation is required.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DAIA_BUILD_TESTS=ON -DAIA_BUILD_VST3_PLUGIN=ON -DAIA_BUILD_AU_PLUGIN=OFF
cmake --build build --parallel
ctest --test-dir build --output-on-failure
```

The VST3 bundle is generated in the build tree under the SDK's `VST3` package directory. The exact output path differs by platform and build configuration.

## Existing WAV analyzer

The local analyzer supports little-endian RIFF/WAVE PCM (8/16/24/32-bit) and 32-bit IEEE float files, including WAVE_FORMAT_EXTENSIBLE PCM and IEEE-float subtypes, with up to eight channels. It retains separate channels, validates any declared speaker-channel mask and reports both container bit depth and valid signal bit depth. Extensible PCM valid bits are decoded from their left-aligned position within the sample container (for example, 24 valid bits in a 32-bit container); no automatic downmix is performed. The analyzer reports sample peak, unweighted RMS and a 4x oversampled true-peak estimate in dBTP per channel. The true-peak estimate follows the 48-tap, four-phase FIR example in ITU-R BS.1770-6 Annex 2 and reports its oversampled sample rate; non-finite channels are marked unavailable. For exactly two channels it also reports left/right RMS, mid/side RMS, the side-to-mid RMS ratio and mean-centred zero-lag Pearson correlation. These are limited numerical indicators: they are not a perceptual stereo-width score, frequency-dependent phase-coherence measurement, mono-compatibility guarantee or mastering-readiness verdict. Integrated LUFS is calculated separately for mono/stereo 32–48 kHz WAV files; it does not provide momentary/short-term loudness, LRA or a mastering-readiness verdict.

```sh
./build/aia_audio_analyze "/path/to/export.wav"
```

## Quality commitments

1. Never invent measurements, timestamps, plugin capabilities or listening observations.
2. Separate measured DSP facts from inferred conclusions and listening-required judgments.
3. Numeric recommendations must be supported by evidence and validated in listening.
4. A feature is not complete until automated tests and reference-audio validation pass.
5. No release claim until the VST3 bundle is validated and loaded in Studio One on the target operating system.
6. No API credentials, customer audio or private reports in this public repository.

## Analyzer visual direction

The approved visual direction remains the dark, professional MeterLab-inspired 272MusicRecords interface. The existing mockup is a design reference only; displayed readings and charts are illustrative and are not measurements from an actual audio session.

![272MusicRecords Audio Intelligence — Analyzer UI design preview](docs/assets/analyzer-social-preview.svg)

See [Studio One VST3 build guide](docs/VST3_PLUGIN_BUILD.md), [local AI integration](docs/LOCAL_AI_INTEGRATION.md), [UI Design Specification v1](docs/UI_DESIGN_SPEC_V1.md), [DSP Algorithm Notes](docs/DSP_ALGORITHM_NOTES.md), [architecture](docs/ARCHITECTURE.md), [quality strategy](docs/QUALITY_STRATEGY.md), and [90 specialist profiles](docs/EXPERT_REVIEW_ROLES.md).
