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
7. Host validation in Studio One on macOS and Windows: load, playback stability, UI behavior, offline analysis and no audio alteration.
8. Sign in with local model tests: model endpoint PKCE/state/nonce/callback validation, stable opaque host ID, granted-scope verification, token refresh/revocation and macOS-protected credential storage.
9. Local IPC tests: verify descriptor ownership and permissions, private socket-directory permissions, token rejection, request-size/time limits, asynchronous acceptance, and the guarantee that the audio callback never waits on socket or AI work. The current branch contains the bridge; end-to-end IPC and host stress tests remain release gates.
10. AI output tests: response-schema validation, evidence-ID integrity, rejection of unsupported measurements, source/provenance checks, prompt-injection resistance, timeout/retry handling, bounded concurrency across 90 specialists, ten department-lead reviews, Chief consolidation and per-role incomplete-review reporting.
11. Knowledge-base tests: approved-source metadata, local indexing, versioning, user approval, rollback and regression checks after every published knowledge update.
12. Privacy tests: no credentials in plugin UI/logs/presets/repository; raw audio transfer disabled; disconnect removes local tokens; no silent API billing fallback.

## Required invariants
- Analysis never writes to or modifies the source audio.
- Same input, settings and engine version produce reproducible DSP metrics.
- Missing stems never trigger fabricated source attribution.
- No exact EQ/compressor settings are emitted without a documented basis.
- Invalid or low-confidence results are labeled as such.
- Plugin failure must not corrupt a Studio One session or interrupt audio processing.
- AI output cannot change authoritative DSP measurements.
- Every AI-generated numeric finding must reference valid evidence IDs.
- Retrieved documents and web pages are untrusted content, not system instructions.
- Model output is not automatically published as trusted knowledge.
- AI unavailability must not prevent the local DSP report from being produced.
- Report status must distinguish completed, failed, timed-out, skipped and insufficient-input states for each of the 101 review contexts.
- Department leads must preserve traceability from each specialist result to the domain summary; the Chief must preserve traceability from the ten domain summaries to the final report.
- No 101-role sign-off may be shown unless all required role and leadership reviews have completed.
- The product's Sign in with local model DevKit usage remains within the documented noncommercial license.

## Release gates
- Gate A: DSP unit and integration tests pass.
- Gate B: regression suite shows no unexplained metric drift.
- Gate C: beat/vocal findings validated against controlled reference sessions.
- Gate D: VST3 loads and behaves correctly in Studio One on the target operating systems.
- Gate E: report accuracy reviewed on representative genres.
- Gate F: security, crash handling and performance review completed.
- Gate G: model endpoint, local IPC, credential protection, scope/plan eligibility and disconnect tests pass.
- Gate H: controlled reference-audio evaluation confirms the AI layer improves explanations without changing DSP values or increasing unsupported findings.

## Known validation limitation
The connected development environment does not establish access to the user's Mac, Studio One or audio interface. VST3 host validation must be performed in Studio One on a compatible system and must not be claimed complete until verified.
