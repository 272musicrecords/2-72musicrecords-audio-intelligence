const DEFAULT_BASE_URL = "http://127.0.0.1:1234/v1";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export function normalizeLocalAIBaseUrl(value) {
  if (typeof value !== "string" || value.length > 200) {
    throw new Error("Die lokale LM-Studio-Adresse ist ungültig.");
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Bitte eine gültige lokale LM-Studio-Adresse eingeben.");
  }
  const allowedHosts = new Set(["127.0.0.1", "localhost", "::1"]);
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    url.protocol !== "http:" ||
    !allowedHosts.has(hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/", "/v1", "/v1/"].includes(url.pathname)
  ) {
    throw new Error("Aus Sicherheitsgründen sind nur HTTP-Verbindungen zu localhost erlaubt.");
  }
  return url.origin + "/v1";
}

function endpoint(baseUrl, path) {
  const base = normalizeLocalAIBaseUrl(baseUrl);
  return base + "/" + path.replace(/^\/+/, "");
}

async function readJsonResponse(response, operation) {
  if (!response.ok) {
    const detail = response.status === 404
      ? "Endpunkt nicht gefunden. Prüfe, ob der lokale LM-Studio-Server gestartet ist."
      : "HTTP " + response.status;
    throw new Error(operation + ": " + detail);
  }
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) {
    throw new Error("Die lokale KI-Antwort überschreitet das zulässige Größenlimit.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("LM Studio hat keine gültige JSON-Antwort geliefert.");
  }
}

export async function listLocalModels(
  baseUrl = DEFAULT_BASE_URL,
  { fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(endpoint(baseUrl, "models"), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    const data = await readJsonResponse(response, "LM-Studio-Modellliste");
    if (!Array.isArray(data?.data)) {
      throw new Error("LM Studio hat keine Modellliste im erwarteten Format geliefert.");
    }
    const seen = new Set();
    return data.data.flatMap((model) => {
      const id = typeof model?.id === "string" ? model.id.trim() : "";
      if (!id || id.length > 240 || seen.has(id)) return [];
      seen.add(id);
      return [{
        slug: id,
        displayName: typeof model.name === "string" && model.name.trim() ? model.name.trim() : id,
      }];
    });
  } finally {
    clearTimeout(timer);
  }
}

function extractJsonObject(value) {
  if (typeof value !== "string") throw new Error("Die lokale KI hat keinen Text zurückgegeben.");
  let text = value.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  text = text.replace(/^\uFEFF/, "");
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(text);
  if (fenced) text = fenced[1].trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // Some local models add a short preamble. Recover exactly one balanced JSON object.
  }
  const start = text.indexOf("{");
  if (start < 0) throw new Error("Die lokale KI-Antwort enthält kein gültiges JSON-Objekt.");
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(text.slice(start, index + 1));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        } catch {
          break;
        }
      }
    }
  }
  throw new Error("Die lokale KI-Antwort enthält kein gültiges JSON-Objekt.");
}

export async function requestLocalChatCompletion({
  baseUrl = DEFAULT_BASE_URL,
  model,
  instructions,
  input,
  signal,
  fetchImpl = globalThis.fetch,
  timeoutMs = 210000,
  maxTokens = 4096,
} = {}) {
  const normalizedBaseUrl = normalizeLocalAIBaseUrl(baseUrl);
  if (typeof model !== "string" || !model.trim() || model.length > 240) {
    throw new Error("Bitte zuerst ein lokales Modell in LM Studio laden und auswählen.");
  }
  if (typeof instructions !== "string" || !instructions.trim() ||
      typeof input !== "string" || !input.trim()) {
    throw new Error("Der lokale Review-Auftrag ist unvollständig.");
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const response = await fetchImpl(normalizedBaseUrl + "/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: input },
      ],
      temperature: 0.1,
      max_tokens: Math.min(Math.max(maxTokens, 256), 8192),
      response_format: { type: "json_object" },
    }),
    signal: requestSignal,
  });
  const result = await readJsonResponse(response, "Lokale KI-Anfrage");
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("LM Studio hat keinen Antworttext zurückgegeben. Prüfe das geladene Modell.");
  }
  return extractJsonObject(content);
}

export { DEFAULT_BASE_URL };
