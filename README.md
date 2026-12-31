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

## Current implementation status (feature branch)

Implemented foundations and first integration milestone:
- C++20 analysis library with sample peak, unweighted RMS, FFT band-energy and basic two-channel stereo statistics.
- RIFF/WAVE reader for PCM 8/16/24/32-bit and IEEE-float 32-bit files, retaining each channel separately.
- Local analyzer CLI with bounded file/sample limits, format validation and per-channel JSON results.
- Native AUv2 effect bundle for Logic Pro. The current AU is a transparent pass-through meter; it exposes sample-peak and RMS parameters for the first two channels and does not alter audio.
- macOS installer packaging and Companion DMG packaging workflow, with bundle checks and automatic update validation.
- Companion local WAV import and sample-peak/RMS/stereo measurement display.
- Evidence-package builder that forwards only locally measured numeric evidence and non-identifying technical metadata. File paths, filenames and raw audio are not sent to the model.
- Local Sign in with ChatGPT client integration, explicit plan-usage consent, model selection and a no-paid-API-fallback policy.
- 101 review contexts: one Chief, ten department leads and 90 specialists, with bounded orchestration, result validation and an execution ledger.
- Companion UI action to start the review from the most recently imported WAV file and show the actual completion counts.
- Automated C++/Python/JavaScript tests and GitHub Actions build checks.

Important limits of this milestone:
- The AU currently meters audio inside the Logic Pro plug-in instance. It does **not** stream the DAW audio buffer to the Companion or invoke the 101-role review directly from Logic Pro.
- The connected review workflow currently starts from one WAV file imported in the Companion. The user must classify that file as full mix, vocal stem, beat stem or instrument stem. This selection is not inferred automatically.
- A single-file review cannot complete specialists that require missing stems or measurements. Those roles must be recorded as `insufficient_input`; a partial review is not a full 101-role sign-off.
- The current DSP evidence is limited to sample peak, unweighted RMS, WAV header metadata and basic zero-lag stereo statistics. This is not a complete vocal mix or mastering analyzer.
- Custom AU graphics, full DAW/AU-to-Companion IPC, true-peak, LUFS, loudness range, spectral masking, advanced phase analysis, multi-file session ingestion and report persistence/export remain future work.
- The sign-in DevKit integration is subject to its Noncommercial License. Do not use this route for a business, client service or other commercial advantage unless the licensing position is changed and independently cleared. The user's Go plan eligibility for direct plan usage also remains unconfirmed until the authorization response grants the required scope.

## Local WAV analysis
Build the analyzer and run its tests:

```sh
cmake -S . -B build -DAIA_BUILD_TESTS=ON
cmake --build build --parallel
ctest --test-dir build --output-on-failure
./build/aia_audio_analyze "/path/to/export.wav"
```

The first reader supports little-endian RIFF/WAVE PCM (8/16/24/32-bit) and 32-bit IEEE float, with up to eight channels. It keeps channels separate and reports only sample peak and unweighted sample RMS. It does not claim true peak, LUFS, stereo width, phase or mastering readiness. See [DSP Algorithm Notes](docs/DSP_ALGORITHM_NOTES.md) for format limits and error behavior.

## Expert review architecture
The system defines **101 auditable review contexts: 1 Chief Senior Audio Engineer, 10 department leads and 90 specialist Senior Audio Engineer contexts**. The execution runtime is implemented and connected to the local Companion provider callback. It uses the selected, separately authorized ChatGPT model; these are not 101 separate foundation models. Up to three specialist provider requests are active concurrently by default. Department leads run after their specialist results, and the Chief runs after the department summaries.

Every review accounts for all 101 contexts. Roles without the required source or valid domain evidence are marked `insufficient_input`; provider failures and incomplete results remain visible in the execution ledger. The review must never claim a complete sign-off unless all 101 contexts actually return valid results.

## Review-plan CLI (implemented; no AI requests)
The planner creates a traceable execution plan from the inputs that actually exist. It does **not** call ChatGPT and does not claim that a review was executed.

```bash
PYTHONPATH=tools python3 tools/review_orchestrator.py \
  --inputs full_mix vocal_stem beat_stem \
  --alignment-verified \
  --max-concurrency 3 \
  --output review-plan.json
```

Allowed input labels are `full_mix`, `vocal_stem`, `beat_stem` and `instrument_stem`. Pass `--alignment-verified` only after independently confirming that vocal and beat stems use the same sample rate, start position/time origin and sample alignment. Without this explicit flag, Beat/Vocal Integration specialists remain `insufficient_input`. A role whose required source is missing is retained as `insufficient_input`; it is not silently omitted. Specialist jobs are divided into bounded batches. Department leads run after their nine specialist records, and the Chief runs after the ten department records.

The result validator rejects unknown role IDs, invented evidence IDs, evidence-free measured/inferred claims and recommendations that are not explicitly manual-only. Run its tests with:

```bash
PYTHONPATH=tools python3 -m unittest discover -s tests/review_orchestrator -p "test_*.py" -v
```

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
