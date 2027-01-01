# 272MusicRecords Audio Intelligence — UI Design Specification v1

Status: Design specification for the MeterLab-inspired Brand Edition.
Target: Desktop Companion app (Electron) on macOS, with a matching compact VST3 plug-in surface later.
Branch: codex/meterlab-brand-ui-2026-12-30

## 1. Product and visual direction

Build a serious audio measurement and analysis workstation. The attached MeterLab reference is the visual direction: near-black studio environment, a dense but orderly multi-panel analyzer, clear plots, large signal displays, compact numeric instrument readouts and a restrained technical hierarchy.

This is an original 272MusicRecords design, not a copy of MeterLab's logo, exact layout, or proprietary graphics.

Brand palette:
- Background: #050507
- Main surface: #0B0A10
- Raised panel: #111018
- Raised panel hover/selected: #191421
- Brand violet: #2A0F4A
- Brand magenta: #E0218A
- Main text: #F7F5FA
- Secondary text: #A7A0B2
- Quiet text: #777181
- Hairline/border: #292330
- Semantic signal colors: use restrained teal/green for signal traces and healthy state, amber for warnings, red only for errors/clipping. Semantic colors must never replace brand colors for primary actions.

Typography:
- Use the native system sans-serif stack.
- Use tabular numerals for meters and measurements.
- Prefer compact labels, clear units, and readable values.
- No oversized marketing typography inside the analyzer workspace.

Density:
- Balanced professional density. Several instruments visible at once, but every panel has a clear title, unit, status, and enough whitespace.
- No dashboard tiles that waste most of the screen.
- No decorative glow, gratuitous gradients, glassmorphism, or large rounded cards. Use crisp panel borders and subtle depth.

## 2. Companion app information architecture

Persistent left navigation:
1. Analyzer (primary landing view)
2. Projects
3. Findings
4. Review Team
5. Reports
6. Settings

Top application bar:
- 272MusicRecords Audio Intelligence wordmark / compact 272 mark.
- Current project/session label.
- Connection indicator for local plugin bridge.
- ChatGPT account/plan state must remain visible only as a connection state, not as a fabricated AI activity indicator.
- Window controls remain native Electron/macOS controls.

Settings view must preserve all existing account controls and behavior:
- Sign in with ChatGPT
- Permission to use ChatGPT plan
- Disconnect
- Model refresh and selection
- Local plugin connection status
- Privacy and review rules
- Usage management
Do not remove or bypass existing security or consent flows.

## 3. Analyzer workspace layout

Target desktop reference viewport: 1440 × 900. Support resizing down to 1024 px wide without horizontal page overflow. At narrower widths, stack panels in a logical order; do not shrink chart labels to illegibility.

Header row:
- Title: Analyzer
- Project/session selector (disabled until project/session data exists)
- Source badges: Full Mix, Vocal Stem, Beat Stem, Instrument Stem when those sources are actually present
- Analysis state: Not started / Preparing / Running / Completed / Failed / Insufficient input
- Primary action: Start analysis, disabled until an actual supported analysis input and backend path exist.

Main instrument grid (12-column concept):
A. Spectrum Analyzer (7 columns, primary, approximately 300 px high)
- Frequency axis in Hz with logarithmic spacing.
- Level axis in dBFS.
- Plot area on a true dark plotting surface with subtle grid lines.
- Legend must identify exactly which source is being displayed.
- Show a distinct empty state before DSP evidence exists.
- Do not invent spectrum traces or values. A static illustrative trace may only be used in a separately labelled DEMO state and must never be shown as analysis evidence.

B. Level Meter (5 columns, approximately 300 px high)
- Large left/right or mono meter according to actual channel count.
- Peak hold and clip indication only when backed by actual meter data.
- Display unit and measurement window.
- Do not infer LUFS or true peak from sample peak/RMS.
- If measurement is not implemented, show “Nicht verfügbar” rather than a made-up value.

C. Waveform / Timeline (7 columns, approximately 190–220 px high)
- Time ruler and waveform region.
- Markers for findings only when findings with valid timestamps exist.
- Selecting a marker should select its matching finding; do not seek or control Studio One until that transport integration exists.
- Empty state when no audio buffer or analysis result is available.

D. Measurement strip (5 columns, compact instrument readouts)
- Sample Peak (dBFS)
- RMS (dBFS)
- True Peak (dBTP) only when implemented
- Integrated Loudness (LUFS-I) only when implemented
- Crest Factor only when derivable from valid evidence
Every value must show its evidence/source or measurement status. Missing metrics are “Nicht implementiert” or “Keine Daten”, not 0.0.

E. Findings panel (full width)
- Sort by severity and time.
- Each finding row: severity, concise title, source/stem, time range, evidence type, confidence where valid, and review state.
- Expanding a finding shows: measured facts, derived interpretation, limitation, recommended manual action, and validation step.
- Clearly separate measured, inferred, and listening-required statements.
- Do not display recommendations with numeric settings unless supported by evidence and validated by the review contract.

F. Review Team summary (small secondary panel)
- 101 review contexts: 1 Chief, 10 department leads, 90 specialists.
- Counts must come from actual orchestration state. Initial state is “Noch nicht gestartet”.
- Role statuses: Not started, Running, Completed, Failed, Insufficient input.
- Never imply 101 independently trained models or show invented role progress.

## 4. Projects and reports

Projects:
- List only project records actually persisted locally.
- Show project name, last modified date, selected audio source labels, and last report status where present.
- Do not display sample customer data or fabricated sessions.

Reports:
- List actual report records only.
- Each report must retain version, creation time, source references, and evidence IDs.
- Export may be disabled until a real report export implementation exists.
- Never create a “passed” or “mastering ready” status without all required checks completed and recorded.

