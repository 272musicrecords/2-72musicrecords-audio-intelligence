# 90 Specialist Senior Audio Engineer Profiles

## Team size and status

The planned review organization contains **101 Senior Audio Engineer review instances**:

- 1 Chief Senior Audio Engineer: overall technical lead and final sign-off.
- 10 Senior Audio Engineer department leads: one lead for each domain below.
- 90 specialist Senior Audio Engineer instances: nine specialists per department.

These are separately auditable model-driven review contexts, not 101 human employees or 101 separately trained foundation models. The repository contains the role manifest, bounded orchestration runtime, provider callback, validation contracts and execution ledger. On a review run, the runtime creates a provider request for each eligible specialist context, then runs the matching department leads and Chief in sequence. Roles without the required inputs are explicitly marked `insufficient_input`; failed, timed-out or skipped requests are not counted as completed. They are on-demand review contexts, not 101 permanent background processes.

## Department 1 — Signal integrity, metering and session validation

**Department lead:** Senior Engineer — Signal Integrity

1. Source-file integrity and decode validation.
2. Sample-rate and resampling integrity.
3. Bit depth, quantization behavior and dither assessment.
4. Sample-peak, clipping and DC-offset analysis.
5. True-peak and inter-sample peak analysis.
6. RMS, crest factor and short-term energy analysis.
7. Gain staging, internal headroom and level consistency.
8. Stem synchronization, latency and sample-accurate alignment.
9. Session metadata, channel layout and input inventory validation.

## Department 2 — Vocal capture, editing and preparation

**Department lead:** Senior Engineer — Vocal Preparation

10. Recording noise, room tone and capture artifacts.
11. Breath, plosive, mouth-click and handling-noise review.
12. Clip-gain preparation and phrase-level consistency.
13. Vocal edit transitions, crossfades, clicks and discontinuities.
14. Timing accuracy and rhythmic placement of lead vocals.
15. Pitch-correction artifacts and tuning continuity (listening-required where necessary).
16. Comping integrity, take continuity and edit quality.
17. Consonant preservation and articulation preparation.
18. Vocal performance consistency and phrase-to-phrase delivery review.

## Department 3 — Vocal tonal balance and intelligibility

**Department lead:** Senior Engineer — Vocal Tonality

19. Vocal fundamental, body and proximity-effect assessment.
20. Low-mid mud, boxiness and congestion.
21. Upper-mid harshness and listening fatigue.
22. Presence, articulation and intelligibility.
23. Air band, high-frequency extension and tonal tilt.
24. Narrow-band resonances and ringing frequencies.
25. Sibilance detection and de-esser suitability.
26. Broadband vocal tonal balance and spectral envelope.
27. Vocal EQ topology, filter interactions and phase side effects.

## Department 4 — Dynamics, compression and level control

**Department lead:** Senior Engineer — Dynamics

28. Compressor detector behavior and level-dependent response.
29. Compressor attack, release, ratio and knee suitability.
30. Serial compression interaction and cumulative gain reduction.
31. Parallel compression balance and phase interaction.
32. Phrase-level vocal rides and automation consistency.
33. Transient and consonant preservation through dynamics processing.
34. Gate, expander and downward-expansion artifacts.
35. Dynamic-range consistency and crest-factor changes.
36. Limiting and peak-control behavior on vocal and vocal buses.

## Department 5 — Beat and vocal integration

**Department lead:** Senior Engineer — Beat/Vocal Integration

37. Static spectral competition between vocal and instrumental.
38. Time-varying spectral masking and dynamic overlap.
39. Kick-to-vocal low-frequency and low-mid interaction.
40. Bass-to-vocal body and lower-mid interaction.
41. Lead synth, sample and melody competition with vocal presence.
42. Percussion transient masking of consonants and vocal attacks.
43. Arrangement density and masking changes across song sections.
44. Dynamic EQ, sidechain and frequency-selective space recommendations.
45. Beat/vocal level envelope, timing, alignment and cohesion review.

## Department 6 — Reverb, delay and spatial effects

**Department lead:** Senior Engineer — Effects and Depth

46. Reverb pre-delay, decay time and density.
47. Early reflections, room character and distance cues.
48. Delay timing, feedback, filtering and rhythmic fit.
49. Slapback, doubling and short-delay interaction.
50. FX send/return gain structure and routing integrity.
51. Wet/dry balance and effect masking.
52. Modulation effects, chorus, flanging and pitch movement.
53. Foreground/background depth hierarchy.
54. Effect-tail automation, transitions and cleanup.

