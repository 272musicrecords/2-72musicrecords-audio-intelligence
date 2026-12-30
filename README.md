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
- RIFF/WAVE file reader for PCM 8/16/24/32-bit and IEEE-float 32-bit audio, retaining each channel separately.
- Local \`aia_audio_analyze\` command-line tool that emits per-channel sample-peak/RMS JSON without exposing the full source path.
- Bounded audio-file and decoded-sample limits plus malformed-container and format validation.
- Radix-2 FFT frequency-band energy analysis with per-frame validity.
- Time-aligned beat/vocal band-energy comparison (requires the caller to confirm alignment).
- CMake build with warnings treated as errors.
- Automated C++ tests and GitHub Actions matrix for Linux and macOS.
- Strict JSON Schemas for analysis reports, immutable DSP evidence packages, specialist/department/Chief results and approved-knowledge proposals.
- Machine-readable hierarchy of 101 review contexts: one Chief, ten department leads and 90 specialists.
- Python review planner with source-input gating, bounded specialist batches and evidence-reference validation.
- Specialist, department-lead and Chief prompt contracts.
- Private local Sign in with ChatGPT architecture documented; no live sign-in or AI connection exists yet.

Not yet implemented:
- AU plugin wrapper and Logic Pro integration.
- Audio session integration and stereo/phase analysis.
- True-peak, LUFS, phase/mono and full mastering analysis.
- Calibrated masking detection, listening/perceptual analysis and recommendations.
- Local ChatGPT companion, OAuth sign-in, secure IPC and local knowledge index.
- Live Responses API execution of the 101 Senior Audio Engineer review contexts and report generation.

## Local WAV analysis
Build the analyzer and run its tests:

\`\`\`sh
cmake -S . -B build -DAIA_BUILD_TESTS=ON
cmake --build build --parallel
ctest --test-dir build --output-on-failure
./build/aia_audio_analyze "/path/to/export.wav"
\`\`\`

The first reader supports little-endian RIFF/WAVE PCM (8/16/24/32-bit) and 32-bit IEEE float, with up to eight channels. It keeps channels separate and reports only sample peak and unweighted sample RMS. It does not claim true peak, LUFS, stereo width, phase or mastering readiness. See [DSP Algorithm Notes](docs/DSP_ALGORITHM_NOTES.md) for format limits and error behavior.

## Expert review architecture
Planned orchestration: **101 review contexts: 1 Chief Senior Audio Engineer, 10 department leads and 90 specialist Senior Audio Engineer instances.** The 90 specialist profiles are documented, but they are not yet running agents. The lead will validate evidence, reconcile conflicts and issue the final report.

## Review-plan CLI (implemented; no AI requests)
The planner creates a traceable execution plan from the inputs that actually exist. It does **not** call ChatGPT and does not claim that a review was executed.

\`\`\`bash
PYTHONPATH=tools python3 tools/review_orchestrator.py \
  --inputs full_mix vocal_stem beat_stem \
  --alignment-verified \
  --max-concurrency 3 \
  --output review-plan.json
\`\`\`

Allowed input labels are \`full_mix\`, \`vocal_stem\`, \`beat_stem\` and \`instrument_stem\`. Pass \`--alignment-verified\` only after independently confirming that vocal and beat stems use the same sample rate, start position/time origin and sample alignment. Without this explicit flag, Beat/Vocal Integration specialists remain \`insufficient_input\`. A role whose required source is missing is retained as \`insufficient_input\`; it is not silently omitted. Specialist jobs are divided into bounded batches. Department leads run after their nine specialist records, and the Chief runs after the ten department records.

The result validator rejects unknown role IDs, invented evidence IDs, evidence-free measured/inferred claims and recommendations that are not explicitly manual-only. Run its tests with:

\`\`\`bash
PYTHONPATH=tools python3 -m unittest discover -s tests/review_orchestrator -p "test_*.py" -v
\`\`\`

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

## Analyzer UI preview
The following image is the approved visual direction for the MeterLab-inspired 272MusicRecords Analyzer workspace. It is a **design preview only**; displayed readings and charts are illustrative and are not measurements from an actual audio session.
![272MusicRecords Audio Intelligence — Analyzer UI design preview](docs/assets/analyzer-social-preview.svg)
See [UI Design Specification v1](docs/UI_DESIGN_SPEC_V1.md) for layout, behavior, data-integrity and implementation requirements.
