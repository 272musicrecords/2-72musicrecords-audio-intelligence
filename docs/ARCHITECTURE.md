# Initial Architecture

## Design goals
- Evidence-first, deterministic DSP core.
- Host-independent analysis library.
- AU integration for Logic Pro.
- Explicit separation between measured facts, derived indicators, and expert interpretation.
- Report output that can be audited and reproduced.
- AI-assisted interpretation and knowledge retrieval without allowing model output to invent measurements or alter audio.

## Proposed layers

### 1. Audio I/O and session adapter
Responsible for reading audio buffers, channel layouts, sample rate, transport/time metadata and optional stem inputs. Host adapter must not change audio.

### 2. DSP analysis core
Deterministic routines for sample peak, true-peak estimation, RMS/energy, loudness, spectral analysis, channel correlation, phase-related indicators and time-windowed statistics. Each metric records its algorithm/version and parameters.

### 3. Source relationship analysis
Compares beat and vocal inputs when both are available. Includes time-aligned spectral competition, dynamic overlap, stereo placement and correlation indicators. Source attribution requires suitable inputs; stereo-only analysis must not claim to know which instrument caused masking.

### 4. Finding engine
Converts validated metrics into candidate findings. Rules must be testable and calibrated against reference material. Findings include evidence, confidence, severity, limits and recommended validation.

### 5. AI knowledge and orchestration service
A separate AI integration layer connects to the OpenAI Responses API. Authentication must match the product's distribution model:
- for an eligible local open-source build, evaluate Sign in with ChatGPT with separate user consent for plan usage and OS-protected local token storage;
- for commercial operation without approved plan-sharing access, use the standard Responses API through a protected 272MusicRecords backend secret;
- do not redistribute OpenAI's noncommercial Sign in with ChatGPT DevKit as part of a commercial product without written clearance.

The layer provides:
- one lead Senior Audio Engineer review instance;
- fifty specialist Senior Audio Engineer review instances with role-specific instructions;
- retrieval from an approved knowledge base and, when enabled, current primary-source documentation;
- schema-validated findings tied to evidence IDs;
- a controlled approval and versioning loop for reusable knowledge.

The layer receives structured evidence by default, not raw customer audio. Any external audio transfer requires a separate explicit opt-in. This integration is planned and is not yet implemented; see [OpenAI integration design](OPENAI_INTEGRATION.md).

### 6. Expert orchestration
Planned architecture: 1 lead Senior Audio Engineer instance plus 50 specialist Senior Audio Engineer instances. Specialist outputs are structured proposals, not unquestionable facts. The lead deduplicates, resolves conflicts, checks evidence and creates the final report. This orchestration is not yet implemented or deployed.

### 7. Report and UI
Presents overview, findings, timestamps, evidence, manual action suggestions and uncertainty. Audio remains unchanged. AI review completion, failures and source references must be visible and must not be presented as complete when any required review is missing.

## Suggested implementation direction
Evaluate a modern C++ core with a thin AU adapter. A framework such as JUCE may reduce cross-platform plugin-host boilerplate, but licensing, Apple toolchain compatibility, sandboxing and host behavior must be reviewed before committing. Do not lock the implementation to a framework until a minimal AU prototype is built and validated on the user's Mac.

## Data flow
1. Receive audio and metadata.
2. Validate input and report missing/unsupported inputs.
3. Run deterministic DSP analysis locally.
4. Compare vocal/beat sources if supplied.
5. Generate candidate findings with evidence.
6. Send minimum necessary structured evidence to the AI orchestration service.
7. Run specialist reviews and lead consolidation, with bounded concurrency and validated outputs.
8. Produce report with source provenance and explicit review completion state.
9. User applies any changes manually in Logic Pro.
