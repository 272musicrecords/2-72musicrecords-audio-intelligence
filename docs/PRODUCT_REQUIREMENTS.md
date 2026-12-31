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

## 5. Local model provider
The Companion connects to an OpenAI-compatible local LM Studio server on loopback (127.0.0.1). The user downloads and loads a model in LM Studio; review inference runs locally on the Mac. The current application code does not use OpenAI Sign in with ChatGPT, a ChatGPT subscription or a cloud inference API. It does not silently fall back to a separately billed provider.

Only structured DSP measurements and the minimum technical context needed for a review are passed from the Companion to the local model. Raw audio remains on the Mac. The selected model's license must be checked before commercial use or redistribution; model licenses can differ.

The AI layer supports 101 distinct Senior Audio Engineer review contexts: 1 Chief Senior Audio Engineer, 10 department leads and 90 specialist Senior Audio Engineer contexts (nine specialists per department). The 90 specialist scopes are maintained in docs/EXPERT_REVIEW_ROLES.md.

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
- Show local model connection status, selected model, inference errors, knowledge-source provenance and whether any specialist review was incomplete.
- Provide a disconnect action for the local model endpoint.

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
- Hosting a public cloud AI service; the current product is local-first. Commercial use of a selected local model still depends on that model's specific license.

## 11. Acceptance principles
A feature is not complete until it has tests, documented limitations, and reproducible evidence on representative audio. Host-specific claims require validation in the target host. Local model integration additionally requires loopback-only endpoint, model-license review, local IPC, output-validation and privacy tests.
