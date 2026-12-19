#!/usr/bin/env node
/**
 * Deploys an Android production HotUpdater bundle (forwarding any CLI flags
 * such as `-m "..."`) and then syncs the signed fallback manifest to Firebase RTDB.
 */
import { spawnSync } from "node:child_process";

const extraArgs = process.argv.slice(2);
const deployArgs = [
  "hot-updater",
  "deploy",
  "-p",
  "android",
  "-c",
  "production",
  "-t",
  "*",
  "-f",
  ...extraArgs,
];

const deploy = spawnSync("npx", deployArgs, {
  stdio: "inherit",
  env: process.env,
});

if (deploy.status !== 0) {
  process.exit(deploy.status || 1);
}

const sync = spawnSync("node", ["scripts/sync_ota_manifest.mjs"], {
  stdio: "inherit",
  env: process.env,
});

process.exit(sync.status || 0);
