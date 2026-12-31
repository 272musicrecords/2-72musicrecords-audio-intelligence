# Initial Architecture

## Design goals
- Evidence-first, deterministic DSP core.
- Host-independent analysis library.
- VST3 integration for Studio One using the official Steinberg VST3 SDK.
- Explicit separation between measured facts, derived indicators, and expert interpretation.
- Report output that can be audited and reproduced.
- AI-assisted interpretation and knowledge retrieval without allowing model output to invent measurements or alter audio.
- Local-first operation; no public AI backend or default cloud inference.

## Proposed layers

### 1. Audio I/O and session adapter
Responsible for reading audio buffers, channel layouts, sample rate, transport/time metadata and optional stem inputs. Host adapter must not change audio.

### 2. DSP analysis core
Deterministic routines for sample peak, true-peak estimation, RMS/energy, loudness, spectral analysis, channel correlation, phase-related indicators and time-windowed statistics. Each metric records its algorithm/version and parameters.

### 3. Source relationship analysis
Compares beat and vocal inputs when both are available. Includes time-aligned spectral competition, dynamic overlap, stereo placement and correlation indicators. Source attribution requires suitable inputs; stereo-only analysis must not claim to know which instrument caused masking.

### 4. Finding engine
Converts validated metrics into candidate findings. Rules must be testable and calibrated against reference material. Findings include evidence, confidence, severity, limits and recommended validation.

### 5. Local model Companion and knowledge layer
The Companion connects to an OpenAI-compatible local LM Studio server bound to loopback (127.0.0.1). The user downloads and loads a model in LM Studio; inference requests remain on the same Mac. The current implementation does not use OpenAI Sign in with ChatGPT, a ChatGPT subscription or a cloud inference provider.

- Restrict the configured endpoint to loopback; reject remote hosts.
- Show the connected local model and provider status in the Companion UI.
- The VST3-to-Companion connection uses an owner-only descriptor in the private application-support directory and a random-token-authenticated Unix-domain socket inside a 0700 temporary directory. The VST3 reads the descriptor and performs IPC only on a dedicated worker thread. The audio callback never reads files, opens sockets or waits on the provider. Only measured numeric evidence and non-identifying technical metadata are submitted; raw audio buffers are never transmitted.
- Do not deploy a public 272MusicRecords backend or silently switch to a cloud API.
- The companion retrieves from a local approved knowledge library and sends only relevant snippets plus structured DSP evidence.
- Model downloads and inference are local. Any commercial use or redistribution must be checked against the selected model's own license; do not assume every model has the same terms.

See [local LM Studio integration](LOCAL_AI_INTEGRATION.md).

### 6. Expert orchestration
Implemented orchestration: 1 Chief Senior Audio Engineer, 10 department leads and 90 specialist review contexts (101 total). The runtime plans specialist work from available input roles and evidence domains, validates provider responses against strict schemas, records each role's execution state, sends each department's specialist results to its lead, and sends the ten department results to the Chief. Contexts are invoked on demand through the selected authorized provider; they are not 101 separate foundation models or permanently running background processes. Missing evidence, provider failure, timeout and skipped work remain explicit in the ledger. See [90 specialist profiles](EXPERT_REVIEW_ROLES.md).

### 7. Report and UI
Presents overview, findings, timestamps, evidence, manual action suggestions and uncertainty. Audio remains unchanged. AI review completion, failures and source references must be visible and must not be presented as complete when any required review is missing. Include local model connection status, provider availability and whether any specialist review was incomplete.

## Suggested implementation direction
Use the shared C++ DSP core with a thin VST3 adapter built against the pinned Steinberg SDK. Keep host-specific behavior outside the DSP core and validate the first VST3 build in Studio One.

For the local ChatGPT companion, evaluate OpenAI's official local Sign in with ChatGPT DevKit. Keep its Node runtime out of the audio-rendering callback and isolate it from the VST3 process via an authenticated IPC boundary. Preserve the DevKit's noncommercial license and notices.

## Data flow
1. Receive audio and metadata.
2. Validate input and report missing/unsupported inputs.
3. Run deterministic DSP analysis locally.
4. Compare vocal/beat sources if supplied.
5. Generate candidate findings with evidence.
6. Pass minimum necessary structured evidence through authenticated local IPC to the companion.
7. The companion schedules the 90 specialist contexts in bounded batches, each of ten department leads audits its nine specialist results, and the Chief validates the ten domain reports and evidence IDs before final sign-off.
8. Produce report with source provenance and explicit review completion state.
9. User applies any changes manually in Studio One.
