# Product Requirements

## 1. Purpose
Build an audio-analysis plugin and companion analysis engine for 272MusicRecords. It evaluates a complete song and returns a detailed, traceable report that helps an engineer make corrections manually in Logic Pro.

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

## 5. Report contract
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

The report must separate confirmed measurements from hypotheses and listening checks.

## 6. User experience
- Analyze the full selected material before producing the final report.
- Show progress and clearly indicate completion or failure.
- Provide concise overview plus detailed findings.
- Allow findings to be navigated by timestamp.
- Never silently modify source audio.
- Export a report in a documented format (initial target: JSON plus human-readable HTML/PDF later).

## 7. Host and platform
- Primary host: Logic Pro on macOS / Apple Silicon.
- Logic Pro plugin format: Audio Units (AU). Do not describe VST3 as native Logic support.
- Keep the analysis engine host-independent so additional plugin formats can be considered separately.

## 8. Non-goals
- Automatic mixing, mastering, or destructive processing.
- Guaranteed “perfect” mixes or zero false positives.
- Pretending subjective judgments can be fully inferred from numeric DSP measurements.
- Fabricating plugin-specific instructions or settings for plugins that have not been verified.

## 9. Acceptance principles
A feature is not complete until it has tests, documented limitations, and reproducible evidence on representative audio. Host-specific claims require validation in the target host.
