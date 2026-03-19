import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function getSharedConfigPath() {
  const extensionsRoot = join(__dirname, "..", "..");
  return join(extensionsRoot, ".shared-ports.json");
}

export function readSharedConfig() {
  try {
    return JSON.parse(readFileSync(getSharedConfigPath(), "utf-8"));
  } catch {
    return {};
  }
}

export function writePort(key, port) {
  const configPath = getSharedConfigPath();
  const config = readSharedConfig();
  config[key] = port;
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}

export function removePort(key) {
  const configPath = getSharedConfigPath();
  const config = readSharedConfig();
  delete config[key];
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}
