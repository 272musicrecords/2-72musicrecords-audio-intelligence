# Product Requirements

## 1. Purpose
Build an audio-analysis plugin and companion analysis engine for the user's private, noncommercial use. It evaluates a complete song and returns a detailed, traceable report that helps the user make corrections manually in Studio One.

## 2. Inputs
- Full stereo mix.
- Optional vocal stem and instrumental/beat stem.
- Optional individual stems when supplied (e.g. kick, bass, synth, lead melody, backing vocals).
- Session/sample-rate metadata where available.

The system must clearly state which inputs were actually provided. It must not pretend to have isolated stems when only a stereo mix is available.

## 3. Analysis domains
- Input integrity, sample rate, channel layout, clipping and peak behavior.
- Gain staging, peak, RMS/energy and loudness measurements.
- Tonal balance, resonances, spectral masking and dynamic spectral changes.
- Vocal intelligibility, presence and sibilance indicators.
- Dynamics, compression behavior indicators and transient preservation.
- Reverb, delay, saturation and distortion indicators where measurable.
- Stereo width, correlation, mono compatibility and phase-related indicators.
- Low-frequency management and kick/bass interaction.
- Automation and temporal changes where the input representation supports them.
- Mastering readiness: headroom, loudness, true peak, tonal/dynamic balance and technical integrity.
- Beat & Vocal Integration: frequency, dynamic, stereo, depth and timing interactions between vocal and instrumental.

## 4. Beat & Vocal Integration
When separate beat and vocal inputs exist, compare them directly and identify:
- Which beat component or spectral region competes with the vocal.
- The time ranges where masking or competition is detected.
- Whether the issue is spectral, dynamic, spatial, phase-related, or a combination.
- A targeted manual correction option (e.g. static/dynamic EQ, sidechain/dynamic ducking, filtering, level automation, stereo/depth adjustment).
- Suggested parameter values only where the analysis supports them, with a confidence score and rationale.

Do not recommend generic cuts simply because a frequency is commonly associated with vocals. Identify the competing source or state that the available inputs do not support source attribution.

## 5. Private OpenAI / ChatGPT connection
The product is for the user's personal, local, noncommercial use. The selected connection path is OpenAI Sign in with ChatGPT for an eligible locally running open-source/personal application, with separate user consent for ChatGPT-plan usage.

The local companion uses the Responses API with the permissions actually granted by OpenAI. It stores credentials in macOS-protected local storage and is planned to communicate with the VST3 plugin through authenticated local IPC once that integration is implemented; the current plugin performs only real-time sample measurements. No public backend and no separately billed API fallback are part of this selected configuration. The user's ChatGPT conversations and memories are not accessible through this connection.

OpenAI's current cookbook example names Plus and Pro for ChatGPT-plan usage; eligibility of ChatGPT Go is not confirmed by that example and must be checked in the actual authorization flow. The application must show the granted permissions and must not promise a plan tier is eligible without verification.

The OpenAI Sign in with ChatGPT DevKit is licensed for noncommercial purposes such as personal learning, experimentation and development. This project configuration must remain private and noncommercial. Any later business/client/paid use requires a licensing and integration review before changing the intended use.

The AI layer supports 101 distinct Senior Audio Engineer review contexts: 1 Chief Senior Audio Engineer, 10 department leads and 90 specialist Senior Audio Engineer instances (nine specialists per department). The 90 specialist scopes are maintained in `docs/EXPERT_REVIEW_ROLES.md`.

## 6. Knowledge and controlled learning
The AI layer may retrieve verified technical information from a local approved project knowledge library and current primary sources when available. It interprets structured DSP evidence, explains findings and proposes manual actions; it does not generate or replace measured DSP values.

Reusable project knowledge follows a controlled process: proposed notes are checked against evidence and trusted references, tested where applicable, explicitly approved by the user/maintainer and versioned before publication. Model responses must not be automatically treated as verified knowledge or automatically change analytical rules.

Default data flow sends only the minimum structured metrics and relevant text excerpts. Raw audio/stem transfer to an external AI service is disabled. Credentials remain in macOS-protected local storage and never in the plugin UI, project files, logs or public repository.

## 7. Report contract
Every finding should contain:
- Stable finding ID.
- Category and severity / priority.
- Timestamp or time range, if temporally localized.
- Evidence type: measured, inferred, or listening-required.
- Measured value(s), units, method and analysis window where applicable.
- Suggested manual action and parameter values when justified.
- Reasoning / expected effect.
- Confidence and limitations.
- Validation step for the engineer.
- Evidence IDs and, for retrieved external claims, source title, URL and retrieval date.

The report must separate confirmed measurements from hypotheses and listening checks. AI review completion must be reported accurately; incomplete or failed reviews must not be presented as complete. The report must show the 101-context completion state by specialist, department lead and Chief review. Studio One's VST3 host surface must expose a review trigger, input-role selection, captured-audio reset, Companion connection and review progress; the Companion retains the per-role audit ledger.

## 8. User experience
- Analyze the full selected material before producing the final report.
- Show progress and clearly indicate completion or failure.
- Provide concise overview plus detailed findings.
- Allow findings to be navigated by timestamp.
- Never silently modify source audio.
- Export a report in a documented format (initial target: JSON plus human-readable HTML/PDF later).
- Show ChatGPT connection status, plan-usage permission status, usage/limit errors, knowledge-source provenance and whether any specialist review was incomplete.
- Provide a disconnect/revoke action for local ChatGPT credentials.

## 9. Host and platform
- Primary host: PreSonus Studio One.
- Plugin format: VST3.
- Logic Pro and Audio Units are outside the current product scope.
- Keep the analysis engine host-independent so additional plugin formats can be considered separately.

## 10. Non-goals
- Automatic mixing, mastering, or destructive processing.
- Guaranteed “perfect” mixes or zero false positives.
- Pretending subjective judgments can be fully inferred from numeric DSP measurements.
- Fabricating plugin-specific instructions or settings for plugins that have not been verified.
- Uncontrolled self-training or automatic publication of unverified model output.
- Hosting an AI service or offering the product to clients/commercial users in this private-use configuration.

## 11. Acceptance principles
A feature is not complete until it has tests, documented limitations, and reproducible evidence on representative audio. Host-specific claims require validation in the target host. ChatGPT integration additionally requires privacy, license, OAuth, permission, local IPC, output-validation and usage-limit tests.
