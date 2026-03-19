import { createServer, request } from "node:http";
import { readSharedConfig } from "./shared-config.mjs";
import { buildRssFeed } from "./rss-builder.mjs";

/**
 * Fetch JSON from a local HTTP endpoint using node:http.
 */
function fetchJson(port, path) {
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: "127.0.0.1", port, path, method: "GET" },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString());
            resolve({ status: res.statusCode, body });
          } catch {
            reject(new Error("Invalid JSON from job-engine"));
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...corsHeaders,
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(body);
}

function xmlResponse(res, statusCode, xml) {
  res.writeHead(statusCode, {
    ...corsHeaders,
    "Content-Type": "application/rss+xml; charset=utf-8",
  });
  res.end(xml);
}

/**
 * Create the RSS HTTP server.
 *
 * @param {object} log - Logger with info, error, debug methods.
 * @returns {{ start: (port: number) => Promise<number>, stop: () => void, getPort: () => number|null, isRunning: () => boolean }}
 */
export function createRssServer(log) {
  let httpServer = null;
  let boundPort = null;

  async function handleFeed(req, res, jobId) {
    const config = readSharedConfig();
    const enginePort = config.job_engine_port;

    if (!enginePort) {
      jsonResponse(res, 502, {
        error: "Job engine port not configured. Is the job-engine extension running?",
      });
      return;
    }

    try {
      const { status, body } = await fetchJson(enginePort, `/jobs/${jobId}`);
      if (status === 404) {
        jsonResponse(res, 404, { error: `Job not found: ${jobId}` });
        return;
      }
      if (status !== 200) {
        jsonResponse(res, 502, {
          error: `Job engine returned status ${status}`,
        });
        return;
      }
      const xml = buildRssFeed(body, enginePort);
      xmlResponse(res, 200, xml);
    } catch (err) {
      log.error("Failed to reach job-engine:", err.message);
      jsonResponse(res, 502, {
        error: "Job engine is unreachable. Is it running?",
      });
    }
  }

  function handleHealth(_req, res) {
    jsonResponse(res, 200, { status: "ok", port: boundPort });
  }

  function handleNotFound(_req, res) {
    jsonResponse(res, 404, {
      error: "Not found",
      endpoints: [
        `GET /feed/:jobId  — RSS 2.0 feed for a job`,
        `GET /health        — Health check`,
      ],
    });
  }

  function handler(req, res) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (req.method !== "GET") {
      handleNotFound(req, res);
      return;
    }

    const feedMatch = pathname.match(/^\/feed\/([^/]+)$/);
    if (feedMatch) {
      handleFeed(req, res, decodeURIComponent(feedMatch[1]));
      return;
    }

    if (pathname === "/health") {
      handleHealth(req, res);
      return;
    }

    handleNotFound(req, res);
  }

  function start(port) {
    return new Promise((resolve, reject) => {
      httpServer = createServer(handler);
      httpServer.listen(port, "127.0.0.1", () => {
        boundPort = httpServer.address().port;
        resolve(boundPort);
      });
      httpServer.on("error", reject);
    });
  }

  function stop() {
    if (httpServer) {
      httpServer.close();
      httpServer = null;
      boundPort = null;
    }
  }

  function getPort() {
    return boundPort;
  }

  function isRunning() {
    return httpServer !== null && httpServer.listening;
  }

  return { start, stop, getPort, isRunning };
}
