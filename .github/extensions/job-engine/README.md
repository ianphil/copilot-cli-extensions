# Job Engine — Copilot CLI Extension

The **job-engine** extension provides an in-memory job store and background execution engine for Copilot agent tasks. Other extensions (such as `responses` and `rss-feed`) communicate with it via its HTTP API to submit work, poll for progress, and retrieve results.

## Architecture

```
┌──────────────┐       POST /jobs        ┌──────────────┐
│  responses   │ ──────────────────────►  │  job-engine   │
│  extension   │ ◄────────────────────── │  (this ext)   │
│              │       GET /jobs/:id      │               │
└──────────────┘                          │  ┌──────────┐ │
                                          │  │ JobStore  │ │
┌──────────────┐       POST /jobs         │  │ (Map)     │ │
│  rss-feed    │ ──────────────────────►  │  └──────────┘ │
│  extension   │ ◄────────────────────── │               │
│              │       GET /jobs/:id      │  Copilot SDK  │
└──────────────┘                          │  sendAndWait  │
                                          └──────────────┘
```

Extensions discover the job-engine port via the shared config file at `.github/extensions/.shared-ports.json` under the key `job_engine_port`.

## Job State Model

Each job progresses through the following statuses:

| Status      | Description                                      |
|-------------|--------------------------------------------------|
| `pending`   | Job created, queued for processing               |
| `running`   | Agent is actively processing the request          |
| `completed` | Agent finished successfully; output is available  |
| `failed`    | Agent encountered an error; error field is set    |

Every state transition appends a timestamped entry to the job's `statusItems` array, providing a full audit trail of progress including individual tool executions.

## HTTP API

The server binds to `127.0.0.1` on port `15211` (falls back to a random port if unavailable).

| Method | Endpoint       | Description                | Request Body                                          | Response                        |
|--------|----------------|----------------------------|-------------------------------------------------------|---------------------------------|
| POST   | `/jobs`        | Create and execute a job   | `{ "input": "string", "instructions": "optional" }`  | `201 { "id": "job_xxx" }`      |
| GET    | `/jobs/:id`    | Get full job state         | —                                                     | `200 <job object>` / `404`     |
| GET    | `/jobs`        | List all jobs (summaries)  | —                                                     | `200 { "jobs": [...] }`        |
| GET    | `/health`      | Health check               | —                                                     | `200 { "status": "ok", ... }`  |
| OPTIONS| `*`            | CORS preflight             | —                                                     | `204`                           |

### Job Object (GET /jobs/:id)

```json
{
  "id": "job_abc123...",
  "status": "completed",
  "input": "Summarize the latest RSS entries",
  "createdAt": "2025-01-01T00:00:00.000Z",
  "updatedAt": "2025-01-01T00:00:05.000Z",
  "statusItems": [
    { "title": "Job Created", "description": "Request received and queued for processing.", "timestamp": "..." },
    { "title": "Processing Started", "description": "Agent began processing the request.", "timestamp": "..." },
    { "title": "Tool Executed: rss_fetch", "description": "Tool rss_fetch completed successfully.", "timestamp": "..." },
    { "title": "Completed", "description": "Here are the latest entries...", "timestamp": "..." }
  ],
  "output": "Here are the latest entries...",
  "error": null
}
```

## Agent Tools

The extension registers the following tools with the Copilot session:

| Tool                 | Description                                              |
|----------------------|----------------------------------------------------------|
| `job_engine_status`  | Returns server status, port, endpoints, and job count    |
| `job_list`           | Lists all tracked jobs with their ID, status, and input  |

## Usage Examples

### Create a job

```bash
curl -X POST http://127.0.0.1:15211/jobs \
  -H "Content-Type: application/json" \
  -d '{"input": "Summarize the latest RSS feed entries"}'
```

### Check job status

```bash
curl http://127.0.0.1:15211/jobs/job_abc123def456
```

### List all jobs

```bash
curl http://127.0.0.1:15211/jobs
```

### Health check

```bash
curl http://127.0.0.1:15211/health
```

## File Structure

```
.github/extensions/job-engine/
├── extension.mjs           # Entry point — starts server, joins session, wires execution
├── package.json            # Module metadata
├── README.md               # This file
├── lib/
│   ├── shared-config.mjs   # Shared port discovery via .shared-ports.json
│   ├── job-store.mjs       # In-memory job store (Map-backed)
│   └── job-server.mjs      # HTTP server with job API endpoints
└── tools/
    └── engine-tools.mjs    # Agent tools registered with the Copilot session
```
