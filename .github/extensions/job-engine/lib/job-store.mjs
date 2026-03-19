import { randomUUID } from "node:crypto";

/**
 * In-memory job store. Each job tracks:
 * - id, status (pending/running/completed/failed), input prompt
 * - statusItems: timestamped progress entries
 * - output (final response) and error
 */
export class JobStore {
  constructor() {
    this.jobs = new Map();
  }

  create(input) {
    const id = `job_${randomUUID().replace(/-/g, "")}`;
    const now = new Date().toISOString();
    const job = {
      id,
      status: "pending",
      input,
      createdAt: now,
      updatedAt: now,
      statusItems: [
        { title: "Job Created", description: "Request received and queued for processing.", timestamp: now }
      ],
      output: null,
      error: null,
    };
    this.jobs.set(id, job);
    return job;
  }

  get(id) {
    return this.jobs.get(id) || null;
  }

  list() {
    return Array.from(this.jobs.values()).map(j => ({
      id: j.id,
      status: j.status,
      input: j.input.length > 100 ? j.input.slice(0, 100) + "..." : j.input,
      createdAt: j.createdAt,
      updatedAt: j.updatedAt,
    }));
  }

  addStatusItem(id, title, description) {
    const job = this.jobs.get(id);
    if (!job) return null;
    const now = new Date().toISOString();
    job.statusItems.push({ title, description, timestamp: now });
    job.updatedAt = now;
    return job;
  }

  setRunning(id) {
    const job = this.jobs.get(id);
    if (!job) return null;
    const now = new Date().toISOString();
    job.status = "running";
    job.updatedAt = now;
    job.statusItems.push({ title: "Processing Started", description: "Agent began processing the request.", timestamp: now });
    return job;
  }

  complete(id, output) {
    const job = this.jobs.get(id);
    if (!job) return null;
    const now = new Date().toISOString();
    job.status = "completed";
    job.output = output;
    job.updatedAt = now;
    job.statusItems.push({ title: "Completed", description: output, timestamp: now });
    return job;
  }

  fail(id, error) {
    const job = this.jobs.get(id);
    if (!job) return null;
    const now = new Date().toISOString();
    job.status = "failed";
    job.error = error;
    job.updatedAt = now;
    job.statusItems.push({ title: "Failed", description: error, timestamp: now });
    return job;
  }
}