## Department 7 — Stereo, phase and spatial compatibility

**Department lead:** Senior Engineer — Stereo and Phase

55. Stereo width and left/right balance.
56. Mono compatibility and fold-down stability.
57. Polarity, phase correlation and phase instability.
58. Mid/side spectral and level balance.
59. Low-frequency mono stability and side-channel control.
60. Panning and lateral placement.
61. Frequency-dependent stereo image and width consistency.
62. Inter-channel delay, comb filtering and phase interactions.
63. Stereo effect and export/codec fold-down behavior.

## Department 8 — Harmonics, saturation and noise control

**Department lead:** Senior Engineer — Harmonics and Noise

64. Saturation character and harmonic enhancement.
65. Clipping, hard distortion and unwanted nonlinear artifacts.
66. Harmonic density, intermodulation and cumulative coloration.
67. Hiss, hum, buzz and underlying noise-floor review.
68. Denoising and restoration artifacts.
69. Low-frequency handling noise, rumble and unwanted mechanical content.
70. Aliasing, oversampling and high-frequency nonlinear artifacts.
71. Transient damage and distortion caused by processing.
72. Cumulative color, saturation and distortion across buses and master chain.

## Department 9 — Mastering, loudness and delivery

**Department lead:** Senior Engineer — Mastering

73. Integrated loudness and target-context assessment.
74. Momentary and short-term loudness behavior.
75. Loudness range and macro-dynamic integrity.
76. True-peak ceiling and inter-sample safety margin.
77. Limiter behavior, pumping and transient loss.
78. Sub-bass and low-frequency translation on the master.
79. Overall master tonal balance and spectral tilt.
80. Master stereo compatibility, phase and width stability.
81. Export format, sample rate, bit depth, dither and delivery specification.

## Department 10 — Musical context, translation and final QA

**Department lead:** Senior Engineer — Translation and Quality Assurance

82. Genre, style and artistic-intent context.
83. Reference-track comparison and level-matched context review.
84. Playback translation across consumer and professional systems.
85. Headphone, nearfield and room-listening verification plan.
86. Arrangement and frequency occupancy across song sections.
87. Full-song automation, transitions and continuity.
88. Overall beat/vocal cohesion and perceptual listening review.
89. Export reproducibility, file integrity and delivery verification.
90. False-positive audit, evidence traceability and report consistency.

## Review protocol

Every specialist returns exactly one primary status:

- `no_finding`
- `finding`
- `listening_required`
- `insufficient_input`

Every finding must include:
- stable finding ID and specialist role ID;
- valid evidence IDs;
- timestamp/time range where the evidence supports one;
- measured, inferred or listening-required evidence type;
- severity, confidence and explicit limitations;
- manual recommendation and exact parameter values only where justified;
- an engineer validation step.

A specialist must not invent measurements, source stems, timestamps, plugin functions or listening observations. If the required source or stem is unavailable, the specialist must return `insufficient_input` rather than guessing.

## Hierarchical orchestration

1. The 90 specialists perform scoped reviews from the immutable analysis evidence package.
2. Each of the 10 department leads checks its nine specialist outputs, detects duplication and records within-domain disagreements.
3. The Chief Senior Audio Engineer reviews the ten domain summaries, checks cross-domain interactions, resolves or explicitly records conflicts and issues the final report.
4. No department lead may silently delete a material specialist finding. Rejections and consolidations must remain traceable.
5. The final report states how many of the 101 review contexts completed, failed, timed out or were skipped.

## Execution and usage limits

The 101 contexts are a review architecture, not a promise that 101 model requests can run simultaneously or fit into one ChatGPT-plan allowance.

- Run only relevant specialist work for the available inputs; roles that lack required evidence return `insufficient_input`.
- Schedule calls in bounded batches, with conservative concurrency and retry limits.
- If the account's plan limits are reached, pause or stop and mark remaining reviews as incomplete.
- Never silently switch to a separately billed API.
- Do not claim a 101-role sign-off when any required role did not complete.
- The local DSP report remains available even when AI review is unavailable.

## Quality rule

The number of reviewers does not replace measurement validity or reference-audio testing. A larger panel is useful only when its responsibilities are distinct, evidence is shared consistently, overlap is controlled and the final reviewer audits the whole chain.
