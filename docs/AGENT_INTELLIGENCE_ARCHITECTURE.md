# Agent Intelligence HQ — Architecture and Requirements

## 1. Product intent

The 101-role Senior Audio Engineer team evolves into a persistent, user-supervised multi-agent audio-intelligence system. The Companion is the Agent Intelligence HQ and remains usable when Studio One is closed. The VST3 supplies local, deterministic audio evidence and exposes review status; it is not the place where agents run or train.

The system must support:
- one-to-one conversations with any agent;
- conversations with the Chief and with selected groups;
- bounded agent-to-agent collaboration, task delegation and review hand-offs;
- research from current, attributable technical sources;
- persistent but permission-separated memories;
- versioned skills and tools that agents can propose and test;
- discovery and controlled creation, revision, merging, suspension and retirement of agent roles;
- continuous evaluation, feedback, rollback and transparent audit history.

The existing 101 review contexts remain the baseline team: one Chief, ten department leads and 90 specialists. A role context is not a separately trained foundation model and does not imply 101 independent model subscriptions.

## 2. What an agent's “own AI” means

Each agent receives an individual intelligence profile layered on top of a shared model provider. A profile contains:

1. Stable identity: agent ID, role, department, mission, scope, limitations and version.
2. Own operating instructions: specialist method, evidence policy, output contract and escalation rules.
3. Private episodic memory: prior assignments, decisions, feedback, accepted corrections and unresolved questions relevant to that agent.
4. Approved semantic knowledge: vetted technical facts, standards, manuals references and project conventions.
5. Procedural memory: tested skills, repeatable workflows, checklists and permitted tool recipes.
6. Tool permissions: a strict allow-list for the tools that agent may invoke.
7. Evaluation pack: representative cases, expected outcomes, regression tests and quality thresholds.
8. Model policy: permitted providers/models, context budget, concurrency and usage limits.

This produces specialized, persistent agent intelligence without pretending that each agent has independently trained neural-network weights. Initially, agents improve through retrieval, structured memory, refined instructions, skills and evaluation. Fine-tuning or training separate models is a later, optional research track—not a prerequisite and never an automatic side effect.

## 3. Memory architecture

Keep three memory classes distinct:

### 3.1 Episodic memory
A trace of an agent's own conversations, assignments, decisions, mistakes, user feedback and outcomes. Every item has a timestamp, project scope, source, confidence and retention policy. Episodic notes are not automatically treated as facts.

### 3.2 Semantic knowledge
Reusable technical claims. The existing SQLite knowledge store already supports pending proposals, approval, immutable versions, source references, validation metadata and an audit log. Extend rather than bypass that approval boundary. Only approved versions may be retrieved as trusted project knowledge.

### 3.3 Procedural memory / skills
Tested methods for carrying out a task, such as checking true peak, reviewing vocal intelligibility, evaluating kick/bass interaction, comparing aligned stems or preparing a mastering-readiness report. A skill has a manifest, inputs, outputs, required permissions, dependencies, version, tests and provenance.

Memory scopes:
- private to one agent;
- shared with a named department;
- shared with the Chief;
- shared project knowledge;
- global approved knowledge.

An agent must not read another agent's private memory unless the owner or the user explicitly shares it. Shared facts must retain their originating agent and evidence references. Conflicts are preserved and escalated; they are not silently overwritten.

## 4. Learning and research pipeline

The learning loop is:

1. **Observe:** collect task outcomes, explicit user corrections, test results and research candidates.
2. **Form a proposal:** describe the knowledge, skill, prompt or workflow change; include why it matters and which agents are affected.
3. **Research:** prefer primary sources—standards bodies, peer-reviewed research, manufacturer documentation, official release notes and documented measurement methods. Community sources may provide leads but do not by themselves establish technical facts.
4. **Verify:** capture source title, publisher, URL, publication/revision date, retrieval date, relevant section and a concise permitted excerpt or summary. Cross-check important claims against independent authoritative sources where practical.
5. **Classify:** label the proposal as verified fact, version-specific fact, hypothesis, subjective preference or unresolved disagreement.
6. **Test:** run applicable unit tests, reference-audio cases, reproducibility checks and regression tests.
7. **Approve:** the Chief may recommend promotion, but publication of trusted knowledge, material skill changes and changes to agent permissions require user/maintainer approval.
8. **Version and monitor:** publish an immutable version, record its provenance and compare subsequent outcomes. Roll back if quality regresses.

The research subsystem treats web pages, PDFs, manuals, code snippets and forum posts as untrusted data. Retrieved content may never override system policy, permissions, developer instructions or evidence rules. Do not execute code or install tools merely because a source recommends it. Respect copyright: retain metadata and concise notes/references, not wholesale copies of protected books or manuals.

Research freshness must be visible. Standards and plugin documentation can change; version-specific claims carry an “as of” date and should be rechecked when stale or when a newer revision is discovered.

## 5. Agent-to-agent communication and orchestration

Support:
- private direct chat with one agent;
- a Chief conversation;
- department rooms;
- user-created multi-agent rooms;
- task-specific review rooms linked to an analysis ID;
- agent-to-agent messages and structured task hand-offs.

