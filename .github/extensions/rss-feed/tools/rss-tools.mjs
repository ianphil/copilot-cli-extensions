import { readSharedConfig } from "../lib/shared-config.mjs";

export function createRssTools(server, log) {
  return [
    {
      name: "rss_status",
      description:
        "Get the status of the RSS feed server, including its port and endpoints.",
      parameters: { type: "object", properties: {} },
      handler: async () => {
        const port = server.getPort();
        if (server.isRunning()) {
          const config = readSharedConfig();
          const engineStatus = config.job_engine_port
            ? `connected (port ${config.job_engine_port})`
            : "not configured";
          return [
            `RSS Feed server is running on http://127.0.0.1:${port}`,
            "",
            "Endpoints:",
            `  GET http://127.0.0.1:${port}/feed/:jobId  — RSS 2.0 feed for a job`,
            `  GET http://127.0.0.1:${port}/health       — Health check`,
            "",
            `Job Engine: ${engineStatus}`,
          ].join("\n");
        }
        return "RSS Feed server is not running.";
      },
    },
  ];
}