## 5. Compact VST3 plug-in surface (future, matching design system)

The VST3 surface is not the Companion app compressed. It is a focused instrument:
- Header with 272 mark, product name and local bridge state.
- Source/analysis status.
- Compact sample peak/RMS display only if live metering is implemented.
- Start/stop analysis only when safe, supported host and backend actions exist.
- Button to open the Companion report.
- No large findings table in the VST3 window.
- No audio processing controls: this product analyzes and recommends; it does not change or overwrite audio.

The VST3 surface must not be presented as implemented until its custom editor, host integration and Studio One validation exist.

## 6. Interaction and state rules

- Every action must be wired to a real existing function or be clearly disabled with an explanation.
- No inert buttons that look functional.
- No fake percentages, placeholder measurements, demo customers, or simulated “system ready” states.
- If a demo mode is introduced, it must have a persistent, unmistakable DEMO label and synthetic data must never be mixed with real reports.
- Loading, empty, disconnected, failed, and insufficient-input states are first-class designs.
- Show exactly why an action is disabled.
- Use keyboard focus indicators and accessible contrast.
- Keep the renderer under the existing strict Content Security Policy. No external fonts, CDNs, remote scripts, analytics, image hosts, or network calls.
- Preserve context isolation and the current preload bridge boundary. Renderer code must not access Node or Electron APIs directly.
- Do not add a framework or dependencies merely for styling. Prefer semantic HTML, CSS and native JS unless a measured technical need justifies otherwise.

## 7. Implementation boundary for the first UI pass

First pass is Companion renderer only:
- Refactor companion/renderer/index.html and styles.css, and make the smallest necessary renderer.js changes.
- Keep the current sign-in, plan-consent, model-selection, disconnect, usage and local-socket behavior intact and reachable in Settings.
- Add the Analyzer, Projects, Findings, Review Team and Reports visual structure.
- Where back-end functionality is not present, render truthful empty/disabled states. Do not invent backend behavior.
- Do not touch DSP C++ code, Python orchestration, schemas, VST3 targets, OAuth internals, preload IPC contracts, or the GitHub Actions workflow.
- Do not merge this branch or alter main or PR #1.
- Add UI tests or a documented manual verification checklist for navigation, responsive behavior, accessibility basics, CSP compatibility, and preservation of settings controls.
- Run all available syntax/tests and report exactly what was and was not executed.

## 8. Acceptance criteria

The first pass is acceptable only if:
1. The desktop app visually reads as a professional multi-instrument audio analyzer inspired by the provided MeterLab reference, not a generic web dashboard.
2. Spectrum, meter, waveform/timeline, metrics and findings occupy a coherent analyzer workspace.
3. No invented measurements, customer sessions, role progress or readiness status appear.
4. Existing ChatGPT sign-in, explicit plan consent, model selection, disconnect and local service status still work.
5. The strict CSP and renderer/preload security boundary remain intact.
6. No new paid service, API billing route, external dependency, or external network asset is introduced.
7. No changes are made to PR #1 or main.
8. Test claims are backed by actual executed commands.

## 9. Design reference

Use the user-provided MeterLab screenshot as a visual reference for:
- near-black analyzer canvas,
- multiple simultaneous measurement instruments,
- precise spectrum and waveform regions,
- compact numeric displays,
- restrained technical visual hierarchy.

Do not copy the MeterLab name, logo, exact proprietary assets, or claim affiliation.

## 10. User-approved visual target — exact layout

The user explicitly approved the generated 272MusicRecords Analyzer mockup as the exact desired visual target. Treat it as the primary acceptance reference for the first implementation. Do not reinterpret it as a generic dashboard.

Approved composition:
- Full desktop analyzer window with a fixed, narrow left sidebar.
- Brand header at upper left with a compact waveform mark and “272MusicRecords / AUDIO INTELLIGENCE”.
- Left navigation with Analyzer selected, followed by Projekte, Findings, Review-Team, Berichte and Einstellungen.
- A horizontal mode/navigation strip across the top of the work area: Mix Analysis, Vocal, Beat, Master and A/B Vergleich.
- Project selector at the upper right.
- Main analyzer workspace arranged in a precise multi-panel grid:
  1. Loudness (LUFS) instrument at upper left, large primary numeric readout and sub-metrics below.
  2. Spectrum Analyzer in the upper middle, wide logarithmic frequency plot with fine grid.
  3. Peak / RMS meter at upper right, two vertical channel meters and numeric Peak, RMS and Headroom readouts.
  4. Waveform timeline across the middle-left, wide horizontal waveform with time ruler and playhead.
  5. Phase / Stereo instrument at middle-right, vectorscope-style plot and compact correlation/width/M-S values when truly measured.
  6. Findings at bottom-left/center, with a compact severity-coded finding list and selected-finding detail side-by-side.
  7. Measurement overview at bottom-right, compact rows of named measurements, units and values/status.
- Keep the interface dense and instrument-like, with crisp panel borders, restrained magenta selection accents, violet surfaces, white typography and subtle signal colors.
- The analyzer canvas, not a row of dashboard cards, is the dominant visual element.

Important data-integrity rule:
The mockup contains illustrative numbers, waveforms, spectrum traces, findings, role counts and connection indicators. These are visual placeholders only. The implemented app must NOT reproduce them as real or default analysis data. Start with truthful “Keine Daten”, “Noch nicht gestartet”, “Nicht verfügbar” or disabled states until real data and functions exist. A DEMO mode is allowed only with a persistent DEMO label and isolated synthetic data.

Acceptance rule:
The first UI implementation should visually match this composition as closely as possible while respecting the actual implemented capabilities, existing security boundary and this specification’s other constraints. If a desired instrument is not backed by a real data source yet, render its correctly styled empty instrument panel rather than omitting the panel or inventing values.