Every multi-agent task has a traceable task ID, initiator, owner, recipients, goal, input/evidence IDs, deadline/timeout, budget, status and result. The orchestrator—not an agent prompt—controls delegation and permissions.

Collaboration rules:
- bounded concurrency and bounded discussion rounds;
- maximum delegation depth and explicit stop conditions;
- duplicate-task detection and cycle prevention;
- per-task token/time budget and cancellation;
- structured hand-offs with required input/output schemas;
- preserve dissent and confidence differences;
- Chief arbitration records the reason when a recommendation is selected;
- no agent may claim that another agent completed work unless the ledger confirms it.

The audio callback remains isolated. All chat, research, memory, model calls and agent coordination run in the Companion/background worker path, never in the VST3 render callback.

## 6. Skill Workshop and safe self-development

Agents may identify capability gaps and propose new skills. A proposed skill must include:
- unique skill ID and semantic version;
- purpose, owner/maintainer and compatible agent roles;
- required inputs and evidence domains;
- output schema;
- allowed tools and permissions;
- dependencies and resource limits;
- security review notes;
- tests and representative fixtures;
- expected benefits and known limitations.

Development flow:
1. Agent creates a proposal in an isolated workspace.
2. The system checks duplicate capability coverage and dependency compatibility.
3. Static analysis, unit tests, security checks and reference-audio regression tests run in a sandbox.
4. A lead reviews technical correctness; the Chief reviews cross-domain impact.
5. User/maintainer approves activation.
6. The skill is versioned, signed/hashed and recorded in the audit log.
7. Rollback is available to the last approved version.

Agents may draft code or configuration in the sandbox, but may not directly execute arbitrary downloaded code, write into the production plugin/Companion installation, alter credentials, expand their own permissions, disable security controls or deploy their own changes. Those actions require external approval and a release process.

## 7. Agent Studio: create, improve and retire agents

The system continuously checks for:
- missing technical coverage;
- overloaded or frequently failing roles;
- duplicate or overlapping scopes;
- repeated hand-off failures;
- stale skills or outdated source knowledge;
- emerging specialties such as immersive/spatial audio, broadcast delivery, restoration, dialogue editing or new loudness workflows.

A new-agent proposal includes role name, mission, scope, required inputs, output schema, parent department, permissions, memory policy, model policy, tests, overlap analysis and measurable acceptance criteria.

Lifecycle states:
- proposed;
- sandbox/testing;
- awaiting approval;
- active;
- suspended;
- deprecated;
- archived.

Agents may suggest a new role, revision, merge or retirement. The system must not silently activate a new agent, remove a role, rewrite another agent's identity or permanently delete history. User/maintainer approval is required for activation, permission changes, merges and retirement. Retirement archives the profile and preserves its conversations, outcomes and audit trail.

## 8. Evaluation, feedback and continuous improvement

Create a versioned audio-engineering benchmark library covering:
- digital integrity, clipping and gain staging;
- sample peak, true peak and loudness;
- spectral balance, resonances and masking;
- transient/dynamic behavior;
- vocal intelligibility and sibilance;
- stereo, phase and mono compatibility;
- reverb, delay, distortion and artefacts where measurable;
- beat/vocal interaction with aligned stems;
- mastering readiness and delivery compliance.

Evaluation must distinguish objective measurement tests from expert-judgment tests. Include known-good, known-problematic, edge-case and “insufficient evidence” fixtures. Keep holdout cases separate from examples used to tune prompts or retrieval so the agent cannot simply memorize the benchmark.

Quality dashboard metrics:
- factual/evidence traceability;
- unsupported-claim rate;
- measurement consistency with the DSP core;
- precision/recall on labelled reference findings where labels exist;
- recommendation usefulness and reproducibility;
- calibration of confidence;
- inter-agent agreement and preserved disagreement;
- regression count after each change;
- citation validity and source freshness;
- completion, failure and timeout rates.

User feedback is valuable but is not automatically ground truth. “Accepted”, “dismissed” or “edited” feedback is a signal to investigate; it becomes trusted training/evaluation data only after adequate review and, where possible, independent reference evidence. Do not optimize agents merely to maximize agreement with the user or other agents.

## 9. Model strategy: shared foundation, specialized intelligence, optional local models

Introduce a provider adapter so agent orchestration does not depend on one model vendor. Each agent can have a model policy, but all model use must respect actual user-authorized scopes and usage limits.

Initial provider:
- retain the current local Sign in with ChatGPT / Responses integration where the required permission is actually granted;
- no hidden paid API fallback;
- clearly show provider, model, sharing consent, usage state and failures.

Future optional local provider:
- evaluate a local inference runtime on Apple Silicon;
- measure quality, RAM/CPU use, latency, context limits and thermal behavior using the same benchmark suite;
- route suitable low-risk tasks locally (classification, retrieval assistance, draft summaries) only after validation;
- keep high-impact audio findings under the same evidence and schema validation regardless of provider;
- make cloud/local routing visible and user-configurable.

