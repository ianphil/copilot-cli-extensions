export function createEngineTools(server, jobStore, log) {
  return [
    {
      name: "job_engine_status",
      description: "Get the status of the job engine server, including port and job count.",
      parameters: { type: "object", properties: {} },
      handler: async () => {
        const port = server.getPort();
        if (server.isRunning()) {
          const jobs = jobStore.list();
          return [
            `Job Engine is running on http://127.0.0.1:${port}`,
            "",
            "Endpoints:",
            `  POST http://127.0.0.1:${port}/jobs       — Create a new job`,
            `  GET  http://127.0.0.1:${port}/jobs/:id   — Get job status`,
            `  GET  http://127.0.0.1:${port}/jobs       — List all jobs`,
            `  GET  http://127.0.0.1:${port}/health     — Health check`,
            "",
            `Active jobs: ${jobs.length}`,
          ].join("\n");
        }
        return "Job Engine is not running.";
      },
    },
    {
      name: "job_list",
      description: "List all jobs tracked by the job engine.",
      parameters: { type: "object", properties: {} },
      handler: async () => {
        const jobs = jobStore.list();
        if (jobs.length === 0) return "No jobs.";
        return jobs.map(j =>
          `${j.id} [${j.status}] — ${j.input} (created: ${j.createdAt})`
        ).join("\n");
      },
    },
  ];
}
