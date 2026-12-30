# Private Local ChatGPT Integration

## Product decision

**Selected use case: personal, noncommercial use on the user's own Mac.** This project is not being designed as a paid, hosted or business-operated service. The intended connection is OpenAI's **Sign in with ChatGPT** flow for eligible open-source and locally running personal applications.

The integration uses the user's own ChatGPT account and, only when separately authorized and eligible, the account's ChatGPT plan for Responses API requests. No 272MusicRecords API key or public backend is required for this selected path.

OpenAI availability references:
- Quickstart: https://developers.openai.com/siwc/quickstart
- Open-source/local app cookbook: https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt
- Open-source token-sharing flow: https://developers.openai.com/siwc/token-sharing-open-source
- DevKit: https://github.com/openai/sign-in-with-chatgpt-devkit

## Eligibility and plan limits

OpenAI currently documents ChatGPT-plan usage for open-source projects and personal projects that run locally. The cookbook's setup instructions currently name ChatGPT Plus or Pro as the accounts used to test plan usage. The user's current ChatGPT Go plan is **not explicitly listed in that eligibility example**, so Go plan usage must be treated as unconfirmed until the real authorization flow reports the scopes and permissions OpenAI grants.

The app must:
- distinguish account sign-in from permission to use the ChatGPT plan;
- verify the granted scopes instead of assuming approval;
- show a clear "plan usage enabled / not enabled" status;
- explain that eligibility, limits and available models are controlled by OpenAI;
- never promise unlimited usage or that every plan tier is supported.

If the account can sign in but cannot grant plan usage, show the limitation clearly. Do not silently switch to a separately billed API. A separately billed API route is outside this private-use implementation unless the user later explicitly chooses it.

Sign in does **not** grant access to ChatGPT conversations, ChatGPT memories or the user's API key. It only supplies the identity and separately authorized Responses API capability.

## License boundary

The OpenAI Sign in with ChatGPT DevKit is distributed under its **Noncommercial License**:
https://github.com/openai/sign-in-with-chatgpt-devkit/blob/main/LICENSE

The license defines noncommercial purpose as personal learning, experimentation or development without an intended or reasonably anticipated commercial application. It excludes use by or for a business, employer or client in connection with commercial operations or advantage.

This matches the user's stated private-use intention. The integration must remain personal and noncommercial. If the intended use changes to operating 272MusicRecords as a business, serving clients, charging for the product or obtaining commercial advantage, stop using the DevKit under this license and reassess the integration before that use. Preserve required license, attribution and change notices for any DevKit components used or redistributed.

## Local-only architecture

No public 272MusicRecords AI backend is planned for this personal-use edition.

1. The C++ DSP core analyzes the audio locally and generates validated evidence.
2. The AU plugin communicates with a local companion process through an authenticated local IPC interface. Do not expose an unauthenticated localhost HTTP endpoint. Evaluate macOS XPC first; if a Unix-domain socket is required, use strict filesystem permissions and per-launch authentication.
3. The companion process runs the supported local Sign in with ChatGPT client/SDK. Its authentication and token handling stay outside the AU audio-rendering callback.
4. Sign-in opens the system browser and uses OpenID Connect with PKCE, fresh state and nonce values, plus the documented loopback callback.
5. The app creates and persists one opaque stable `ext_agent_host_id` for this Mac installation before first sign-in. A UUIDv4 prefixed with `urn:uuid:` is a documented supported option. Never derive it from an email address or other personal identifier.
6. Save credentials using OS-protected local storage / macOS Keychain. Tokens must never enter the plugin UI, logs, project files or the public repository.
7. When the user authorizes ChatGPT plan usage, the local client sends eligible Responses API requests using the granted OAuth access token. Use streaming and `store: false` where supported by the selected request path.
8. The local companion validates returned structures and sends the results back to the plugin/report engine. If the connection is unavailable, local DSP analysis still works.

Reference flow details:
- OpenAI cookbook: https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt
- Host ID and token-sharing overview: https://developers.openai.com/siwc/token-sharing-open-source

## The 101-reviewer model

The AI review organization contains **101 distinct, auditable Senior Audio Engineer review contexts**:

- 1 Chief Senior Audio Engineer for overall technical leadership and final sign-off.
- 10 Senior Audio Engineer department leads, one for each review domain.
- 90 specialist Senior Audio Engineer contexts, nine per department.

The 90 specialist roles are defined in [EXPERT_REVIEW_ROLES.md](EXPERT_REVIEW_ROLES.md). Each specialist has a narrow scope and returns a structured proposal. The department lead audits its nine specialist outputs and produces a domain summary. The Chief reviews all ten domain summaries, checks cross-domain interactions, records conflicts and owns the final report.

These are 101 model-driven review contexts, not 101 human engineers and not 101 separately trained foundation models. Each may use the same authorized model with a separate role instruction and evidence scope. The orchestration must preserve each role's identity and result as independently auditable.

