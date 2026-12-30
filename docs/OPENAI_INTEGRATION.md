# OpenAI / ChatGPT Knowledge Integration

## Purpose

Connect the 272MusicRecords Audio Intelligence review system to OpenAI models so the planned **1 lead Senior Audio Engineer instance plus 50 specialist instances** can retrieve current technical information, consult the project's verified knowledge base and explain findings in a consistent, evidence-led way.

This integration is an AI reasoning and knowledge-retrieval layer. It does not replace the deterministic DSP engine, and it does not turn model output into a measurement.

## Connection options: ChatGPT account or OpenAI API

The connection route must match how the product is distributed and operated. Do not assume that a public GitHub repository automatically qualifies for every open-source integration.

### Option A — Sign in with ChatGPT for an eligible local open-source app

OpenAI documents a **Sign in with ChatGPT** flow for open-source applications that run locally. When the application is eligible and the user grants the separate plan-usage permission, model requests can use the user's ChatGPT plan through OAuth-issued credentials, without the user creating an API key.

- Show a **Continue with ChatGPT** connection action.
- Separate account sign-in from permission to use the user's ChatGPT plan.
- Use PKCE and the documented local callback flow; store tokens only in protected local credential storage.
- The user must be able to see connection status, granted plan-usage permission, available models and a link to manage usage.
- This does not grant access to the user's ChatGPT conversations or memories.
- Plan eligibility and usage limits are determined by OpenAI and the user's account; never promise unlimited or included use.

Official references:
- Sign in with ChatGPT quickstart: https://developers.openai.com/siwc/quickstart
- Open-source app integration guide: https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt
- OpenAI Sign in with ChatGPT DevKit: https://github.com/openai/sign-in-with-chatgpt-devkit

**License restriction:** The published OpenAI DevKit is under a Noncommercial License. Its code must not be copied, linked or redistributed as part of a business product used for commercial advantage without a separate written agreement. Before relying on that DevKit, confirm the product's distribution and business status and obtain any required permission. This repository being public is not, by itself, proof that the product qualifies.

### Option B — Standard OpenAI API for commercial operation

For a commercial product or service without approved ChatGPT-plan sharing, use the Responses API with an API project owned by 272MusicRecords.

- Keep the API key only in a protected backend secret store; never embed it in the AU binary or expose it to client-side code.
- The plugin/local analysis core calls a 272MusicRecords service; that service calls OpenAI.
- API usage is billed separately from a ChatGPT subscription and depends on model, tokens, tools and storage.
- Apply per-analysis budgets, account-level spend limits, bounded concurrency and usage reporting.

### Product decision

The repository currently documents both routes but has not implemented either. Before coding authentication, confirm whether the first release is strictly a local open-source tool or a commercial 272MusicRecords product/service. Do not copy the DevKit into this commercial repository without written licensing clearance. If commercial use is intended and ChatGPT-plan sharing is not approved, use the standard API route.

For either route, use the OpenAI **Responses API** for model requests and keep the provider adapter separate from the C++ DSP core. Responses supports tools such as File Search, web search and function calling. New integrations should use Responses rather than starting with the legacy Chat Completions interface.

Official API references:
- Responses API migration and capabilities: https://developers.openai.com/api/docs/guides/migrate-to-responses
- Tools overview: https://developers.openai.com/api/docs/guides/tools
- File Search: https://developers.openai.com/api/docs/guides/tools-file-search
- Function calling: https://developers.openai.com/api/docs/guides/function-calling
- API data controls: https://developers.openai.com/api/docs/guides/your-data

## The 51-reviewer model

The orchestration layer will represent the full review team as 51 distinct, auditable review contexts:

1. One lead Senior Audio Engineer instance owns the final review.
2. Fifty specialist Senior Audio Engineer instances each receive their own role definition, relevant evidence and restricted task.
3. Specialists return structured proposals, not unquestionable facts.
4. The lead checks evidence references, removes duplicates, records disagreements and rejects unsupported claims.
5. The final report is produced only after required specialists have returned or have been explicitly marked unavailable.

These are 51 model-driven review instances/tasks, not 51 human engineers and not 51 separately trained foundation models. They may use the same selected OpenAI model with different role instructions. Concurrency, retries, timeouts and API spend must be bounded.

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

## Knowledge retrieval and learning

Use two distinct knowledge paths:

### A. Retrieval at analysis time

- Curated technical documents, verified manuals, project standards and approved reference cases are indexed for semantic retrieval.
- OpenAI File Search / vector stores may provide hosted retrieval for approved documents.
- Web search may be enabled for up-to-date manufacturer documentation and technical references.
- Prefer primary sources: official DAW/plugin manuals, manufacturer documentation, standards bodies and reputable technical publications.
- Every external source used in a report must retain its title, URL, retrieval date and relevant passage/reference. The report must distinguish official documentation from secondary commentary.
- A missing or inaccessible source must be reported; the model must not pretend it checked it.

