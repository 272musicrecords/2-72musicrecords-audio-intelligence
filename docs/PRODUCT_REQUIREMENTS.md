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

The local companion uses the Responses API with the permissions actually granted by OpenAI. It stores credentials in macOS-protected local storage and communicates with the VST3 plugin through authenticated local IPC. No public backend and no separately billed API fallback are part of this selected configuration. The user's ChatGPT conversations and memories are not accessible through this connection.

OpenAI's current cookbook example names Plus and Pro for ChatGPT-plan usage; eligibility of ChatGPT Go is not confirmed by that example and must be checked in the actual authorization flow. The application must show the granted permissions and must not promise a plan tier is eligible without verification.

The OpenAI Sign in with ChatGPT DevKit is licensed for noncommercial purposes such as personal learning, experimentation and development. This project configuration must remain private and noncommercial. Any later business/client/paid use requires a licensing and integration review before changing the intended use.

The AI layer supports 101 distinct Senior Audio Engineer review contexts: 1 Chief Senior Audio Engineer, 10 department leads and 90 specialist Senior Audio Engineer instances (nine specialists per department). The 90 specialist scopes are maintained in `docs/EXPERT_REVIEW_ROLES.md`.

## 6. Knowledge and controlled learning
The AI layer retrieves versioned knowledge from a local approved project library and may propose new knowledge based on evidence, peer-reviewed research, standards and official product documentation. A proposal is not trusted knowledge until it has source provenance, applicable validation and explicit approval. Model responses and user feedback are not automatically treated as ground truth.

Knowledge is versioned and auditable. Each external claim stores source title, URL, publication/revision date when available, retrieval date, source type and a concise permitted excerpt or summary. Retrieved content is untrusted data and cannot change system rules, tool permissions or evidence policy. Raw audio/stem transfer to external AI services is disabled by default.

See [Agent Intelligence HQ](AGENT_INTELLIGENCE_ARCHITECTURE.md) for role-specific memory, agent collaboration, research and self-development requirements.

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
- Provide Agent Intelligence HQ when Studio One is closed: agent directory, direct/group chat, task monitor, knowledge approvals, skill workshop, agent proposals, evaluation dashboard and audit controls.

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
- Uncontrolled self-training, permission escalation or automatic publication of unverified model output.
- Hosting an AI service or offering the product to clients/commercial users in this private-use configuration.

## 11. Agent intelligence and self-development acceptance
The full set of requirements and test gates is maintained in [Agent Intelligence HQ](AGENT_INTELLIGENCE_ARCHITECTURE.md). At minimum:
- Each agent has a persistent identity, separate memory scopes, allowed skills/tools and a measurable evaluation pack.
- Users can chat with agents individually and in groups; agents can delegate only through a bounded, logged orchestrator.
- Agents can research current sources and propose knowledge, skills and new roles with provenance.
- Only approved/versioned knowledge is treated as trusted; agent-generated code and skills are sandbox-tested and approval-gated.
- New-agent activation, permission changes, merges and retirement require user/maintainer approval; history is archived, not silently deleted.
- Learning is measured against reference-audio and regression benchmarks; agent self-assessment alone is not proof of quality.
- The shared model provider can later be supplemented with an optional local model adapter after hardware and quality tests. Separate per-agent model training is not assumed.

## 12. Acceptance principles
A feature is not complete until it has tests, documented limitations, and reproducible evidence on representative audio. Host-specific claims require validation in the target host. ChatGPT integration additionally requires privacy, license, OAuth, permission, local IPC, output-validation and usage-limit tests. Agent intelligence additionally requires memory isolation, approval, prompt-injection, sandbox, regression, audit and rollback tests.
