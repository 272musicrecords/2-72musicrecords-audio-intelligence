# Quality and Validation Strategy

## Core rule
No feature is considered reliable solely because it compiles. Each analysis claim must be tested against known signals and representative music.

## Test layers
1. Unit tests for DSP primitives using analytically known signals.
2. Integration tests for complete analysis pipelines.
3. Regression fixtures with versioned audio and expected metric ranges.
4. Adversarial tests: silence, near-silence, clipping, DC offset, mono, dual-mono, polarity inversion, phase shifts, short files, unusual sample rates and malformed metadata.
5. Beat/vocal tests with controlled masking examples and known source stems.
6. Report-schema tests ensuring every finding includes evidence, limitations and confidence.
7. Host validation in Logic Pro on Apple Silicon: load, playback stability, UI behavior, offline analysis and no audio alteration.

## Required invariants
- Analysis never writes to or modifies the source audio.
- Same input, settings and engine version produce reproducible DSP metrics.
- Missing stems never trigger fabricated source attribution.
- No exact EQ/compressor settings are emitted without a documented basis.
- Invalid or low-confidence results are labeled as such.
- Plugin failure must not corrupt a Logic Pro session or interrupt audio processing.

## Release gates
- Gate A: DSP unit and integration tests pass.
- Gate B: regression suite shows no unexplained metric drift.
- Gate C: beat/vocal findings validated against controlled reference sessions.
- Gate D: AU loads and behaves correctly in Logic Pro on Apple Silicon.
- Gate E: report accuracy reviewed by an experienced audio engineer on representative genres.
- Gate F: security, crash handling and performance review completed.

## Known validation limitation
The connected development environment does not establish access to the user's Mac, Xcode, Logic Pro or audio interface. AU build, signing, installation and real-host validation must be performed on a compatible macOS system and must not be claimed complete until verified.