### B. Controlled project learning

The system must not silently learn from every model answer. Use this review-and-publish loop:

1. A specialist proposes a reusable rule, correction pattern or knowledge note.
2. The lead checks it against evidence and trusted sources.
3. Automated tests or a reference-audio case are added where the note changes analytical behavior.
4. A human maintainer approves or rejects the proposed knowledge item.
5. Approved items are versioned, attributed, dated and published to the project's knowledge base.
6. Regression tests verify that a knowledge-base update does not create new false findings.

Rejected, uncertain or unverified proposals remain out of the trusted knowledge base. Model weights are not fine-tuned automatically by this process; the project learns through a controlled, versioned retrieval library and test corpus.

## Security and audio privacy

- Never put an OpenAI API key in the AU plugin binary, desktop UI, source repository, public configuration, log output or client-side code.
- For API-key authentication, keep the key in a protected backend secret store or protected environment variable and rotate it if exposed. For ChatGPT-plan OAuth, keep refresh/access tokens in OS-protected local credential storage and never pass them to the UI layer or logs.
- Do not copy or redistribute the OpenAI Sign in with ChatGPT DevKit under its Noncommercial License for a commercial business purpose without a separate written agreement.
- Do not commit `.env` files, API keys, customer audio, unreleased songs, stems or private reports to this public repository.
- Default behavior: audio is analyzed locally; the AI service receives only the minimum structured metrics and evidence summaries needed for its task.
- Sending raw audio or stems to an external AI service must be a separate, explicit opt-in with a clear explanation of what is sent and why. It is not part of the default workflow.
- Minimize or pseudonymize artist, customer and project identifiers before transmission.
- Define retention and deletion for prompts, reports, retrieved documents and vector-store files before launch. `store: false` should be used for eligible transient Responses requests where compatible, but it does not by itself establish zero retention for every API tool or stored vector-store document.
- OpenAI states that API data is not used to train its models by default unless the customer opts in. This is not the same as a blanket zero-retention promise; review the current endpoint- and feature-specific retention rules before release.

Data policy reference: https://developers.openai.com/api/docs/guides/your-data

## Cost and availability controls

Standard API-key use is billed separately from a ChatGPT subscription. Sign in with ChatGPT may let an eligible user use their plan only when OpenAI permits the app and the user explicitly grants plan-usage permission; plan limits still apply. Model, token, tool and storage use can incur charges. Therefore:

- configure a hard per-analysis budget and maximum token/request limits;
- use bounded concurrency for the 50 specialists;
- cache stable documentation retrieval and repeated queries;
- only send each specialist the evidence relevant to its profile;
- expose estimated/actual AI usage to the operator;
- fail closed: when the API is unavailable or the budget is reached, preserve the local DSP report and mark AI review as incomplete;
- never claim that all 51 reviews completed unless completion states confirm it.

Billing reference: https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform
Sign in with ChatGPT plan-use reference: https://learn.chatgpt.com/docs/sign-in-with-chatgpt

## Failure handling

The AI connection is optional to the local DSP analysis pipeline. Handle network errors, authentication failures, rate limits, timeouts, malformed model output and unavailable retrieval sources explicitly. Validate all model output against a strict schema before it can enter the final report. An invalid response is rejected or retried within limits; it is never silently accepted.

A model outage must not crash Logic Pro, interrupt audio playback or alter the source audio. The report must clearly identify which specialist reviews completed, failed, timed out or were skipped.

## Release gates for this integration

1. Backend API-key isolation and secret scanning pass.
2. Request/response schemas and evidence-reference validation have automated tests.
3. Prompt-injection tests verify that retrieved documents and web pages are treated as untrusted data, not instructions.
4. Specialist outputs with fabricated or unsupported metrics are rejected in tests.
5. Source attribution and citations are validated.
6. Cost, concurrency, timeout and retry limits are tested.
7. Customer-audio transmission is disabled by default and opt-in behavior is tested.
8. A controlled reference-audio suite demonstrates that AI review improves explanations without changing DSP measurements or increasing unsupported findings.
9. API failure leaves the local analysis and report generation usable.

## Implementation status

This document defines the integration design only. The ChatGPT sign-in/API authentication, Responses API adapter, retrieval index, 51-agent orchestration, approval workflow and UI controls are **not implemented yet**. They must be delivered and tested as separate milestones before the product is described as ChatGPT-connected.
