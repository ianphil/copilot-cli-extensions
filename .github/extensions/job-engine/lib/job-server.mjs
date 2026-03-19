import { createServer } from "node:http";

export function createJobServer(jobStore, log) {
  let server = null;
  let port = null;
  let executeJob = null; // set via bindExecutor()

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
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
        catch { reject(new Error("invalid json")); }
      });
      req.on("error", reject);
    });
  }

  async function handleCreateJob(req, res) {
    let body;
    try { body = await readBody(req); }
    catch { return jsonResponse(res, 400, { error: "Invalid JSON body" }); }

    const input = body.input;
    if (!input || typeof input !== "string") {
      return jsonResponse(res, 400, { error: "Missing required field: input (string)" });
    }

    const job = jobStore.create(input);
    jsonResponse(res, 201, { id: job.id });

    // Fire-and-forget execution
    if (executeJob) {
      const prompt = body.instructions
        ? `[System instructions: ${body.instructions}]\n\n${input}`
        : input;
      executeJob(job.id, prompt).catch((err) => {
        log.error(`job ${job.id} execution error:`, err.message);
      });
    }
  }

  function handleGetJob(req, res, jobId) {
    const job = jobStore.get(jobId);
    if (!job) return jsonResponse(res, 404, { error: "Job not found", id: jobId });
    jsonResponse(res, 200, job);
  }

  function handleListJobs(_req, res) {
    jsonResponse(res, 200, { jobs: jobStore.list() });
  }

  function handleHealth(_req, res) {
    jsonResponse(res, 200, {
      status: "ok",
      session: "connected",
      port,
      job_count: jobStore.list().length,
      uptime: process.uptime(),
      timestamp: Date.now(),
    });
  }

  function handleRequest(req, res) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const path = url.pathname;

    log.debug(`${req.method} ${path}`);

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders());
      return res.end();
    }

    if (path === "/health" && req.method === "GET") return handleHealth(req, res);
    if (path === "/jobs" && req.method === "GET") return handleListJobs(req, res);
    if (path === "/jobs" && req.method === "POST") return handleCreateJob(req, res);

    // Match /jobs/:id
    const jobMatch = path.match(/^\/jobs\/([^/]+)$/);
    if (jobMatch && req.method === "GET") return handleGetJob(req, res, jobMatch[1]);

    jsonResponse(res, 404, {
      error: "Not found",
      endpoints: {
        "POST /jobs": "Create a new job",
        "GET /jobs/:id": "Get job status",
        "GET /jobs": "List all jobs",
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
        server.close(() => { server = null; port = null; resolve(); });
      });
    },

    bindExecutor(fn) {
      executeJob = fn;
    },

    getPort() { return port; },
    isRunning() { return server !== null; },
  };
}
