# Responses Extension

External API layer for a three-extension system (**responses**, **job-engine**,
**rss-feed**) that exposes the Copilot CLI agent as an OpenAI Responses
API–compatible HTTP server using Long Running Operations (LRO). External clients
(web UIs, mobile apps, scripts, other agents) submit prompts via `POST
/v1/responses`, receive an **HTTP 202** with a job ID and RSS feed URL, then
poll for results through the RSS feed or the job-status endpoint.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/v1/responses` | **LRO** — accepts a prompt, creates a job in the job-engine, returns **HTTP 202** with job ID and feed URL |
| `GET` | `/v1/jobs/:id` | Proxy to job-engine — returns JSON job status |
| `GET` | `/history?limit=N` | Retrieve conversation history (last N messages, or all if omitted) |
| `GET` | `/health` | Liveness check |

## Request / Response Format

### Request

```json
{
  "model": "copilot",
  "input": "Your prompt here",
  "instructions": "Optional system instructions"
}
```

`input` accepts a string or an array of `{ role, content }` conversation items.
`instructions` is prepended as system context.

> **Note:** `stream: true` is **not supported** and returns **HTTP 400**.

### Response (HTTP 202)

```json
{
  "id": "job_abc123",
  "object": "response",
  "created_at": 1719400000,
  "status": "queued",
  "feed_url": "http://127.0.0.1:<rss-port>/feed/job_abc123",
  "job_url": "http://127.0.0.1:<responses-port>/v1/jobs/job_abc123"
}
```

## Usage

The server lifecycle is tied to the session — it starts when the session starts
and stops when the session ends. On `/clear`, the CLI kills and respawns the
extension process, so the server restarts with a fresh session. External clients
should implement retry logic for brief connection-refused windows during
session transitions.

The `/health` endpoint always reports `session: "connected"` when reachable.
If the server is not reachable (connection refused), the session is not active.

### Submit a prompt (curl)

```bash
# 1. Submit — returns 202 with job ID and feed URL
curl -s -X POST http://127.0.0.1:<port>/v1/responses \
  -H "Content-Type: application/json" \
  -d '{"model":"copilot","input":"What files are in this repo?"}'

# 2. Poll job status (JSON)
curl -s http://127.0.0.1:<port>/v1/jobs/job_abc123

# 3. Or fetch results via RSS feed
curl -s http://127.0.0.1:<rss-port>/feed/job_abc123
```

### Health check

```bash
curl http://127.0.0.1:<port>/health
```

## Agent Tools

| Tool | Description |
|------|-------------|
| `responses_status` | Show server status, port, and endpoints |
| `responses_restart` | Restart the server (optionally on a specific port) |

## Architecture

The system is composed of three extensions that communicate over localhost HTTP:

```
Client ──POST /v1/responses──► Responses Ext ──POST /jobs──► Job-Engine Ext
                                      │                            │
Client ◀──202 { id, feed_url }───────┘              session.sendAndWait()
                                                                   │
Client ──GET /feed/{jobId}──► RSS-Feed Ext ──GET /jobs/{id}──► Job-Engine Ext
                                      │
Client ◀──RSS 2.0 XML───────────────┘
```

| Extension | Role |
|-----------|------|
| **responses** | External API gateway — validates requests, creates jobs, proxies status |
| **job-engine** | Runs prompts via `session.sendAndWait()`, stores job state |
| **rss-feed** | Serves completed results as RSS 2.0 XML feeds |

### Inter-Extension Communication

The three extensions discover each other's ports through a shared configuration
file, `.shared-ports.json`, written to the repository root. Each extension
writes its own port on startup and reads the file to locate its peers. This
avoids hard-coded ports and survives restarts.

## Security

The server binds to `127.0.0.1` (localhost only). It is **not** exposed to the
network. CORS headers allow all origins for local development convenience.

For production use, consider adding:
- Authentication (API key header)
- Rate limiting
- Request size limits
- TLS termination via a reverse proxy
