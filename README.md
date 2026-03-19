# Copilot Extension System — Job Engine, Responses API & RSS Feed

A three-extension system for [GitHub Copilot CLI](https://docs.github.com/en/copilot) that exposes an **OpenAI Responses API–compatible HTTP gateway** backed by an asynchronous **job engine** and real-time **RSS status feeds**.

External clients submit prompts, receive an immediate `202 Accepted` with a job ID, then poll for results via JSON **or** subscribe to an RSS 2.0 feed that updates as the agent works.

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────────────────┐
│                        External Client                           │
│  (curl, web UI, feed reader, CI script, etc.)                    │
└──────┬──────────────────────────┬────────────────────────────────┘
       │                          │
  1. POST /v1/responses      6. GET /feed/:jobId
  {input: "Summarize files"}      │
       │                          │
       ▼                          ▼
┌──────────────┐           ┌──────────────┐
│  Responses   │           │   RSS Feed   │
│  (port 1520) │           │  (port 1522) │
│              │           │              │
│ • Validate   │           │ • Fetch job  │
│ • Proxy to   │──────┐    │ • Build XML  │──────┐
│   job-engine │      │    │ • Return RSS │      │
│ • Return 202 │      │    └──────────────┘      │
└──────────────┘      │                           │
                      │    GET /jobs/:id           │
  2. POST /jobs       │                           │
  3. 201 {id}         │    ┌──────────────────┐   │
                      └───►│    Job Engine     │◄──┘
                           │   (port 1521)     │
                           │                   │
                           │ • Create job      │
                           │ • Queue & execute │
                           │ • Track tools     │
                           │ • Store results   │
                           └────────┬──────────┘
                                    │
                           4. session.sendAndWait()
                                    │
                                    ▼
                           ┌──────────────────┐
                           │  Copilot Session  │
                           │  (agent + tools)  │
                           └──────────────────┘
```

### Extension Roles

| Extension | Role | Default Port |
|-----------|------|:------------:|
| **Job Engine** | Central processing hub — stores jobs, queues execution, routes tool events | `1521` |
| **Responses** | External API gateway — accepts prompts, proxies to job engine, returns LRO responses | `1520` |
| **RSS Feed** | Status syndication — transforms job progress into RSS 2.0 XML feeds | `1522` |

### How They Interact

All three extensions discover each other through a shared port registry at `.github/extensions/.shared-ports.json`. Each extension writes its port on startup and removes it on shutdown. Ports are re-read on every inter-extension HTTP call, so a restarted peer is picked up automatically — no coordinated restart needed.

```json
{
  "job_engine_port": 1521,
  "rss_port": 1522,
  "responses_port": 1520
}
```

---

## Quick Start

### 1. Submit a prompt

```bash
curl -s -X POST http://127.0.0.1:1520/v1/responses \
  -H "Content-Type: application/json" \
  -d '{"model": "copilot", "input": "List all JavaScript files in this repo"}'
```

Response (`202 Accepted`):

```json
{
  "id": "job_abc123def456...",
  "object": "response",
  "created_at": 1742349600,
  "status": "queued",
  "feed_url": "http://127.0.0.1:1522/feed/job_abc123def456..."
}
```

### 2. Poll for results

```bash
curl -s http://127.0.0.1:1520/v1/jobs/job_abc123def456...
```

Returns the full job object with `status`, `statusItems` (progress log), and `output` when complete.

### 3. Subscribe to the RSS feed

```bash
curl -s http://127.0.0.1:1522/feed/job_abc123def456...
```

Returns an RSS 2.0 XML document. Each `<item>` is a progress event — job created, processing started, tool executions, completion. Point any feed reader at this URL for live updates.

### 4. View conversation history

```bash
curl -s http://127.0.0.1:1520/history           # all messages
curl -s http://127.0.0.1:1520/history?limit=10   # last 10
```

---

## API Reference

### Responses Extension — `http://127.0.0.1:1520`

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/v1/responses` | Submit a prompt (OpenAI Responses API format) |
| `GET` | `/v1/jobs/:id` | Proxy job status from the job engine |
| `GET` | `/history?limit=N` | Conversation history (all or last N messages) |
| `GET` | `/health` | Health check (status, port, uptime) |

#### `POST /v1/responses`

**Request body:**

```json
{
  "model": "copilot",
  "input": "Your prompt here",
  "instructions": "Optional system-level instructions"
}
```

The `input` field accepts either:
- A **string** — used directly as the prompt
- An **array** of `{role, content}` objects — conversation history; the last user message becomes the prompt

> **Note:** `"stream": true` is not supported and returns `400`.

**Success response** (`202 Accepted`):

```json
{
  "id": "job_abc123...",
  "object": "response",
  "created_at": 1742349600,
  "status": "queued",
  "feed_url": "http://127.0.0.1:1522/feed/job_abc123..."
}
```

**Error responses:**

| Status | Cause |
|--------|-------|
| `400` | Invalid JSON, missing `input`, or `stream: true` |
| `502` | Job engine unreachable |
| `503` | Job engine port not configured |

### Job Engine — `http://127.0.0.1:1521`

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/jobs` | Create and enqueue a new job |
| `GET` | `/jobs/:id` | Get full job state (status, progress, output) |
| `GET` | `/jobs` | List all jobs (summaries) |
| `GET` | `/health` | Health check (status, port, job count, uptime) |

#### Job Object

```json
{
  "id": "job_abc123...",
  "status": "pending | running | completed | failed",
  "input": "Original prompt text",
  "createdAt": "2026-03-19T00:57:00.000Z",
  "updatedAt": "2026-03-19T00:57:05.000Z",
  "statusItems": [
    { "title": "Job Created",              "description": "Request received and queued.",     "timestamp": "..." },
    { "title": "Processing Started",       "description": "Agent began processing.",          "timestamp": "..." },
    { "title": "Tool Executed: grep",      "description": "Tool grep completed successfully.","timestamp": "..." },
    { "title": "Completed",                "description": "Final output text...",             "timestamp": "..." }
  ],
  "output": "Result text (null until completed)",
  "error": "Error message (null unless failed)"
}
```

### RSS Feed — `http://127.0.0.1:1522`

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/feed/:jobId` | RSS 2.0 XML feed for a specific job |
| `GET` | `/health` | Health check (status, port) |

#### Sample RSS Output

```xml
<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Job job_abc123 — Status Feed</title>
    <description>Status updates for job: List all JavaScript files</description>
    <item>
      <title>Job Created</title>
      <description>Request received and queued.</description>
      <pubDate>Thu, 19 Mar 2026 00:57:00 GMT</pubDate>
    </item>
    <item>
      <title>Tool Executed: grep</title>
      <description>Tool grep completed successfully.</description>
      <pubDate>Thu, 19 Mar 2026 00:57:03 GMT</pubDate>
    </item>
    <!-- more items as the job progresses -->
  </channel>
</rss>
```

---

## Agent Tools

Each extension registers tools that the Copilot agent can invoke directly within a conversation:

| Tool | Extension | Description |
|------|-----------|-------------|
| `job_engine_status` | Job Engine | Show server status, port, endpoints, and active job count |
| `job_list` | Job Engine | List all tracked jobs with their statuses |
| `responses_status` | Responses | Show server status, connected extensions, and endpoints |
| `responses_restart` | Responses | Restart the Responses server (optionally on a new port) |
| `rss_status` | RSS Feed | Show server status, port, and job-engine connectivity |

---

## Request Lifecycle

A complete end-to-end flow from prompt submission to RSS feed:

```
Client                  Responses            Job Engine           Copilot Session       RSS Feed
  │                         │                     │                      │                  │
  │  POST /v1/responses     │                     │                      │                  │
  │────────────────────────►│                     │                      │                  │
  │                         │  POST /jobs         │                      │                  │
  │                         │────────────────────►│                      │                  │
  │                         │     201 {id}        │                      │                  │
  │                         │◄────────────────────│                      │                  │
  │  202 {id, feed_url}    │                     │                      │                  │
  │◄────────────────────────│                     │                      │                  │
  │                         │                     │  sendAndWait(prompt) │                  │
  │                         │                     │─────────────────────►│                  │
  │                         │                     │  tool.execution_start│                  │
  │                         │                     │◄─────────────────────│                  │
  │                         │                     │  (statusItem added)  │                  │
  │                         │                     │  tool.execution_done │                  │
  │                         │                     │◄─────────────────────│                  │
  │                         │                     │  final response      │                  │
  │                         │                     │◄─────────────────────│                  │
  │                         │                     │  status → completed  │                  │
  │                         │                     │                      │                  │
  │  GET /feed/:jobId       │                     │                      │                  │
  │────────────────────────────────────────────────────────────────────────────────────────►│
  │                         │                     │  GET /jobs/:id       │                  │
  │                         │                     │◄───────────────────────────────────────│
  │                         │                     │  job JSON            │                  │
  │                         │                     │───────────────────────────────────────►│
  │  RSS 2.0 XML            │                     │                      │                  │
  │◄───────────────────────────────────────────────────────────────────────────────────────│
```

---

## Project Structure

```
.github/extensions/
├── .shared-ports.json              # Port registry (auto-managed)
│
├── job-engine/
│   ├── extension.mjs               # Entry point — init, session, lifecycle
│   ├── package.json
│   ├── lib/
│   │   ├── job-store.mjs           # In-memory job storage (Map)
│   │   ├── job-queue.mjs           # Sequential FIFO execution queue
│   │   ├── job-server.mjs          # HTTP API server
│   │   ├── shared-config.mjs       # Port discovery (read/write)
│   │   └── job-store.test.mjs      # Unit & integration tests
│   └── tools/
│       └── engine-tools.mjs        # Agent tools: job_engine_status, job_list
│
├── responses/
│   ├── extension.mjs               # Entry point — init, session, lifecycle
│   ├── package.json
│   ├── lib/
│   │   ├── server.mjs              # HTTP API server (Responses API)
│   │   ├── responses.mjs           # Input normalization & response builders
│   │   ├── config.mjs              # Config loading & validation
│   │   ├── logger.mjs              # Leveled logger (stderr)
│   │   ├── paths.mjs               # Agent-namespaced path helpers
│   │   ├── lifecycle.mjs           # Lockfile, breadcrumbs, migration
│   │   ├── shared-config.mjs       # Port discovery (read/write)
│   │   └── lifecycle.test.mjs      # Unit & integration tests
│   ├── tools/
│   │   └── api-tools.mjs           # Agent tools: responses_status, responses_restart
│   ├── data/{agent}/               # Per-agent runtime data (gitignored)
│   │   ├── config.json             # Port & log-level config
│   │   ├── responses.lock          # PID lockfile
│   │   └── startup.json            # Startup breadcrumb
│   └── docs/
│       ├── lifecycle.md            # Process lifecycle documentation
│       ├── agent-namespaces.md     # Agent isolation documentation
│       └── lockfile.md             # Lockfile protocol documentation
│
└── rss-feed/
    ├── extension.mjs               # Entry point — init, session, lifecycle
    ├── package.json
    ├── lib/
    │   ├── rss-server.mjs          # HTTP server (RSS endpoints)
    │   ├── rss-builder.mjs         # Job → RSS 2.0 XML transformer
    │   └── shared-config.mjs       # Port discovery (read/write)
    └── tools/
        └── rss-tools.mjs           # Agent tool: rss_status
```

---

## Design Decisions

### Long Running Operations (LRO)

Prompts are processed asynchronously. The client receives an immediate `202` with a job ID and can poll or subscribe for updates. This decouples request submission from execution time — jobs can take seconds or minutes.

### Sequential Job Queue

Only one job runs at a time. The Copilot session emits `tool.execution_start` and `tool.execution_complete` events globally, so the engine routes them to whichever job is currently active. Running jobs concurrently would break this correlation.

### In-Memory Storage

Jobs live in a JavaScript `Map`. There is no database or file persistence — all state is lost on restart. This is intentional: the system is designed for ephemeral, session-scoped work.

### Dynamic Port Discovery

Extensions don't hard-code each other's ports. The shared config file is re-read on every inter-extension HTTP call, so a peer that restarts on a different port is discovered automatically. On shutdown, each extension removes its port entry so peers fail fast with a clear error.

### Agent Namespacing (Responses only)

The Responses extension supports per-agent isolation via the `COPILOT_AGENT` environment variable. Each agent gets its own config, lockfile, and startup breadcrumb under `data/{agent}/`. This allows multiple agents to run the Responses extension simultaneously on different ports.

### Localhost-Only Binding

All servers bind to `127.0.0.1` — they are not accessible from the network. CORS headers are enabled for local development convenience.

---

## Configuration

### Responses Extension

Config file: `.github/extensions/responses/data/{agent}/config.json`

```json
{
  "port": 1520,
  "logLevel": "info"
}
```

| Field | Type | Range | Default |
|-------|------|-------|---------|
| `port` | number | 1024–65535 | `15210` |
| `logLevel` | string | `silent`, `error`, `info`, `debug` | `info` |

Use the `responses_restart` tool to change the port at runtime.

### Job Engine & RSS Feed

These extensions read their port from `.shared-ports.json` on startup (falling back to built-in defaults of `15211` and `15212` respectively). They don't have separate config files.

---

## Health Checks

Each extension exposes a `/health` endpoint:

```bash
curl http://127.0.0.1:1520/health   # Responses
curl http://127.0.0.1:1521/health   # Job Engine
curl http://127.0.0.1:1522/health   # RSS Feed
```

---

## Running Tests

```bash
# Job Engine tests (job store, queue, HTTP server)
node .github/extensions/job-engine/lib/job-store.test.mjs

# Responses tests (config, lifecycle, HTTP server, lockfiles)
node .github/extensions/responses/lib/lifecycle.test.mjs
```

---

## Error Handling

| Scenario | What Happens |
|----------|--------------|
| Job engine is down | Responses returns `502`; RSS Feed returns `502` |
| Job engine port not in config | Responses returns `503` |
| Job not found | Job engine returns `404`; RSS Feed returns `404` |
| Invalid request body | Responses returns `400` (with reason) |
| Job execution throws | Job marked `failed`; queue continues to next job |
| Stale lockfile from crash | Auto-cleaned on next Responses startup |
| Extension restarts on new port | Peers discover new port on next request |

---

## Security Considerations

- **No authentication** — designed for local CLI use only
- **Localhost binding** — no network exposure by default
- **No TLS** — plain HTTP over loopback
- **`approveAll` permissions** — the agent can invoke any tool without confirmation

For production or network-exposed deployments, add API key validation, rate limiting, and TLS termination via a reverse proxy.
