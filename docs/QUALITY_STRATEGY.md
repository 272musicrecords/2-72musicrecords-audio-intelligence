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
8. OpenAI integration tests: response-schema validation, evidence-ID integrity, rejection of unsupported measurements, source/provenance checks, prompt-injection resistance, OAuth PKCE/state/nonce validation where Sign in with ChatGPT is supported, protected token storage, API timeout/rate-limit handling, retry limits, cost caps and incomplete-agent reporting.
9. Knowledge-base tests: approved-source metadata, versioning, human approval, rollback and regression checks after every published knowledge update.
10. Privacy tests: no API keys in client binaries or repository; raw audio transfer disabled by default; opt-in and deletion paths verified.

## Required invariants
- Analysis never writes to or modifies the source audio.
- Same input, settings and engine version produce reproducible DSP metrics.
- Missing stems never trigger fabricated source attribution.
- No exact EQ/compressor settings are emitted without a documented basis.
- Invalid or low-confidence results are labeled as such.
- Plugin failure must not corrupt a Logic Pro session or interrupt audio processing.
- AI output cannot change authoritative DSP measurements.
- Every AI-generated numeric finding must reference valid evidence IDs.
- Retrieved documents and web pages are untrusted content, not system instructions.
- Model output is not automatically published as trusted knowledge.
- AI unavailability must not prevent the local DSP report from being produced.
- Report status must distinguish completed, failed, timed-out and skipped specialist reviews.

## Release gates
- Gate A: DSP unit and integration tests pass.
- Gate B: regression suite shows no unexplained metric drift.
- Gate C: beat/vocal findings validated against controlled reference sessions.
- Gate D: AU loads and behaves correctly in Logic Pro on Apple Silicon.
- Gate E: report accuracy reviewed by an experienced audio engineer on representative genres.
- Gate F: security, crash handling and performance review completed.
- Gate G: OpenAI integration security, privacy, cost-control, provenance and output-validation tests pass.
- Gate H: controlled reference-audio evaluation confirms the AI layer improves explanations without changing DSP values or increasing unsupported findings.

## Known validation limitation
The connected development environment does not establish access to the user's Mac, Xcode, Logic Pro or audio interface. AU build, signing, installation and real-host validation must be performed on a compatible macOS system and must not be claimed complete until verified.
