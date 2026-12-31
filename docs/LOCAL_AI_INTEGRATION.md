# Local AI Integration — LM Studio

## Product decision

The Companion uses **LM Studio with a local model** as its inference provider. There is no ChatGPT sign-in, ChatGPT-plan sharing, OpenAI API key or hosted inference dependency.

The default endpoint is:

`http://127.0.0.1:1234/v1`

The application accepts only `localhost`, `127.0.0.1` or `::1` HTTP endpoints. LAN addresses, public URLs, credentials in the URL, alternate paths and non-loopback hosts are rejected. The Companion calls the OpenAI-compatible local `/v1/models` and `/v1/chat/completions` routes provided by LM Studio.

LM Studio's publisher states that the application is free for home and workplace use. The application supports Apple Silicon Macs, including M2, and offers local inference via llama.cpp and Apple's MLX runtime:

- LM Studio workplace use: https://lmstudio.ai/blog/free-for-work
- LM Studio system requirements: https://lmstudio.ai/docs/app/system-requirements
- LM Studio local API: https://lmstudio.ai/docs/app
- LM Studio developer API: https://lmstudio.ai/docs/developer

## Recommended model

For an Apple Silicon Mac with at least 16 GB unified memory, the initial quality/performance candidate is:

`mlx-community/Qwen3.5-9B-MLX-4bit`

The published MLX model card lists an approximately 5.95 GB model download, Apple Silicon M1/M2/M3/M4 support and Apache 2.0 licensing inherited from Qwen3.5-9B:

https://huggingface.co/mlx-community/Qwen3.5-9B-MLX-4bit

The model weights are downloaded once. Inference is then local and does not incur per-request provider fees. The model's Apache 2.0 license is separate from the LM Studio app terms and must remain attached to any redistribution of the weights.

LM Studio recommends 16 GB or more RAM. It may run on an 8 GB Mac with smaller models and modest context sizes. Do not select the 9B model on an 8 GB machine without first checking the memory estimate in LM Studio. The exact model must be selected according to the Mac's available unified memory.

## First-time setup on the Mac

1. Install LM Studio for Apple Silicon from https://lmstudio.ai/.
2. Download a suitable Qwen model in the model browser. Start with the 9B 4-bit MLX model only when the Mac has sufficient unified memory; otherwise choose a smaller quantized model.
3. Open the **Developer** tab in LM Studio and start the local server.
4. Keep the server bound to localhost. The default API address is `http://127.0.0.1:1234/v1`.
5. Load the selected model into the local server.
6. In the Companion's Settings page, press **LM Studio verbinden** and select the loaded model.

The Companion does not install LM Studio or download model weights silently. The model and runtime remain under the user's control.

## 101-role review execution

The review hierarchy is unchanged:

- 90 specialist review contexts.
- 10 department-lead review contexts.
- 1 Chief Senior Audio Engineer review context.

These are separately scoped prompts and auditable results, not 101 copies of the model. The same local model handles each role in a serial queue by default to avoid exhausting Apple Silicon unified memory. Each response is validated against the existing JSON contract before it enters the ledger.

The review still requires real evidence. If a specialist needs a vocal stem, beat stem, alignment proof, LUFS, true peak, spectrum or listening observation that has not been supplied or measured, that role must remain `insufficient_input`. The app must never manufacture measurements or a mastering-readiness approval.

## Data handling

- Raw WAV files and live DAW audio buffers are not sent to an AI provider.
- The Companion sends the local model structured DSP evidence, opaque input IDs, supported technical metadata and the role-specific instructions needed for that review.
- Model inference remains on the Mac. No cloud inference endpoint is configured.
- The application updater may contact GitHub for release checks. Model downloads are made from the chosen model host, such as Hugging Face.
- The local inference endpoint is restricted to loopback addresses and does not accept a public or LAN server URL.

## Cost and performance

There are no LM Studio workplace-license fees or per-token inference fees for the local workflow described here. Hardware cost, electricity, disk space and processing time remain the user's responsibility. A 101-context review may take considerably longer than cloud inference on a MacBook M2. One request at a time is the default.

A model being open-weight and locally executable does not prove that its audio-engineering judgments are correct. Release and production use still require reference-audio evaluation, schema validation, evidence traceability and human engineering review.