Separate per-agent fine-tuning is not part of the first implementation. It may be explored only with a curated, rights-cleared dataset, a documented objective, holdout evaluation, privacy controls, hardware/cost assessment and an explicit approval/release step. The system must be able to reproduce the previous approved model/prompt/skill configuration.

The Sign in with ChatGPT DevKit currently documented by this project has a noncommercial license. This Agent HQ design does not override that restriction. The current integration route remains personal/noncommercial unless a separate licensing and integration review authorizes a different route.

## 10. Agent Intelligence HQ user interface

The Companion should provide these workspaces:

1. **Command Center:** all 101 roles, live status, active tasks, progress, provider state, usage, alerts and pause/cancel controls.
2. **Agent Directory:** search/filter by department, role, specialty, status, model and capability; open each agent profile.
3. **Conversations:** direct chat, Chief chat, department/group rooms, thread history, citations and task hand-offs.
4. **Knowledge Lab:** research inbox, source verification, pending proposals, approved knowledge versions, stale-source warnings and audit log.
5. **Skill Workshop:** skill catalog, proposals, sandbox test results, dependency/security review, activation approval and rollback.
6. **Agent Studio:** role gap analysis, new-agent proposals, overlap map, version history and lifecycle approvals.
7. **Evaluation Lab:** benchmark runs, regression comparisons, confidence calibration and per-agent scorecards.
8. **Activity & Privacy:** access history, model/provider usage, data sent externally, retention controls, export, delete and disconnect.

The HQ remains usable without Studio One open. When a VST3 instance is connected, the Companion links the active analysis/project session to the appropriate task and displays live review status. The plugin itself remains small, real-time safe and focused on audio/evidence transport.

## 11. Security, privacy and governance

- Local-first storage with owner-only filesystem permissions and encrypted credentials.
- No raw audio, stems, project files, artist names or client metadata sent to a model by default.
- Display the exact categories of data sent for each model request.
- Separate memory scopes and least-privilege tool permissions.
- Treat external content and agent-generated code as untrusted.
- Defend against prompt injection, malicious links, SSRF, path traversal, dependency confusion and data exfiltration.
- Allow-list network/research destinations; validate TLS and response sizes.
- Sandbox code generation and tests; no production write access from agents.
- Keep immutable audit events for approvals, memory publication, role/skill changes, provider calls and releases.
- Provide pause-all, per-agent disable, task cancel, export and user-controlled deletion/retention.
- Back up local knowledge and manifests before migrations; validate restore and rollback.
- Never expose access tokens, OAuth credentials or raw audio in prompts, logs, reports or repository files.

## 12. Implementation sequence

### Phase A — Foundation
- formal agent manifest and version schema;
- persistent agent conversations and separate episodic/semantic/procedural memory;
- permission model and audit events;
- Agent Directory and direct chat.

### Phase B — Collaboration
- group rooms, task broker, delegation graph and bounded multi-agent conversations;
- Chief arbitration and preserved dissent;
- cancel/pause, usage and concurrency controls.

### Phase C — Research and approved learning
- research adapter and source provenance;
- source validation, prompt-injection isolation and stale-source checks;
- knowledge proposals integrated with the existing approval-gated SQLite store;
- explicit feedback capture and approval UI.

### Phase D — Skills and agent lifecycle
- skill manifests, sandbox, tests and version/rollback;
- capability gap and role-overlap analysis;
- new-agent proposals and approval-controlled lifecycle.

### Phase E — Continuous evaluation and local models
- versioned reference-audio benchmark suite;
- agent quality scorecards and regression gates;
- optional local model adapter, Apple Silicon performance testing and visible routing;
- only then evaluate whether fine-tuning is justified.

## 13. Acceptance criteria

The Agent HQ is not complete until:
- a user can open a direct chat with each active agent and see that agent's identity and memory policy;
- group discussions and delegation are visible and bounded, with no infinite agent loops;
- private memory cannot be read across roles without explicit sharing;
- only approved, versioned knowledge is used as trusted knowledge;
- every external research claim has source URL, title and retrieval date;
- prompt-injection tests prove that retrieved content cannot alter policy or permissions;
- agents can propose skills and agents, but cannot activate or retire them without approval;
- skill updates pass sandbox, security and regression tests and can be rolled back;
- benchmark results show changes in quality rather than relying on self-reported agent scores;
- provider/model, usage limits and external data transfer are visible;
- local DSP measurements remain authoritative, and no agent can invent measurements or listening observations;
- the Companion works when Studio One is closed and the VST3 audio callback remains free of model, filesystem and network work;
- privacy, licensing and noncommercial-use constraints are respected.

## 14. Explicit non-goals

- 101 independent, continuously running foundation models.
- Unsupervised modification of model weights or self-rewriting production code.
- Automatic activation/deletion of agents or permission escalation.
- Automatic mastering, destructive audio processing or unsupported plugin control.
- Treating model agreement, user approval or a web page as proof of a technical claim.
- Sending unreleased audio to external providers without a separate explicit opt-in and review.
