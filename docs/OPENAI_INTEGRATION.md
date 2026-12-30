# OpenAI / ChatGPT Knowledge Integration

## Purpose

Connect the 272MusicRecords Audio Intelligence review system to OpenAI models so the planned **1 lead Senior Audio Engineer instance plus 50 specialist instances** can retrieve current technical information, consult the project's verified knowledge base and explain findings in a consistent, evidence-led way.

This integration is an AI reasoning and knowledge-retrieval layer. It does not replace the deterministic DSP engine, and it does not turn model output into a measurement.

## Recommended connection

Use the OpenAI **Responses API** behind a 272MusicRecords-controlled backend service.

- The plugin and local DSP core communicate with our own service contract.
- The backend service authenticates to OpenAI. The OpenAI API key is stored only as a server-side secret.
- The backend sends structured analysis evidence and task-specific instructions to the model.
- The Responses API can use tools such as File Search, web search and function calling. New integrations should use Responses rather than starting with the legacy Chat Completions interface.
- Keep the OpenAI adapter behind a provider interface so that the analysis engine is not permanently coupled to one AI vendor.

Official references:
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
- The API key belongs in a backend secret store or protected environment variable. Rotate it if it is exposed.
- Do not commit `.env` files, API keys, customer audio, unreleased songs, stems or private reports to this public repository.
- Default behavior: audio is analyzed locally; the AI service receives only the minimum structured metrics and evidence summaries needed for its task.
- Sending raw audio or stems to an external AI service must be a separate, explicit opt-in with a clear explanation of what is sent and why. It is not part of the default workflow.
- Minimize or pseudonymize artist, customer and project identifiers before transmission.
- Define retention and deletion for prompts, reports, retrieved documents and vector-store files before launch. `store: false` should be used for eligible transient Responses requests where compatible, but it does not by itself establish zero retention for every API tool or stored vector-store document.
- OpenAI states that API data is not used to train its models by default unless the customer opts in. This is not the same as a blanket zero-retention promise; review the current endpoint- and feature-specific retention rules before release.

Data policy reference: https://developers.openai.com/api/docs/guides/your-data

## Cost and availability controls

OpenAI API use is billed separately from a ChatGPT subscription in the normal API-key workflow. Model, token, tool and storage use can incur charges. Therefore:

- configure a hard per-analysis budget and maximum token/request limits;
- use bounded concurrency for the 50 specialists;
- cache stable documentation retrieval and repeated queries;
- only send each specialist the evidence relevant to its profile;
- expose estimated/actual AI usage to the operator;
- fail closed: when the API is unavailable or the budget is reached, preserve the local DSP report and mark AI review as incomplete;
- never claim that all 51 reviews completed unless completion states confirm it.

Billing reference: https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform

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

This document defines the integration design only. The backend service, Responses API adapter, retrieval index, 51-agent orchestration, approval workflow and UI controls are **not implemented yet**. They must be delivered and tested as separate milestones before the product is described as ChatGPT-connected.
