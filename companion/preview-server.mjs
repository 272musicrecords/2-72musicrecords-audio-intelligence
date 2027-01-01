import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const companionDir = dirname(fileURLToPath(import.meta.url));
const htmlPath = join(companionDir, "renderer", "index.html");
const rendererScriptTag = '<script src="renderer.js" defer></script>';
const previewScriptTag = '<script src="/__preview/mock-preload.js" defer></script>\n  ' + rendererScriptTag;
const routes = new Map([
  ["/", { path: htmlPath, type: "text/html; charset=utf-8", html: true }],
  ["/index.html", { path: htmlPath, type: "text/html; charset=utf-8", html: true }],
  ["/styles.css", { path: join(companionDir, "renderer", "styles.css"), type: "text/css; charset=utf-8" }],
  ["/renderer.js", { path: join(companionDir, "renderer", "renderer.js"), type: "text/javascript; charset=utf-8" }],
  ["/__preview/mock-preload.js", { path: join(companionDir, "preview", "mock-preload.js"), type: "text/javascript; charset=utf-8" }],
]);

function send(response, status, body, type, method) {
  const bytes = Buffer.from(body);
  response.writeHead(status, {
    "content-type": type,
    "content-length": bytes.byteLength,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  response.end(method === "HEAD" ? undefined : bytes);
}

async function handleRequest(request, response) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("allow", "GET, HEAD");
    send(response, 405, "Method not allowed\n", "text/plain; charset=utf-8", request.method);
    return;
  }

  let pathname;
  try {
    pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  } catch {
    send(response, 400, "Bad request\n", "text/plain; charset=utf-8", request.method);
    return;
  }
  if (pathname === "/favicon.ico") {
    response.writeHead(204, { "cache-control": "no-store" });
    response.end();
    return;
  }

  const route = routes.get(pathname);
  if (!route) {
    send(response, 404, "Not found\n", "text/plain; charset=utf-8", request.method);
    return;
  }

  try {
    let body = await readFile(route.path);
    if (route.html) {
      const source = body.toString("utf8");
      if (source.split(rendererScriptTag).length !== 2) {
        send(response, 500, "Preview injection point missing\n", "text/plain; charset=utf-8", request.method);
        return;
      }
      body = Buffer.from(source.replace(rendererScriptTag, previewScriptTag));
    }
    response.writeHead(200, {
      "content-type": route.type,
      "content-length": body.byteLength,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch (error) {
    console.error("Preview asset read failed:", error?.message ?? error);
    send(response, 500, "Preview asset unavailable\n", "text/plain; charset=utf-8", request.method);
  }
}

export function startPreviewServer(port = 4173) {
  const server = createServer(handleRequest);
  return new Promise((resolveServer, rejectServer) => {
    const fail = (error) => {
      server.close();
      rejectServer(error);
    };
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", fail);
      resolveServer(server);
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const requestedPort = process.env.AIA_PREVIEW_PORT === undefined ? 4173 : Number(process.env.AIA_PREVIEW_PORT);
  try {
    const server = await startPreviewServer(requestedPort);
    const address = server.address();
    console.log(`Analyzer preview: http://127.0.0.1:${address.port}/`);
    console.log("Loopback only. No Electron, OAuth, plan usage, or analysis backend is connected.");
  } catch (error) {
    console.error(`Could not start preview server: ${error?.message ?? error}`);
    process.exitCode = 1;
  }
}
