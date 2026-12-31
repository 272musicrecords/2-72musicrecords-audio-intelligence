import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_BASE_URL,
  listLocalModels,
  normalizeLocalAIBaseUrl,
  requestLocalChatCompletion,
} from "../companion/local-ai.mjs";

test("local AI endpoint accepts loopback only", () => {
  assert.equal(normalizeLocalAIBaseUrl(DEFAULT_BASE_URL), DEFAULT_BASE_URL);
  assert.equal(normalizeLocalAIBaseUrl("http://localhost:1234"), "http://localhost:1234/v1");
  assert.equal(normalizeLocalAIBaseUrl("http://[::1]:1234/v1"), "http://[::1]:1234/v1");
  assert.throws(() => normalizeLocalAIBaseUrl("https://127.0.0.1:1234/v1"), /localhost/);
  assert.throws(() => normalizeLocalAIBaseUrl("http://192.168.1.12:1234/v1"), /localhost/);
  assert.throws(() => normalizeLocalAIBaseUrl("http://example.com:1234/v1"), /localhost/);
  assert.throws(() => normalizeLocalAIBaseUrl("http://user:pass@127.0.0.1:1234/v1"), /localhost/);
  assert.throws(() => normalizeLocalAIBaseUrl("http://127.0.0.1:1234/v1?token=secret"), /localhost/);
  assert.throws(() => normalizeLocalAIBaseUrl("http://127.0.0.1:1234/admin"), /localhost/);
});

test("model discovery reads only models exposed by the local LM Studio API", async () => {
  const calls = [];
  const models = await listLocalModels(DEFAULT_BASE_URL, {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({
        data: [
          { id: "mlx-community/Qwen3.5-9B-MLX-4bit", name: "Qwen 3.5 9B" },
          { id: "local/test-model" },
          { id: "local/test-model" },
          { name: "missing-id" },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, DEFAULT_BASE_URL + "/models");
  assert.equal(calls[0].options.method, "GET");
  assert.deepEqual(models, [
    { slug: "mlx-community/Qwen3.5-9B-MLX-4bit", displayName: "Qwen 3.5 9B" },
    { slug: "local/test-model", displayName: "local/test-model" },
  ]);
});

test("local completion uses JSON mode and sends no cloud credential", async () => {
  let request;
  const result = await requestLocalChatCompletion({
    baseUrl: DEFAULT_BASE_URL,
    model: "local/test-model",
    instructions: "Return a JSON object.",
    input: "Review this numeric evidence.",
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({
        choices: [{ message: { content: '```json\n{"status":"no_finding","summary":"Checked."}\n```' } }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  assert.equal(request.url, DEFAULT_BASE_URL + "/chat/completions");
  assert.equal(request.body.model, "local/test-model");
  assert.equal(request.body.response_format.type, "json_object");
  assert.equal(request.body.messages[0].role, "system");
  assert.equal(request.body.messages[1].role, "user");
  assert.equal(request.options.headers.Authorization, undefined);
  assert.deepEqual(result, { status: "no_finding", summary: "Checked." });
});

test("local JSON extraction tolerates a Qwen thinking block and braces inside strings", async () => {
  const result = await requestLocalChatCompletion({
    baseUrl: DEFAULT_BASE_URL,
    model: "local/test-model",
    instructions: "Return a JSON object.",
    input: "Evidence.",
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{
        message: {
          content: '<think>Need keep the schema exact.</think> Result: {"summary":"A brace } is just text.","status":"no_finding"}',
        },
      }],
    }), { status: 200 }),
  });
  assert.equal(result.summary, "A brace } is just text.");
});

test("local provider reports an unloaded model and rejects non-JSON responses", async () => {
  await assert.rejects(
    requestLocalChatCompletion({
      baseUrl: DEFAULT_BASE_URL,
      model: "missing-model",
      instructions: "System",
      input: "Input",
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: "model not loaded" } }), { status: 400 }),
    }),
    /HTTP 400/,
  );
  await assert.rejects(
    requestLocalChatCompletion({
      baseUrl: DEFAULT_BASE_URL,
      model: "local/test-model",
      instructions: "System",
      input: "Input",
      fetchImpl: async () => new Response(JSON.stringify({
        choices: [{ message: { content: "not JSON" } }],
      }), { status: 200 }),
    }),
    /kein gültiges JSON-Objekt/,
  );
});
