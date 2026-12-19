#!/usr/bin/env node
/**
 * Prepares and deploys the FCM HTTP v1 Chat Push Notification Edge Function
 * (`send-chat-push`) to Supabase.
 *
 * Usage:
 *   node scripts/deploy_push_server.mjs --dry-run
 *   npm run push:server:deploy -- --yes
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const FUNCTION_NAME = "send-chat-push";
const FIREBASE_RTDB_URL = "https://facevaultapp-bb50e-default-rtdb.firebaseio.com";
const DEFAULT_FCM_PROJECT_ID = "facevaultapp-bb50e";

const EDGE_FUNCTION_CODE = `import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.76.1";

const FIREBASE_RTDB_URL = "${FIREBASE_RTDB_URL}";
const DEFAULT_PROJECT_ID = "${DEFAULT_FCM_PROJECT_ID}";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const cleanText = (val: unknown, maxLen: number): string =>
  String(val || "").replace(/[\\u0000-\\u001F\\u007F]/g, " ").trim().slice(0, maxLen);

const base64UrlEncode = (input: Uint8Array | string): string => {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
};

const pemToDer = (pem: string): ArrayBuffer => {
  const cleaned = pem
    .replace(/\\\\n/g, "\\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
};

const getServiceAccountConfig = () => {
  const rawJson = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
  if (rawJson) {
    const parsed = JSON.parse(rawJson);
    return {
      projectId: parsed.project_id || DEFAULT_PROJECT_ID,
      clientEmail: parsed.client_email || "",
      privateKey: parsed.private_key || "",
    };
  }
  return {
    projectId: Deno.env.get("FCM_PROJECT_ID") || DEFAULT_PROJECT_ID,
    clientEmail: Deno.env.get("FCM_CLIENT_EMAIL") || "",
    privateKey: Deno.env.get("FCM_PRIVATE_KEY") || "",
  };
};

const fetchGoogleAccessToken = async (): Promise<{ accessToken: string; projectId: string }> => {
  const { projectId, clientEmail, privateKey } = getServiceAccountConfig();
  if (!clientEmail || !privateKey) {
    throw new Error("Missing FCM service account secrets (FCM_SERVICE_ACCOUNT_JSON or FCM_CLIENT_EMAIL/FCM_PRIVATE_KEY).");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database",
      aud: "https://oauth2.googleapis.com/token",
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const signingInput = \`\${header}.\${claim}\`;
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = \`\${signingInput}.\${base64UrlEncode(new Uint8Array(signature))}\`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(\`OAuth token exchange failed (\${tokenRes.status}): \${errText}\`);
  }
  const tokenJson = await tokenRes.json();
  return { accessToken: tokenJson.access_token, projectId };
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  if (req.method === "GET" && url.pathname.endsWith("/ping")) {
    return new Response("pong", { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const jwt = authHeader.replace(/^Bearer\\s+/i, "").trim();
    if (!jwt) {
      return new Response(JSON.stringify({ error: "Missing authorization token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const sbAdmin = createClient(supabaseUrl, serviceKey);
    const { data: userData, error: authErr } = await sbAdmin.auth.getUser(jwt);
    const caller = userData?.user;
    if (authErr || !caller?.id) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const target = body?.target; // "admin" | "user"
    const requestedUserId = cleanText(body?.userId, 64);
    const userName = cleanText(body?.userName || caller.user_metadata?.display_name || "User", 40) || "User";
    const msgText = cleanText(body?.message, 200);

    if ((target !== "admin" && target !== "user") || !msgText) {
      return new Response(JSON.stringify({ error: "Invalid target or empty message" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let userId = caller.id;
    if (target === "user") {
      let isAdminCaller =
        caller.app_metadata?.role === "admin" || caller.app_metadata?.is_admin === true;
      if (!isAdminCaller) {
        const { data: prof } = await sbAdmin
          .from("profiles")
          .select("is_admin")
          .eq("id", caller.id)
          .maybeSingle();
        isAdminCaller = prof?.is_admin === true;
      }
      if (!isAdminCaller) {
        return new Response(JSON.stringify({ error: "Admin authorization required" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!requestedUserId || !/^[0-9a-f-]{36}$/i.test(requestedUserId)) {
        return new Response(JSON.stringify({ error: "Valid userId required for user push" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      userId = requestedUserId;
    }

    const tokenPath =
      target === "admin"
        ? "/app_config/pushTokens/admin.json"
        : \`/app_config/pushTokens/users/\${encodeURIComponent(userId)}.json\`;

    const { accessToken, projectId } = await fetchGoogleAccessToken();
    const rtdbRes = await fetch(\`\${FIREBASE_RTDB_URL}\${tokenPath}\`, {
      headers: { Authorization: \`Bearer \${accessToken}\` },
    });
    const rtdbData = rtdbRes.ok ? await rtdbRes.json() : null;
    const fcmToken = rtdbData?.token;

    if (!fcmToken) {
      return new Response(
        JSON.stringify({ sent: false, reason: "Recipient has no registered FCM token" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const title = target === "admin" ? \`💬 Message from \${userName}\` : "🎧 Support Team";
    const screen = target === "admin" ? "AdminChat" : "Chat";

    const fcmRes = await fetch(
      \`https://fcm.googleapis.com/v1/projects/\${projectId}/messages:send\`,
      {
        method: "POST",
        headers: {
          Authorization: \`Bearer \${accessToken}\`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token: fcmToken,
            notification: {
              title,
              body: msgText,
            },
            android: {
              priority: "HIGH",
              notification: {
                channel_id: "chat_messages",
                sound: "default",
              },
            },
            data: {
              screen,
              userId,
              userName,
              title,
              body: msgText,
            },
          },
        }),
      }
    );

    const fcmText = await fcmRes.text();
    if (!fcmRes.ok) {
      return new Response(
        JSON.stringify({ sent: false, status: fcmRes.status, error: fcmText }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ sent: true, response: JSON.parse(fcmText) }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ sent: false, error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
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

async function resolveProjectRef(repoRoot) {
  const hotEnvPath = path.join(repoRoot, ".env.hotupdater");
  let supabaseUrl = process.env.HOT_UPDATER_SUPABASE_URL || "";
  try {
    const content = await fs.readFile(hotEnvPath, "utf8");
    supabaseUrl = supabaseUrl || parseEnvFile(content).HOT_UPDATER_SUPABASE_URL || "";
  } catch {}
  if (!supabaseUrl) {
    try {
      const content = await fs.readFile(path.join(repoRoot, ".env"), "utf8");
      supabaseUrl = parseEnvFile(content).SUPABASE_URL || "";
    } catch {}
  }
  const host = new URL(supabaseUrl).hostname;
  const projectRef = host.split(".")[0] || "";
  return { supabaseUrl: supabaseUrl.replace(/\/+$/, ""), projectRef };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const yesFlag = process.argv.includes("--yes");
  const { supabaseUrl, projectRef } = await resolveProjectRef(process.cwd());

  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "chat-push-edge-"));
  const targetDir = path.join(workdir, "supabase", "functions", FUNCTION_NAME);
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(path.join(targetDir, "index.ts"), EDGE_FUNCTION_CODE, "utf8");

  console.log(`Prepared Push Edge Function '${FUNCTION_NAME}' for project '${projectRef}'`);
  if (dryRun) {
    console.log(`Staging directory: ${targetDir}`);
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
      ...(yesFlag ? ["--yes"] : []),
      "--workdir",
      workdir,
    ];
    const res = spawnSync("npx", deployArgs, { stdio: "inherit", env: process.env });
    if (res.status !== 0) process.exit(res.status || 1);

    const pingRes = await fetch(`${supabaseUrl}/functions/v1/${FUNCTION_NAME}/ping`);
    const pingText = await pingRes.text();
    if (!pingRes.ok) {
      throw new Error(`Ping failed (${pingRes.status}): ${pingText}`);
    }
    console.log(`✅ Push Edge Function Ping OK (${pingRes.status}): ${pingText}`);
  } finally {
    await fs.rm(workdir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("❌ Error:", err?.message || err);
  process.exit(1);
});
