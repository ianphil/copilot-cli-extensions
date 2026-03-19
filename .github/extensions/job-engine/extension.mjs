import { approveAll } from "@github/copilot-sdk";
import { joinSession } from "@github/copilot-sdk/extension";
import { JobStore } from "./lib/job-store.mjs";
import { JobQueue } from "./lib/job-queue.mjs";
import { createJobServer } from "./lib/job-server.mjs";
import { writePort, removePort, readSharedConfig } from "./lib/shared-config.mjs";
import { createEngineTools } from "./tools/engine-tools.mjs";

const DEFAULT_PORT = 15211;
const PORT_KEY = "job_engine_port";

// Simple logger (stderr only, stdout reserved for JSON-RPC)
const log = {
  error: (...args) => console.error("job-engine:", ...args),
  info: (...args) => console.error("job-engine:", ...args),
  debug: (...args) => console.error("job-engine:", ...args),
};

const shared = readSharedConfig();
const requestedPort = shared[PORT_KEY] || DEFAULT_PORT;

const jobStore = new JobStore();
const jobQueue = new JobQueue();
const server = createJobServer(jobStore, log);
const port = await server.start(requestedPort);
writePort(PORT_KEY, port);
log.info(`listening on http://127.0.0.1:${port}`);

function cleanup() {
  server.stop();
  removePort(PORT_KEY);
}
process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(0); });
process.on("SIGTERM", () => { cleanup(); process.exit(0); });

const session = await joinSession({
  onPermissionRequest: approveAll,
  hooks: {
    onSessionStart: async () => { log.info("session started"); },
    onSessionEnd: async () => { log.info("session ended"); },
  },
  tools: createEngineTools(server, jobStore, log),
});

// Subscribe to session events — route to whichever job the queue is running.
// tool.execution_start carries the tool name; tool.execution_complete does not,
// so we correlate them via toolCallId.
const toolCallNames = new Map();

session.on("tool.execution_start", (event) => {
  const toolCallId = event?.data?.toolCallId;
  const toolName = event?.data?.toolName;
  if (toolCallId && toolName) {
    toolCallNames.set(toolCallId, toolName);
  }
});

session.on("tool.execution_complete", (event) => {
  const activeId = jobQueue.getCurrentJobId();
  if (!activeId) return;
  const toolCallId = event?.data?.toolCallId;
  const toolName = toolCallNames.get(toolCallId) || "unknown";
  toolCallNames.delete(toolCallId);
  const success = event?.data?.success !== false;
  const desc = success ? `Tool ${toolName} completed successfully.` : `Tool ${toolName} failed.`;
  jobStore.addStatusItem(activeId, `Tool Executed: ${toolName}`, desc);
});

// Core executor — called by the queue one job at a time
async function runJob(jobId, prompt) {
  jobStore.setRunning(jobId);
  try {
    const response = await session.sendAndWait({ prompt }, 300_000);
    const content = response?.data?.content ?? "(no response)";
    jobStore.complete(jobId, content);
  } catch (err) {
    jobStore.fail(jobId, err.message);
  }
}

// Enqueue instead of fire-and-forget
function executeJob(jobId, prompt) {
  const position = jobQueue.pending + (jobQueue.isRunning ? 1 : 0);
  if (position > 0) {
    jobStore.addStatusItem(jobId, "Queued", `Job is #${position + 1} in queue.`);
    log.info(`job ${jobId} queued (position ${position + 1})`);
  }
  jobQueue.enqueue(jobId, prompt, runJob);
  return Promise.resolve(); // return immediately — queue drains async
}

server.bindExecutor(executeJob);
log.info("ready");
