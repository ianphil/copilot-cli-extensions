/**
 * Sequential job queue. Ensures only one job executes at a time so that
 * session events are routed to the correct job. Jobs that arrive while
 * another is running are queued and executed in FIFO order.
 */
export class JobQueue {
  constructor() {
    this.queue = [];
    this.running = false;
    this.currentJobId = null;
  }

  /**
   * Enqueue a job for execution.
   * @param {string} jobId
   * @param {string} prompt
   * @param {function} executeFn — async (jobId, prompt) => void
   */
  enqueue(jobId, prompt, executeFn) {
    this.queue.push({ jobId, prompt, executeFn });
    this._drain();
  }

  /** The job ID currently being executed, or null if idle. */
  getCurrentJobId() {
    return this.currentJobId;
  }

  /** Number of jobs waiting (not including the currently running one). */
  get pending() {
    return this.queue.length;
  }

  /** Whether a job is currently executing. */
  get isRunning() {
    return this.running;
  }

  /** @private Process the queue sequentially. */
  async _drain() {
    if (this.running) return; // another drain loop is active
    this.running = true;

    while (this.queue.length > 0) {
      const { jobId, prompt, executeFn } = this.queue.shift();
      this.currentJobId = jobId;
      try {
        await executeFn(jobId, prompt);
      } catch {
        // executeFn is expected to handle its own errors (complete/fail the job).
        // Swallow here so the queue keeps draining.
      }
      this.currentJobId = null;
    }

    this.running = false;
  }
}
