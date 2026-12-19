#!/usr/bin/env node
/**
 * Syncs the latest enabled HotUpdater bundle from Supabase to Firebase RTDB
 * (/app_config/ota/<platform>/<channel>) with a long-lived signed Storage URL.
 *
 * Ensures OTA works reliably even when the Supabase Edge Function update-server
 * is offline or not yet deployed. Runs automatically after `npm run ota`.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const FIREBASE_RTDB_URL = "https://facevaultapp-bb50e-default-rtdb.firebaseio.com";
const SIGNED_URL_EXPIRY_SECONDS = 60 * 60 * 24 * 365;

function parseEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const vars = {};
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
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

function parseStorageUri(uri) {
  const parsed = new URL(uri);
  if (parsed.protocol !== "supabase-storage:") {
    throw new Error(`Unsupported storage URI protocol: ${uri}`);
  }
  const bucket = parsed.host;
  const objectPath = parsed.pathname.replace(/^\/+/, "");
  if (!bucket || !objectPath) {
    throw new Error(`Invalid storage URI: ${uri}`);
  }
  return { bucket, objectPath };
}

async function main() {
  const repoRoot = process.cwd();
  const env = {
    ...parseEnv(path.join(repoRoot, ".env")),
    ...parseEnv(path.join(repoRoot, ".env.hotupdater")),
    ...process.env,
  };

  const supabaseUrl = env.HOT_UPDATER_SUPABASE_URL || env.SUPABASE_URL;
  const serviceKey = env.HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Missing HOT_UPDATER_SUPABASE_URL or HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY");
  }

  const supabase = createClient(supabaseUrl, serviceKey);
  const { data: rows, error } = await supabase
    .from("bundles")
    .select("id, platform, channel, enabled, should_force_update, target_app_version, message, file_hash, storage_uri")
    .eq("platform", "android")
    .eq("channel", "production")
    .eq("enabled", true)
    .order("id", { ascending: false })
    .limit(1);

  if (error) {
    throw new Error(`Supabase query failed: ${error.message}`);
  }
  if (!rows || rows.length === 0) {
    console.log("ℹ️ No enabled Android production bundle found in Supabase to sync.");
    return;
  }

  const latest = rows[0];
  const { bucket, objectPath } = parseStorageUri(latest.storage_uri);
  const { data: signedData, error: signErr } = await supabase.storage
    .from(bucket)
    .createSignedUrl(objectPath, SIGNED_URL_EXPIRY_SECONDS);

  if (signErr || !signedData?.signedUrl) {
    throw new Error(`Failed to sign bundle URL: ${signErr?.message || "missing signedUrl"}`);
  }

  const manifest = {
    id: latest.id,
    enabled: true,
    platform: latest.platform,
    channel: latest.channel,
    targetAppVersion: latest.target_app_version || "*",
    shouldForceUpdate: latest.should_force_update !== false,
    message: latest.message || "Live OTA update",
    fileHash: latest.file_hash || null,
    fileUrl: signedData.signedUrl,
    syncedAt: new Date().toISOString(),
  };

  const rtdbEndpoint = `${FIREBASE_RTDB_URL}/app_config/ota/${latest.platform}/${latest.channel}.json`;
  const resp = await fetch(rtdbEndpoint, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(manifest),
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error(`Firebase RTDB OTA manifest sync failed (${resp.status}): ${body}`);
  }

  console.log(`✅ Synced OTA fallback manifest (${latest.id}) to Firebase /app_config/ota/${latest.platform}/${latest.channel}`);
}

main().catch((err) => {
  console.error("❌ OTA manifest sync error:", err?.message || err);
  process.exit(1);
});
