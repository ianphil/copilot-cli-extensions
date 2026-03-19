import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";

import { JobStore } from "./job-store.mjs";
import { JobQueue } from "./job-queue.mjs";
import { createJobServer } from "./job-server.mjs";

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path, method: "GET" }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function httpPost(port, path, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = request({
      hostname: "127.0.0.1", port, path, method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) });
      });
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function httpPostRaw(port, path, rawBody) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1", port, path, method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(rawBody) },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) });
      });
    });
    req.on("error", reject);
    req.write(rawBody);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// JobStore unit tests
// ---------------------------------------------------------------------------

describe("JobStore", () => {
  it("create() returns a job with correct initial state", () => {
    const store = new JobStore();
    const job = store.create("do something");

    assert.match(job.id, /^job_[a-f0-9]{32}$/);
    assert.equal(job.status, "pending");
    assert.equal(job.input, "do something");
    assert.equal(job.output, null);
    assert.equal(job.error, null);
    assert.ok(job.createdAt);
    assert.ok(job.updatedAt);
    assert.equal(job.statusItems.length, 1);
    assert.equal(job.statusItems[0].title, "Job Created");
  });

  it("get() returns null for unknown ID", () => {
    const store = new JobStore();
    assert.equal(store.get("nonexistent"), null);
  });

  it("get() returns the created job", () => {
    const store = new JobStore();
    const job = store.create("hello");
    const fetched = store.get(job.id);
    assert.deepStrictEqual(fetched, job);
  });

  it("list() returns summary of all jobs (truncated input)", () => {
    const store = new JobStore();
    const shortJob = store.create("short");
    const longInput = "x".repeat(150);
    const longJob = store.create(longInput);

    const list = store.list();
    assert.equal(list.length, 2);

    const short = list.find((j) => j.id === shortJob.id);
    assert.equal(short.input, "short");
    assert.equal(short.status, "pending");
    assert.ok(short.createdAt);
    assert.ok(short.updatedAt);
    // list entries should not contain full job fields
    assert.equal(short.output, undefined);
    assert.equal(short.statusItems, undefined);

    const long = list.find((j) => j.id === longJob.id);
    assert.equal(long.input, "x".repeat(100) + "...");
  });

  it("addStatusItem() appends an item with timestamp", () => {
    const store = new JobStore();
    const job = store.create("test");
    const updated = store.addStatusItem(job.id, "Step 1", "doing stuff");

    assert.equal(updated.statusItems.length, 2);
    assert.equal(updated.statusItems[1].title, "Step 1");
    assert.equal(updated.statusItems[1].description, "doing stuff");
    assert.ok(updated.statusItems[1].timestamp);
  });

  it("addStatusItem() returns null for unknown job", () => {
    const store = new JobStore();
    assert.equal(store.addStatusItem("nope", "t", "d"), null);
  });

  it("setRunning() transitions to running and adds status item", () => {
    const store = new JobStore();
    const job = store.create("run me");
    const updated = store.setRunning(job.id);

    assert.equal(updated.status, "running");
    assert.equal(updated.statusItems.length, 2);
    assert.equal(updated.statusItems[1].title, "Processing Started");
  });

  it("complete() transitions to completed, sets output, adds status item", () => {
    const store = new JobStore();
    const job = store.create("complete me");
    const updated = store.complete(job.id, "result data");

    assert.equal(updated.status, "completed");
    assert.equal(updated.output, "result data");
    assert.equal(updated.statusItems.length, 2);
    assert.equal(updated.statusItems[1].title, "Completed");
    assert.equal(updated.statusItems[1].description, "result data");
  });

  it("fail() transitions to failed, sets error, adds status item", () => {
    const store = new JobStore();
    const job = store.create("fail me");
    const updated = store.fail(job.id, "something broke");

    assert.equal(updated.status, "failed");
    assert.equal(updated.error, "something broke");
    assert.equal(updated.statusItems.length, 2);
    assert.equal(updated.statusItems[1].title, "Failed");
    assert.equal(updated.statusItems[1].description, "something broke");
  });
});

// ---------------------------------------------------------------------------
// Job Server integration tests
// ---------------------------------------------------------------------------

