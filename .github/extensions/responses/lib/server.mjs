import { createServer, request } from "node:http";
import {
  normalizeInput,
  buildResponse,
  build202Response,
} from "./responses.mjs";
import { readSharedConfig } from "./shared-config.mjs";

/**
 * Creates an HTTP server that bridges external clients to the Copilot session
 * via an OpenAI Responses API–compatible interface.
 *
 * Endpoints:
 *   POST /v1/responses  — OpenAI Responses API (LRO — returns 202 Accepted)
 *   GET  /v1/jobs/:id   — proxy to job-engine for job status
 *   GET  /health        — liveness check
 *   GET  /history       — recent conversation history
 *
 * Session methods are bound once via bindSession() after joinSession() resolves.
 * The server only exists while a session is active (process = lifecycle unit).
 */
export function createChatApiServer(log) {
  let server = null;
  let port = null;
  let session = null;

  function corsHeaders() {
    return {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
  }

  function jsonResponse(res, status, body) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      ...corsHeaders(),
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload),
    });
    res.end(payload);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString()));
        } catch {
          reject(new Error("invalid json"));
        }
      });
      req.on("error", reject);
    });
  }

  async function handleHistory(req, res) {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const limit = parseInt(url.searchParams.get("limit"), 10) || 0;
      let messages = await session.getMessages();
      if (limit > 0) {
        messages = messages.slice(-limit);
      }
      jsonResponse(res, 200, { messages });
    } catch (err) {
      jsonResponse(res, 500, { error: err.message });
    }
  }

  function handleHealth(_req, res) {
    jsonResponse(res, 200, {
      status: "ok",
      session: "connected",
      port,
      uptime: process.uptime(),
      timestamp: Date.now(),
    });
  }

  // ---------------------------------------------------------------------------
  // HTTP client helper for job-engine requests
  // ---------------------------------------------------------------------------

  function httpRequest(port, method, path, body) {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const opts = {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: { "Content-Type": "application/json" },
      };
      if (payload) opts.headers["Content-Length"] = Buffer.byteLength(payload);

      const req = request(opts, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) });
          } catch {
            reject(new Error("Invalid response from job-engine"));
          }
        });
      });
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  // ---------------------------------------------------------------------------
  // OpenAI Responses API — POST /v1/responses (LRO)
  // ---------------------------------------------------------------------------

  async function handleResponses(req, res) {
    let body;
    try {
      body = await readBody(req);
    } catch {
      return jsonResponse(res, 400, {
        error: { type: "invalid_request_error", message: "Invalid JSON body" },
      });
    }

    const input = body.input;
    if (input === undefined || input === null) {
      return jsonResponse(res, 400, {
        error: {
          type: "invalid_request_error",
          message: "Missing required field: input",
        },
      });
    }

    if (body.stream === true) {
      return jsonResponse(res, 400, {
        error: {
          type: "invalid_request_error",
          message: "Streaming is not supported. All requests use long-running operations (LRO).",
        },
      });
    }

    const config = readSharedConfig();
    const jobEnginePort = config.job_engine_port;
    const rssPort = config.rss_port;

    if (!jobEnginePort) {
      return jsonResponse(res, 503, {
        error: { type: "server_error", message: "Job engine is not available" },
      });
    }

    const prompt = normalizeInput(input, body.instructions);

    try {
      const result = await httpRequest(jobEnginePort, "POST", "/jobs", { input: prompt });

      if (result.status === 201) {
        const jobId = result.body.id;
        const feedUrl = rssPort ? `http://127.0.0.1:${rssPort}/feed/${jobId}` : undefined;
        const jobUrl = `http://127.0.0.1:${jobEnginePort}/jobs/${jobId}`;
        return jsonResponse(res, 202, build202Response(jobId, feedUrl, jobUrl));
      }

      return jsonResponse(res, 502, {
        error: {
          type: "server_error",
          message: "Unexpected response from job-engine",
          detail: result.body,
        },
      });
    } catch (err) {
      return jsonResponse(res, 502, {
        error: {
          type: "server_error",
          message: "Failed to reach job-engine",
          detail: err.message,
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // GET /v1/jobs/:id — proxy to job-engine
  // ---------------------------------------------------------------------------

  async function handleGetJob(req, res, jobId) {
    const config = readSharedConfig();
    const jobEnginePort = config.job_engine_port;

    if (!jobEnginePort) {
      return jsonResponse(res, 503, {
        error: { type: "server_error", message: "Job engine is not available" },
      });
    }

    try {
      const result = await httpRequest(jobEnginePort, "GET", `/jobs/${jobId}`);
      return jsonResponse(res, result.status, result.body);
    } catch (err) {
      return jsonResponse(res, 502, {
        error: {
          type: "server_error",
          message: "Failed to reach job-engine",
          detail: err.message,
        },
      });
    }
  }

  function handleRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const path = url.pathname;

    log.debug(`${req.method} ${path}`);

    // CORS preflight
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders());
      return res.end();
    }

    if (path === "/health" && req.method === "GET") return handleHealth(req, res);
    if (path === "/history" && req.method === "GET") return handleHistory(req, res);
    if (path === "/v1/responses" && req.method === "POST") return handleResponses(req, res);

    // GET /v1/jobs/:id
    const jobMatch = path.match(/^\/v1\/jobs\/([^/]+)$/);
    if (jobMatch && req.method === "GET") return handleGetJob(req, res, jobMatch[1]);

    jsonResponse(res, 404, {
      error: "Not found",
      endpoints: {
        "POST /v1/responses": "OpenAI Responses API (LRO — returns 202)",
        "GET /v1/jobs/:id": "Job status (proxied to job-engine)",
        "GET /history?limit=N": "Conversation history (last N messages, or all)",
        "GET /health": "Health check",
      },
    });
  }

  return {
    start(requestedPort = 0) {
      return new Promise((resolve, reject) => {
        server = createServer(handleRequest);
        server.listen(requestedPort, "127.0.0.1", () => {
          port = server.address().port;
          resolve(port);
        });
        server.on("error", reject);
      });
    },

    stop() {
      return new Promise((resolve) => {
        if (!server) return resolve();
        server.close(() => {
          server = null;
          port = null;
          resolve();
        });
      });
    },

    bindSession(deps) {
      session = deps;
    },

    getPort() {
      return port;
    },

    isRunning() {
      return server !== null;
    },
  };
}
