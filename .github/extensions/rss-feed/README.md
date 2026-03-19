# RSS Feed Extension

A Copilot CLI extension that serves RSS 2.0 XML feeds for job status updates. It fetches job data from the **job-engine** extension's HTTP API and transforms it into standard RSS XML that any feed reader can consume.

## How It Works

1. The extension starts an HTTP server on port **15212** (default).
2. When a feed is requested, it reads the `job_engine_port` from the shared config file (`.shared-ports.json`).
3. It fetches the job data from the job-engine API.
4. The job's `statusItems` are transformed into RSS 2.0 `<item>` elements and returned as XML.

## HTTP Endpoints

| Method    | Path            | Description                          |
| --------- | --------------- | ------------------------------------ |
| `GET`     | `/feed/:jobId`  | RSS 2.0 XML feed for the given job   |
| `GET`     | `/health`       | Health check — returns JSON status   |
| `OPTIONS` | `*`             | CORS preflight (returns 204)         |
| `*`       | `*`             | 404 with list of available endpoints |

### `GET /feed/:jobId`

Returns an RSS 2.0 XML document. Each `statusItem` from the job becomes an `<item>` in the feed.

**Success (200):**

```
Content-Type: application/rss+xml; charset=utf-8
```

**Errors:**

- `404` — Job not found in job-engine.
- `502` — Job-engine is unreachable or not configured.

### `GET /health`

```json
{ "status": "ok", "port": 15212 }
```

## RSS 2.0 Feed Structure

```xml
<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Job job_abc123 — Status Feed</title>
    <link>http://127.0.0.1:15210/jobs/job_abc123</link>
    <description>Status updates for job: What files are in this repo?</description>
    <language>en-us</language>
    <lastBuildDate>Thu, 19 Mar 2026 00:57:05 GMT</lastBuildDate>
    <item>
      <title>Job Created</title>
      <description>Request received and queued.</description>
      <link>http://127.0.0.1:15210/jobs/job_abc123</link>
      <pubDate>Thu, 19 Mar 2026 00:57:00 GMT</pubDate>
      <guid isPermaLink="false">job_abc123-2026-03-19T00:57:00.000Z</guid>
    </item>
    <item>
      <title>Processing Started</title>
      <description>Agent began processing.</description>
      <link>http://127.0.0.1:15210/jobs/job_abc123</link>
      <pubDate>Thu, 19 Mar 2026 00:57:01 GMT</pubDate>
      <guid isPermaLink="false">job_abc123-2026-03-19T00:57:01.000Z</guid>
    </item>
    <item>
      <title>Tool Executed: grep</title>
      <description>Tool grep completed successfully.</description>
      <link>http://127.0.0.1:15210/jobs/job_abc123</link>
      <pubDate>Thu, 19 Mar 2026 00:57:03 GMT</pubDate>
      <guid isPermaLink="false">job_abc123-2026-03-19T00:57:03.000Z</guid>
    </item>
  </channel>
</rss>
```

## Shared Config

The extension uses `.github/extensions/.shared-ports.json` to discover the job-engine port and to register its own port:

```json
{
  "job_engine_port": 15210,
  "rss_port": 15212
}
```

The job-engine port is read dynamically on each request, so the RSS server automatically picks up changes without a restart.

## Usage

### Fetch a feed with curl

```bash
curl http://127.0.0.1:15212/feed/job_abc123
```

### Health check

```bash
curl http://127.0.0.1:15212/health
```

## Agent Tools

| Tool          | Description                                                  |
| ------------- | ------------------------------------------------------------ |
| `rss_status`  | Returns server status, port, endpoints, and job-engine connection info |