describe("job server", () => {
  let store;
  let server;
  let port;
  const noopLog = { debug() {}, info() {}, warn() {}, error() {} };

  before(async () => {
    store = new JobStore();
    server = createJobServer(store, noopLog);
    server.bindExecutor(async (_jobId, _prompt) => {
      // mock executor — does nothing
    });
    port = await server.start(0);
  });

  after(async () => {
    await server.stop();
  });

  it("POST /jobs creates a job (201, returns { id })", async () => {
    const res = await httpPost(port, "/jobs", { input: "hello world" });
    assert.equal(res.status, 201);
    assert.ok(res.body.id);
    assert.match(res.body.id, /^job_/);

    // Verify job is actually stored
    const job = store.get(res.body.id);
    assert.equal(job.input, "hello world");
  });

  it("POST /jobs with missing input returns 400", async () => {
    const res = await httpPost(port, "/jobs", { prompt: "oops" });
    assert.equal(res.status, 400);
    assert.ok(res.body.error);
  });

  it("POST /jobs with invalid JSON returns 400", async () => {
    const res = await httpPostRaw(port, "/jobs", "not-json{{{");
    assert.equal(res.status, 400);
    assert.ok(res.body.error);
  });

  it("GET /jobs/:id returns the job (200)", async () => {
    const created = store.create("fetch me");
    const res = await httpGet(port, `/jobs/${created.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, created.id);
    assert.equal(res.body.input, "fetch me");
    assert.equal(res.body.status, "pending");
  });

  it("GET /jobs/:id returns 404 for unknown job", async () => {
    const res = await httpGet(port, "/jobs/job_doesnotexist");
    assert.equal(res.status, 404);
    assert.ok(res.body.error);
  });

  it("GET /jobs lists all jobs (200, { jobs: [...] })", async () => {
    const res = await httpGet(port, "/jobs");
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.jobs));
    assert.ok(res.body.jobs.length > 0);
  });

  it("GET /health returns 200 with status, job_count", async () => {
    const res = await httpGet(port, "/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ok");
    assert.equal(typeof res.body.job_count, "number");
    assert.equal(typeof res.body.port, "number");
  });

  it("GET /unknown returns 404 with endpoint listing", async () => {
    const res = await httpGet(port, "/unknown");
    assert.equal(res.status, 404);
    assert.ok(res.body.error);
    assert.ok(res.body.endpoints);
    assert.ok(res.body.endpoints["POST /jobs"]);
    assert.ok(res.body.endpoints["GET /jobs/:id"]);
    assert.ok(res.body.endpoints["GET /jobs"]);
    assert.ok(res.body.endpoints["GET /health"]);
  });
});

// ---------------------------------------------------------------------------
// JobQueue unit tests
// ---------------------------------------------------------------------------

describe("JobQueue", () => {
  it("executes a single job immediately", async () => {
    const queue = new JobQueue();
    let executed = false;

    queue.enqueue("j1", "prompt", async () => { executed = true; });

    // drain is async — wait a tick
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(executed, true);
    assert.equal(queue.isRunning, false);
    assert.equal(queue.getCurrentJobId(), null);
  });

  it("executes multiple jobs sequentially in FIFO order", async () => {
    const queue = new JobQueue();
    const order = [];

    // Use a deferred pattern so we can control when each job finishes
    function deferred() {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      return { promise, resolve };
    }

    const d1 = deferred();
    const d2 = deferred();
    const d3 = deferred();

    queue.enqueue("j1", "p1", async () => { order.push("j1-start"); await d1.promise; order.push("j1-end"); });
    queue.enqueue("j2", "p2", async () => { order.push("j2-start"); await d2.promise; order.push("j2-end"); });
    queue.enqueue("j3", "p3", async () => { order.push("j3-start"); await d3.promise; order.push("j3-end"); });

    // After a tick, j1 should be running, j2 and j3 queued
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(queue.getCurrentJobId(), "j1");
    assert.equal(queue.pending, 2);
    assert.deepEqual(order, ["j1-start"]);

    // Complete j1 — j2 should start
    d1.resolve();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(queue.getCurrentJobId(), "j2");
    assert.equal(queue.pending, 1);
    assert.deepEqual(order, ["j1-start", "j1-end", "j2-start"]);

    // Complete j2 — j3 should start
    d2.resolve();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(queue.getCurrentJobId(), "j3");
    assert.equal(queue.pending, 0);

    // Complete j3 — queue should be idle
    d3.resolve();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(queue.getCurrentJobId(), null);
    assert.equal(queue.isRunning, false);
    assert.deepEqual(order, ["j1-start", "j1-end", "j2-start", "j2-end", "j3-start", "j3-end"]);
  });

  it("continues draining if a job throws", async () => {
    const queue = new JobQueue();
    const results = [];

    queue.enqueue("bad", "p", async () => { throw new Error("boom"); });
    queue.enqueue("good", "p", async () => { results.push("good"); });

    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(results, ["good"]);
    assert.equal(queue.isRunning, false);
  });

  it("reports correct pending count", () => {
    const queue = new JobQueue();
    assert.equal(queue.pending, 0);
    assert.equal(queue.isRunning, false);
  });
});