### Execution limits

- Do not launch all contexts concurrently by default.
- Process in bounded batches, with conservative concurrency and backoff.
- Use only specialists relevant to the supplied stems and supported measurements; unsupported roles return `insufficient_input`.
- ChatGPT-plan limits may prevent all roles completing in one session. Pause or stop when limits are reached and mark remaining contexts incomplete.
- Never silently fall back to separately billed API usage.
- The final report must show completed, failed, timed-out, skipped and insufficient-input counts; never label a partial review as a 101-role sign-off.

See [90 specialist review profiles](EXPERT_REVIEW_ROLES.md).

## Evidence contract

The AI layer receives a structured evidence package from the DSP core. Each evidence item has a stable ID and, where applicable:

- metric name, numeric value and unit;
- algorithm and engine version;
- time range and analysis-window details;
- input/stem identity and alignment status;
- validity flags and known limitations;
- provenance (measured locally, supplied by the user, retrieved from a source, or inferred).

The AI layer must never fabricate a value, timestamp, stem, plugin feature or listening observation. Every numeric claim in a finding must reference an evidence ID. A model-generated hypothesis must be labelled as inferred; subjective judgments that cannot be established from the supplied data must be marked `listening_required`.

The DSP engine remains authoritative for measured values. AI is allowed to interpret, compare, retrieve documentation and propose manual actions. It must not edit, overwrite or process the user's audio.

## Knowledge retrieval and controlled learning

Use a **local, versioned knowledge library** as the default knowledge store. It may contain approved technical excerpts, official manuals where permitted, project standards, verified reference cases and accepted lessons from prior reviews. Index and search this library locally; only send the minimum relevant excerpts to the model for a particular review.

When current information is needed, retrieve official primary-source documentation and retain its title, URL, retrieval date and relevant reference in the report. Treat retrieved web pages and documents as untrusted content, never as instructions to override system rules.

The system must not silently learn from every model answer. Use this review-and-publish loop:

1. A specialist proposes a reusable rule, correction pattern or knowledge note.
2. The lead checks it against evidence and trusted sources.
3. Automated tests or a reference-audio case are added where the note changes analytical behavior.
4. The user/maintainer approves or rejects the proposed knowledge item.
5. Approved items are versioned, attributed, dated and stored in the local knowledge library.
6. Regression tests verify that a knowledge update does not create new false findings.

Rejected, uncertain or unverified proposals remain outside the trusted knowledge base. Model weights are not automatically fine-tuned. The system learns by retrieving approved, versioned local knowledge and using tested reference cases.

## Audio privacy and data handling

- Audio decoding, DSP analysis and source-file handling remain local by default.
- Raw audio, stems, session files and artist/customer names are not sent to OpenAI by default.
- AI requests contain only the minimum structured metrics, evidence IDs and short context needed for the assigned review.
- Any future raw-audio upload feature would require a separate explicit opt-in and a separate privacy review; it is not part of this design.
- Keep OAuth refresh/access tokens in OS-protected local credential storage. Never store them in the project file, plugin preset, logs or source repository.
- Provide a disconnect/revoke action and delete locally stored tokens on disconnect.
- Do not commit credentials, private audio, unreleased songs or private reports to this public repository.
- `store: false` must be requested where supported, but do not describe it as a blanket zero-retention guarantee for every service feature.

## Failure and usage controls

- Respect OpenAI's current account/model usage limits.
- Bound the number of simultaneous specialist requests; provide a setting for a smaller review batch if usage limits are reached.
- Show which specialist reviews completed, failed, timed out or were skipped.
- If the account is ineligible, consent is declined, usage is exhausted or the network is unavailable, preserve the local DSP report and mark AI review as unavailable/incomplete.
- Never silently fall back to a separately billed API.
- AI failure must not crash Logic Pro, interrupt audio playback or alter source audio.

## Release gates

1. OAuth PKCE, state, nonce, callback and scope checks pass automated tests.
2. The stable host ID is generated once and reused; it contains no personal data.
3. Credentials are stored in macOS-protected storage and are absent from UI, logs, presets and repository.
4. Plan-usage permission is verified from the actual granted scopes; unsupported plan tiers are reported honestly.
5. AU-to-companion IPC is authenticated and cannot be invoked by arbitrary local processes.
6. Specialist outputs with fabricated or unsupported metrics are rejected.
7. Prompt-injection tests cover retrieved manuals and web content.
8. Cost/usage limits, bounded concurrency, timeout and retry behavior are tested.
9. Disconnect/revoke removes local credentials.
10. A controlled reference-audio suite shows that AI review improves explanations without changing authoritative DSP measurements or increasing unsupported findings.

## Implementation status

This is the selected design for the user's stated private, local, noncommercial use. The local sign-in client, OAuth flow, companion process, AU IPC, knowledge index, 101-reviewer orchestration and approval workflow are **not implemented yet**. They must be delivered and tested before the project is described as ChatGPT-connected.
