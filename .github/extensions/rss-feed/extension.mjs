import { approveAll } from "@github/copilot-sdk";
import { joinSession } from "@github/copilot-sdk/extension";
import { createRssServer } from "./lib/rss-server.mjs";
import { writePort, removePort, readSharedConfig } from "./lib/shared-config.mjs";
import { createRssTools } from "./tools/rss-tools.mjs";

const DEFAULT_PORT = 15212;
const PORT_KEY = "rss_port";

const log = {
  error: (...args) => console.error("rss-feed:", ...args),
  info: (...args) => console.error("rss-feed:", ...args),
  debug: (...args) => console.error("rss-feed:", ...args),
};

const shared = readSharedConfig();
const requestedPort = shared[PORT_KEY] || DEFAULT_PORT;

const server = createRssServer(log);
const port = await server.start(requestedPort);
writePort(PORT_KEY, port);
log.info(`listening on http://127.0.0.1:${port}`);

function cleanup() {
  server.stop();
  removePort(PORT_KEY);
}
process.on("exit", cleanup);
process.on("SIGINT", () => {
  cleanup();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});

const session = await joinSession({
  onPermissionRequest: approveAll,
  hooks: {
    onSessionStart: async () => {
      log.info("session started");
    },
    onSessionEnd: async () => {
      log.info("session ended");
    },
  },
  tools: createRssTools(server, log),
});

log.info("ready");
