import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Shared port configuration for inter-extension discovery.
 *
 * All extensions read/write to a common `.shared-ports.json` file
 * in the extensions root directory. Each extension writes its own
 * port key on startup and reads the others' ports when needed.
 *
 * File location: .github/extensions/.shared-ports.json
 */

function getSharedConfigPath() {
  // Navigate from any extension's lib/ dir up to .github/extensions/
  const extensionsRoot = join(__dirname, "..", "..");
  return join(extensionsRoot, ".shared-ports.json");
}

/**
 * Read the shared config file. Returns an empty object if the file
 * is missing or contains invalid JSON.
 */
export function readSharedConfig() {
  try {
    return JSON.parse(readFileSync(getSharedConfigPath(), "utf-8"));
  } catch {
    return {};
  }
}

/**
 * Write a single port key to the shared config file.
 * Performs an atomic read-modify-write: reads the existing config,
 * merges the new key, and writes back.
 */
export function writePort(key, port) {
  const configPath = getSharedConfigPath();
  const config = readSharedConfig();
  config[key] = port;
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}

/**
 * Remove a port key from the shared config file.
 * Used during extension shutdown to signal that the port is no longer active.
 */
export function removePort(key) {
  const configPath = getSharedConfigPath();
  const config = readSharedConfig();
  delete config[key];
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}
