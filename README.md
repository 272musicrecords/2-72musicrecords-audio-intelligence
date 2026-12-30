# 272MusicRecords Audio Intelligence

Evidence-based analysis for vocal mixing, mastering readiness and beat/vocal integration.

## Product rule
The system analyzes audio and creates an evidence-based report. It does **not** automatically process, alter or overwrite the user's audio.

## Target
- Logic Pro on macOS / Apple Silicon (Apple M2 target).
- Audio Units (AU) for Logic Pro; VST3 is not native Logic support.
- Full-mix analysis plus optional separate vocal, beat and instrument stems.
- Detailed findings with timestamps, measurements, confidence, limitations and manual recommendations.
- Personal, local and noncommercial use.

## Current repository status
Implemented foundations:
- C++20 analysis library with sample peak and RMS calculations.
- Explicit accounting for non-finite input samples.
- Radix-2 FFT frequency-band energy analysis with per-frame validity.
- Time-aligned beat/vocal band-energy comparison (requires the caller to confirm alignment).
- CMake build with warnings treated as errors.
- Automated C++ tests and GitHub Actions matrix for Linux and macOS.
- Strict JSON Schema for reports and documentation for the algorithm limits.
- Private local Sign in with ChatGPT architecture documented; no live sign-in or AI connection exists yet.

Not yet implemented:
- AU plugin wrapper and Logic Pro integration.
- Audio file/session ingestion and stereo analysis.
- True-peak, LUFS, phase/mono and full mastering analysis.
- Calibrated masking detection, listening/perceptual analysis and recommendations.
- Local ChatGPT companion, OAuth sign-in, secure IPC and local knowledge index.
- Live orchestration of the 101 Senior Audio Engineer review contexts.

## Expert review architecture
Planned orchestration: **101 review contexts: 1 Chief Senior Audio Engineer, 10 department leads and 90 specialist Senior Audio Engineer instances.** The 90 specialist profiles are documented, but they are not yet running agents. The lead will validate evidence, reconcile conflicts and issue the final report.

## Private local ChatGPT connection
The selected design is OpenAI Sign in with ChatGPT for a locally running personal application. With explicit permission and an eligible account, the app can use the user's ChatGPT plan for Responses API requests without a separate API key. The connection does not provide access to ChatGPT conversations or memories. Current OpenAI setup examples name Plus and Pro for plan usage; Go eligibility remains unconfirmed and must be checked in the actual authorization flow.

The integration is restricted to personal, noncommercial use under the OpenAI Sign in with ChatGPT DevKit Noncommercial License. It uses a local companion process and authenticated local IPC; no public AI backend or automatic API-billing fallback is planned. Raw audio stays local by default. See [private local ChatGPT integration](docs/OPENAI_INTEGRATION.md).

## Quality commitments
1. Never invent measurements, timestamps, plugin capabilities or listening observations.
2. Separate measured DSP facts from inferred conclusions and listening-required judgments.
3. A numeric recommendation must be supported by evidence and validated in listening.
4. A feature is not complete until automated tests and reference-audio validation pass.
5. No release claim until AU loading, stability and behavior are verified in Logic Pro on Apple Silicon.
6. No API credentials, customer audio or private reports in this public repository.

See [product requirements](docs/PRODUCT_REQUIREMENTS.md), [architecture](docs/ARCHITECTURE.md), [quality strategy](docs/QUALITY_STRATEGY.md), [DSP algorithm notes](docs/DSP_ALGORITHM_NOTES.md), [private local ChatGPT integration](docs/OPENAI_INTEGRATION.md), and [90 specialist profiles](docs/EXPERT_REVIEW_ROLES.md).
