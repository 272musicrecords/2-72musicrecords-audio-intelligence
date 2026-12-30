# Initial Architecture

## Design goals
- Evidence-first, deterministic DSP core.
- Host-independent analysis library.
- AU integration for Logic Pro.
- Explicit separation between measured facts, derived indicators, and expert interpretation.
- Report output that can be audited and reproduced.
- AI-assisted interpretation and knowledge retrieval without allowing model output to invent measurements or alter audio.
- Private, local, noncommercial use; no public AI backend.

## Proposed layers

### 1. Audio I/O and session adapter
Responsible for reading audio buffers, channel layouts, sample rate, transport/time metadata and optional stem inputs. Host adapter must not change audio.

### 2. DSP analysis core
Deterministic routines for sample peak, true-peak estimation, RMS/energy, loudness, spectral analysis, channel correlation, phase-related indicators and time-windowed statistics. Each metric records its algorithm/version and parameters.

### 3. Source relationship analysis
Compares beat and vocal inputs when both are available. Includes time-aligned spectral competition, dynamic overlap, stereo placement and correlation indicators. Source attribution requires suitable inputs; stereo-only analysis must not claim to know which instrument caused masking.

### 4. Finding engine
Converts validated metrics into candidate findings. Rules must be testable and calibrated against reference material. Findings include evidence, confidence, severity, limits and recommended validation.

### 5. Local ChatGPT companion and knowledge layer
A local companion process uses OpenAI Sign in with ChatGPT for the user's private, noncommercial local installation. It requests optional ChatGPT-plan usage only after explicit user consent and only when OpenAI grants the required scopes.

- Use the documented OAuth/PKCE flow and a stable opaque host ID for this Mac.
- Store credentials in macOS-protected local storage.
- The C++ AU plugin talks to the companion through authenticated local IPC; tokens never enter the plugin UI or audio callback.
- Do not deploy a public 272MusicRecords backend for this private-use configuration.
- If the ChatGPT plan does not grant usage permission, show the restriction; never silently charge a separate API account.
- The companion retrieves from a local approved knowledge library and sends only relevant snippets plus structured DSP evidence.

The OpenAI DevKit is noncommercially licensed. This architecture is restricted to the user's stated personal, noncommercial purpose. Any future business/client/paid use requires a licensing and integration review before it occurs. See [private local ChatGPT integration](OPENAI_INTEGRATION.md).

### 6. Expert orchestration
Planned architecture: 1 Chief Senior Audio Engineer, 10 Senior Audio Engineer department leads and 90 specialist Senior Audio Engineer instances (101 review contexts total). Each department lead audits its nine specialist outputs; the Chief consolidates ten domain reports, resolves or records cross-domain conflicts, validates evidence and issues the final report. Specialist outputs are structured proposals, not unquestionable facts. This orchestration is not yet implemented or deployed. See [90 specialist profiles](EXPERT_REVIEW_ROLES.md).

### 7. Report and UI
Presents overview, findings, timestamps, evidence, manual action suggestions and uncertainty. Audio remains unchanged. AI review completion, failures and source references must be visible and must not be presented as complete when any required review is missing. Include ChatGPT connection/permission status and a disconnect control.

## Suggested implementation direction
Evaluate a modern C++ core with a thin AU adapter. A framework such as JUCE may reduce cross-platform plugin-host boilerplate, but licensing, Apple toolchain compatibility, sandboxing and host behavior must be reviewed before committing. Do not lock the implementation to a framework until a minimal AU prototype is built and validated on the user's Mac.

For the local ChatGPT companion, evaluate OpenAI's official local Sign in with ChatGPT DevKit. Keep its Node runtime out of the audio-rendering callback and isolate it from the AU process via an authenticated IPC boundary. Preserve the DevKit's noncommercial license and notices.

## Data flow
1. Receive audio and metadata.
2. Validate input and report missing/unsupported inputs.
3. Run deterministic DSP analysis locally.
4. Compare vocal/beat sources if supplied.
5. Generate candidate findings with evidence.
6. Pass minimum necessary structured evidence through authenticated local IPC to the companion.
7. The companion schedules the 90 specialist contexts in bounded batches, each of ten department leads audits its nine specialist results, and the Chief validates the ten domain reports and evidence IDs before final sign-off.
8. Produce report with source provenance and explicit review completion state.
9. User applies any changes manually in Logic Pro.
