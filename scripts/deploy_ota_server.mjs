#!/usr/bin/env node
/**
 * Prepares and deploys a pure-Deno HotUpdater Supabase Edge Function (`update-server`)
 * without native Node dependencies (@hot-updater/bsdiff) that fail in Edge Runtime.
 *
 * Usage:
 *   npm run ota:server:deploy              # deploys update-server to Supabase
 *   node scripts/deploy_ota_server.mjs --dry-run   # prepares files only and prints path
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const FUNCTION_NAME = "update-server";

const EDGE_FUNCTION_CODE = `import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.76.1";
import { Hono } from "npm:hono@4";

const FUNCTION_NAME = "${FUNCTION_NAME}";
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const supabase = createClient(supabaseUrl, supabaseServiceRoleKey);

const parseVer = (v: string): [number, number, number] | null => {
  const cleaned = String(v || "").trim().replace(/^v/i, "").split("-")[0];
  if (!cleaned) return null;
  const parts = cleaned.split(".").map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return null;
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
};

const isGreaterOrEqual = (a: string, b: string): boolean => {
  const pa = parseVer(a);
  const pb = parseVer(b);
  if (!pa || !pb) return false;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] > pb[i]) return true;
    if (pa[i] < pb[i]) return false;
  }
  return true;
};

const semverSatisfies = (range: string, current: string): boolean => {
  const r = String(range || "").trim();
  const c = String(current || "").trim();
  if (!r || !c) return false;
  if (r === "*" || r === "x" || r === c) return true;

  const curParts = parseVer(c);
  if (!curParts) return r === c;

  if (r.includes("x") || r.includes("*")) {
    const segs = r.split(".");
    for (let i = 0; i < segs.length && i < 3; i += 1) {
      if (segs[i] === "x" || segs[i] === "*") return true;
      if (parseInt(segs[i], 10) !== curParts[i]) return false;
    }
    return true;
  }

  if (r.startsWith(">=")) return isGreaterOrEqual(c, r.slice(2));
  const rp = parseVer(r);
  if (!rp) return false;
  return rp[0] === curParts[0] && rp[1] === curParts[1] && rp[2] === curParts[2];
};

const supportsExplicitNoUpdate = (request: Request): boolean => {
  const sdkVersion = request.headers.get("Hot-Updater-SDK-Version")?.trim();
  if (!sdkVersion) return false;
  return isGreaterOrEqual(sdkVersion, "0.31.0");
};

const decodeCohort = (value: string | undefined): string | null => {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const resolveSignedFileUrl = async (storageUri: string | null): Promise<string | null> => {
  if (!storageUri) return null;
  const parsed = new URL(storageUri);
  if (parsed.protocol !== "supabase-storage:") {
    return storageUri;
  }
  const bucket = parsed.host;
  const key = parsed.pathname.replace(/^\\/+/, "");
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(key, 3600);
  if (error || !data?.signedUrl) {
    throw new Error(\`Failed to sign storage URL for \${bucket}/\${key}: \${error?.message ?? "unknown"}\`);
  }
  return data.signedUrl;
};

const formatUpdateResponse = async (
  row: Record<string, unknown> | null,
  request: Request
): Promise<Response> => {
  if (!row) {
    const body = supportsExplicitNoUpdate(request) ? { status: "UP_TO_DATE" } : null;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const fileUrl = await resolveSignedFileUrl((row.storage_uri as string | null) ?? null);
  const payload = {
    id: row.id,
    shouldForceUpdate: Boolean(row.should_force_update),
    message: row.message ?? null,
    status: row.status,
    fileUrl,
    fileHash: row.file_hash ?? null,
  };

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

const handleAppVersionCheck = async (c: { req: { param: (k: string) => string | undefined; raw: Request } }) => {
  const platform = c.req.param("platform");
  const appVersion = c.req.param("appVersion");
  const channel = c.req.param("channel") || "production";
  const minBundleId = c.req.param("minBundleId") || NIL_UUID;
  const bundleId = c.req.param("bundleId") || NIL_UUID;
  const cohort = decodeCohort(c.req.param("cohort"));

  if (platform !== "ios" && platform !== "android") {
    return c.json({ error: \`Invalid platform: \${platform}\` }, 400);
  }
  if (!appVersion) {
    return c.json({ error: "Missing appVersion" }, 400);
  }

  const { data: versionRows, error: versionErr } = await supabase.rpc("get_target_app_version_list", {
    app_platform: platform,
    min_bundle_id: minBundleId,
  });
  if (versionErr) {
    console.error("get_target_app_version_list error:", versionErr);
    return c.json({ error: versionErr.message }, 500);
  }

  const targetAppVersionList = (versionRows ?? [])
    .map((r: { target_app_version?: string }) => r.target_app_version)
    .filter((v: string | undefined): v is string => Boolean(v) && semverSatisfies(v, appVersion))
    .sort((a: string, b: string) => b.localeCompare(a));

  const { data, error } = await supabase.rpc("get_update_info_by_app_version", {
    app_platform: platform,
    app_version: appVersion,
    bundle_id: bundleId,
    min_bundle_id: minBundleId,
    target_channel: channel,
    target_app_version_list: targetAppVersionList,
    cohort,
  });
  if (error) {
    console.error("get_update_info_by_app_version error:", error);
    return c.json({ error: error.message }, 500);
  }

  return await formatUpdateResponse(data?.[0] ?? null, c.req.raw);
};

const handleFingerprintCheck = async (c: { req: { param: (k: string) => string | undefined; raw: Request } }) => {
  const platform = c.req.param("platform");
  const fingerprintHash = c.req.param("fingerprintHash");
  const channel = c.req.param("channel") || "production";
  const minBundleId = c.req.param("minBundleId") || NIL_UUID;
  const bundleId = c.req.param("bundleId") || NIL_UUID;
  const cohort = decodeCohort(c.req.param("cohort"));

  if (platform !== "ios" && platform !== "android") {
    return c.json({ error: \`Invalid platform: \${platform}\` }, 400);
  }
  if (!fingerprintHash) {
    return c.json({ error: "Missing fingerprintHash" }, 400);
  }

  const { data, error } = await supabase.rpc("get_update_info_by_fingerprint_hash", {
    app_platform: platform,
    bundle_id: bundleId,
    min_bundle_id: minBundleId,
    target_channel: channel,
    target_fingerprint_hash: fingerprintHash,
    cohort,
  });
  if (error) {
    console.error("get_update_info_by_fingerprint_hash error:", error);
    return c.json({ error: error.message }, 500);
  }

  return await formatUpdateResponse(data?.[0] ?? null, c.req.raw);
};

const app = new Hono().basePath(\`/\${FUNCTION_NAME}\`);

app.get("/ping", (c) => c.text("pong"));
app.get("/version", (c) => c.json({ version: "0.35.12" }));

app.get("/app-version/:platform/:appVersion/:channel/:minBundleId/:bundleId", handleAppVersionCheck);
app.get("/app-version/:platform/:appVersion/:channel/:minBundleId/:bundleId/:cohort", handleAppVersionCheck);

app.get("/fingerprint/:platform/:fingerprintHash/:channel/:minBundleId/:bundleId", handleFingerprintCheck);
app.get("/fingerprint/:platform/:fingerprintHash/:channel/:minBundleId/:bundleId/:cohort", handleFingerprintCheck);

Deno.serve(app.fetch);
`;

function parseEnvFile(content) {
  const vars = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

async function resolveProjectInfo(repoRoot) {
  const hotEnvPath = path.join(repoRoot, ".env.hotupdater");
  let supabaseUrl = process.env.HOT_UPDATER_SUPABASE_URL || "";
  try {
    const content = await fs.readFile(hotEnvPath, "utf8");
    const parsed = parseEnvFile(content);
    supabaseUrl = supabaseUrl || parsed.HOT_UPDATER_SUPABASE_URL || "";
  } catch {
    // Fallback to .env below if .env.hotupdater is missing
  }
  if (!supabaseUrl) {
    try {
      const content = await fs.readFile(path.join(repoRoot, ".env"), "utf8");
      const parsed = parseEnvFile(content);
      supabaseUrl = parsed.SUPABASE_URL || "";
    } catch {
      // ignore
    }
  }

  let projectRef = "";
  try {
    const host = new URL(supabaseUrl).hostname;
    projectRef = host.split(".")[0] || "";
  } catch {
    // ignore
  }

  if (!supabaseUrl || !projectRef) {
    throw new Error("Could not determine Supabase project ref from .env.hotupdater (HOT_UPDATER_SUPABASE_URL).");
  }
  return { supabaseUrl: supabaseUrl.replace(/\/+$/, ""), projectRef };
}

async function prepareEdgeFunctionDir(workdir) {
  const targetDir = path.join(workdir, "supabase", "functions", FUNCTION_NAME);
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(path.join(targetDir, "index.ts"), EDGE_FUNCTION_CODE, "utf8");
  return targetDir;
}

async function verifyEndpoints(supabaseUrl) {
  const pingUrl = `${supabaseUrl}/functions/v1/${FUNCTION_NAME}/ping`;
  const checkUrl = `${supabaseUrl}/functions/v1/${FUNCTION_NAME}/app-version/android/2.1/production/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000`;

  const pingRes = await fetch(pingUrl);
  const pingText = await pingRes.text();
  if (!pingRes.ok) {
    throw new Error(`Ping check failed (${pingRes.status}): ${pingText}`);
  }
  console.log(`✅ Ping OK (${pingRes.status}): ${pingText}`);

  const checkRes = await fetch(checkUrl, {
    headers: { "Hot-Updater-SDK-Version": "0.35.12" },
  });
  const checkText = await checkRes.text();
  if (!checkRes.ok) {
    throw new Error(`Update check failed (${checkRes.status}): ${checkText}`);
  }
  const parsed = JSON.parse(checkText);
  console.log(`✅ Update check OK (${checkRes.status}): id=${parsed?.id || parsed?.status}, hasFileUrl=${Boolean(parsed?.fileUrl)}`);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const yesFlag = process.argv.includes("--yes");
  const repoRoot = process.cwd();
  const { supabaseUrl, projectRef } = await resolveProjectInfo(repoRoot);

  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "hot-updater-edge-"));
  const targetDir = await prepareEdgeFunctionDir(workdir);

  console.log(`Prepared HotUpdater Edge Function '${FUNCTION_NAME}' for project '${projectRef}'`);
  console.log(`Staging directory: ${targetDir}`);

  if (dryRun) {
    console.log("Dry-run complete. Inspect index.ts inside staging directory.");
    return;
  }

  try {
    const deployArgs = [
      "-y",
      "supabase",
      "functions",
      "deploy",
      FUNCTION_NAME,
      "--project-ref",
      projectRef,
      "--no-verify-jwt",
      ...(yesFlag ? ["--yes"] : []),
      "--workdir",
      workdir,
    ];

    console.log(`Running: npx ${deployArgs.join(" ")}`);
    const result = spawnSync("npx", deployArgs, {
      stdio: "inherit",
      env: process.env,
    });

    if (result.status !== 0) {
      console.error("\n❌ Supabase Edge Function deployment failed.");
      console.error("If not logged in to the account owning this project, run:");
      console.error("  npx -y supabase logout && npx -y supabase login && npm run ota:server:deploy");
      process.exit(result.status || 1);
    }

    await verifyEndpoints(supabaseUrl);
  } finally {
    await fs.rm(workdir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("❌ Error:", err?.message || err);
  process.exit(1);
});
