#!/usr/bin/env node
/**
 * Deploys an Android production HotUpdater signed bundle.
 * Unsigned Firebase RTDB fallback publishing has been disabled (Finding 7).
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

process.exit(deploy.status || 0);
