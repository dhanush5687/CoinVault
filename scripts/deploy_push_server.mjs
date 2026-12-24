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

  if (req.method === "GET" && url.pathname.endsWith("/version-config")) {
    try {
      const { accessToken } = await fetchGoogleAccessToken();
      const verRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/version.json\`, {
        headers: { Authorization: \`Bearer \${accessToken}\` },
      });
      const verData = verRes.ok ? await verRes.json() : null;
      return new Response(JSON.stringify({ config: verData || null }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ config: null, error: err instanceof Error ? err.message : String(err) }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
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
    const action = cleanText(body?.action || "send", 32);
    const target = body?.target; // "admin" | "user"
    const requestedUserId = cleanText(body?.userId, 64);
    const adminSessionId = cleanText(body?.adminSessionId, 80);
    const adminProof = cleanText(body?.adminProof, 64);

    const { accessToken, projectId } = await fetchGoogleAccessToken();

    const envAdminPhones = String(Deno.env.get("ADMIN_PHONES") || "")
      .split(",")
      .map((p) => p.replace(/\\D/g, "").slice(-10))
      .filter((p) => p.length >= 10);
    const envAdminEmails = String(Deno.env.get("ADMIN_EMAILS") || "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const envAdminOtp = String(Deno.env.get("ADMIN_OTP") || "").trim();

    const isConfiguredAdminIdentity = (extraPhone = "") => {
      const callerEmail = String(caller.email || "").toLowerCase();
      if (callerEmail && envAdminEmails.includes(callerEmail)) {
        return true;
      }
      const phoneDigits = String(extraPhone || caller.phone || "").replace(/\\D/g, "").slice(-10);
      if (phoneDigits && envAdminPhones.includes(phoneDigits)) {
        return true;
      }
      return envAdminPhones.some(
        (d) =>
          callerEmail === \`phone.\${d}@coinvault.com\` ||
          callerEmail === \`phone.91\${d}@coinvault.com\` ||
          callerEmail === \`phone_\${d}@phone.coinvault.app\` ||
          callerEmail === \`phone_91\${d}@phone.coinvault.app\`
      );
    };

    const promoteCallerAsAdmin = async () => {
      if (caller.app_metadata?.role === "admin" && caller.app_metadata?.is_admin === true) return;
      try {
        await sbAdmin.auth.admin.updateUserById(caller.id, {
          app_metadata: { ...(caller.app_metadata || {}), role: "admin", is_admin: true },
        });
      } catch (_) {}
    };

    const verifyAdminCaller = async (extraPhone = ""): Promise<boolean> => {
      if (caller.app_metadata?.role === "admin" || caller.app_metadata?.is_admin === true) {
        return true;
      }

      if (envAdminOtp && adminProof === envAdminOtp && isConfiguredAdminIdentity(extraPhone)) {
        await promoteCallerAsAdmin();
        return true;
      }

      if (isConfiguredAdminIdentity(extraPhone)) {
        const callerEmail = String(caller.email || "").toLowerCase();
        if (envAdminEmails.includes(callerEmail)) {
          await promoteCallerAsAdmin();
          return true;
        }
      }

      if (adminSessionId) {
        const sessRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/adminSession.json\`, {
          headers: { Authorization: \`Bearer \${accessToken}\` },
        });
        if (sessRes.ok) {
          const remoteSess = await sessRes.json();
          const remotePhoneDigits = String(remoteSess?.phone || "").replace(/\\D/g, "").slice(-10);
          const callerEmail = String(caller.email || "").toLowerCase();
          const matchesRemotePhoneEmail =
            Boolean(remotePhoneDigits) &&
            (callerEmail === \`phone.\${remotePhoneDigits}@coinvault.com\` ||
              callerEmail === \`phone.91\${remotePhoneDigits}@coinvault.com\` ||
              callerEmail === \`phone_\${remotePhoneDigits}@phone.coinvault.app\` ||
              callerEmail === \`phone_91\${remotePhoneDigits}@phone.coinvault.app\`);
          if (
            remoteSess?.sessionId === adminSessionId &&
            (remoteSess?.adminId === caller.id ||
              matchesRemotePhoneEmail ||
              !remoteSess?.adminId)
          ) {
            return true;
          }
        }
      }
      return false;
    };

    if (action === "claim_admin_session") {
      const reqPhone = cleanText(body?.phone, 32);
      const isOk = await verifyAdminCaller(reqPhone);
      if (!isOk || !adminSessionId) {
        return new Response(JSON.stringify({ error: "Admin authorization required" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const sessRecord = {
        sessionId: adminSessionId,
        deviceId: cleanText(body?.deviceId, 80) || "admin-device",
        phone: reqPhone,
        adminId: caller.id,
        email: caller.email || "",
        name: cleanText(body?.name, 40) || "Admin",
        loggedInAt: Date.now(),
      };
      const putRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/adminSession.json\`, {
        method: "PUT",
        headers: {
          Authorization: \`Bearer \${accessToken}\`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sessRecord),
      });
      return new Response(JSON.stringify({ claimed: putRes.ok }), {
        status: putRes.ok ? 200 : 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "clear_admin_session") {
      const isOk = await verifyAdminCaller();
      if (!isOk) {
        return new Response(JSON.stringify({ error: "Admin authorization required" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const sessRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/adminSession.json\`, {
        headers: { Authorization: \`Bearer \${accessToken}\` },
      });
      const remoteSess = sessRes.ok ? await sessRes.json() : null;
      if (!adminSessionId || !remoteSess || remoteSess?.sessionId === adminSessionId) {
        await fetch(\`\${FIREBASE_RTDB_URL}/app_config/adminSession.json\`, {
          method: "DELETE",
          headers: { Authorization: \`Bearer \${accessToken}\` },
        }).catch(() => {});
        await fetch(\`\${FIREBASE_RTDB_URL}/app_config/pushTokens/admin.json\`, {
          method: "DELETE",
          headers: { Authorization: \`Bearer \${accessToken}\` },
        }).catch(() => {});
      }
      return new Response(JSON.stringify({ cleared: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "send_user_chat_message") {
      const rawMsg = body?.message && typeof body.message === "object" ? body.message : {};
      const msgType = cleanText(rawMsg.type || "text", 24) || "text";
      const safeTimestamp = Number(rawMsg.timestamp) || Date.now();
      const safeText = cleanText(
        rawMsg.text || (msgType === "image" ? "📷 Image" : msgType === "audio" ? "🎤 Voice Message" : ""),
        2000
      );
      if (!safeText) {
        return new Response(JSON.stringify({ saved: false, error: "Empty message" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const senderLabel =
        cleanText(body?.userName || caller.user_metadata?.display_name || caller.phone || "User", 40) || "User";
      const safePayload: Record<string, unknown> = {
        sender: "user",
        senderId: caller.id,
        timestamp: safeTimestamp,
        type: msgType,
        text: safeText,
      };
      if (typeof rawMsg.imageUrl === "string" && rawMsg.imageUrl.length > 0) {
        safePayload.imageUrl = rawMsg.imageUrl;
      }
      if (typeof rawMsg.audioUrl === "string" && rawMsg.audioUrl.length > 0) {
        safePayload.audioUrl = rawMsg.audioUrl;
        if (rawMsg.duration !== undefined) safePayload.duration = Number(rawMsg.duration) || 0;
      }
      if (rawMsg.replyTo && typeof rawMsg.replyTo === "object") {
        safePayload.replyTo = rawMsg.replyTo;
      }

      const msgRes = await fetch(
        \`\${FIREBASE_RTDB_URL}/chats/\${encodeURIComponent(caller.id)}/messages.json\`,
        {
          method: "POST",
          headers: {
            Authorization: \`Bearer \${accessToken}\`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(safePayload),
        }
      );
      if (!msgRes.ok) {
        const errText = await msgRes.text().catch(() => "");
        return new Response(JSON.stringify({ saved: false, error: errText || "Chat write failed" }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const summary = cleanText(body?.summary || safeText, 200);
      await fetch(
        \`\${FIREBASE_RTDB_URL}/chats/\${encodeURIComponent(caller.id)}/metadata.json\`,
        {
          method: "PATCH",
          headers: {
            Authorization: \`Bearer \${accessToken}\`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            lastMessage: summary,
            lastTimestamp: safeTimestamp,
            unreadByAdmin: true,
            userName: senderLabel,
            userId: caller.id,
          }),
        }
      );

      // Deliver push to active Admin device
      const adminTokenRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/pushTokens/admin.json\`, {
        headers: { Authorization: \`Bearer \${accessToken}\` },
      });
      const adminTokenData = adminTokenRes.ok ? await adminTokenRes.json() : null;
      const adminFcmToken = adminTokenData?.token;
      let sent = false;
      if (adminFcmToken) {
        const pushTitle = \`💬 Message from \${senderLabel}\`;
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
                token: adminFcmToken,
                notification: { title: pushTitle, body: summary },
                android: {
                  priority: "HIGH",
                  ttl: "86400s",
                  notification: {
                    channel_id: "chat_messages",
                    sound: "default",
                    default_sound: true,
                    default_vibrate_timings: true,
                    notification_priority: "PRIORITY_HIGH",
                    visibility: "PUBLIC",
                  },
                },
                data: {
                  screen: "AdminChat",
                  userId: caller.id,
                  userName: senderLabel,
                  title: pushTitle,
                  body: summary,
                },
              },
            }),
          }
        );
        sent = fcmRes.ok;
      }

      return new Response(JSON.stringify({ saved: true, sent, userId: caller.id }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "publish_version_config") {
      const isAdminCaller = await verifyAdminCaller();
      if (!isAdminCaller) {
        return new Response(JSON.stringify({ error: "Admin authorization required" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const cfg = body?.config && typeof body.config === "object" ? body.config : {};
      const nextConfig = {
        latestVersion: cleanText(cfg.latestVersion, 24) || "1.0",
        latestVersionCode: Math.max(1, parseInt(String(cfg.latestVersionCode || 1), 10) || 1),
        minRequiredVersion: cleanText(cfg.minRequiredVersion, 24) || "1.0",
        minRequiredVersionCode: Math.max(1, parseInt(String(cfg.minRequiredVersionCode || 1), 10) || 1),
        forceUpdate: Boolean(cfg.forceUpdate),
        title: cleanText(cfg.title, 80) || "Update Required! 🚀",
        message: cleanText(cfg.message, 260) || "A new version of CoinVault is available on Google Play Store. Please update now to continue.",
        releaseNotes: String(cfg.releaseNotes || "").slice(0, 600),
        updateUrl: cleanText(cfg.updateUrl, 200) || "market://details?id=com.facevaultapp",
        playStoreUrl: cleanText(cfg.playStoreUrl, 200) || "https://play.google.com/store/apps/details?id=com.facevaultapp",
        lastUpdated: Date.now(),
      };

      const saveRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/version.json\`, {
        method: "PUT",
        headers: {
          Authorization: \`Bearer \${accessToken}\`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(nextConfig),
      });
      if (!saveRes.ok) {
        const errBody = await saveRes.text().catch(() => "");
        return new Response(JSON.stringify({ saved: false, error: errBody || "RTDB write failed" }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      let pushedCount = 0;
      let totalTokens = 0;
      if (body?.sendPush === true) {
        const tokensRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/pushTokens/users.json\`, {
          headers: { Authorization: \`Bearer \${accessToken}\` },
        });
        const tokensMap = tokensRes.ok ? (await tokensRes.json()) || {} : {};
        const tokenList = Array.from(
          new Set(
            Object.values(tokensMap)
              .map((entry: any) => (typeof entry?.token === "string" ? entry.token.trim() : ""))
              .filter(Boolean)
          )
        );
        totalTokens = tokenList.length;

        const pushTitle = cleanText(nextConfig.title, 80) || "Update Available 🚀";
        const pushBody = cleanText(nextConfig.message, 200) || \`Update to v\${nextConfig.latestVersion} on Google Play Store.\`;
        for (const token of tokenList) {
          try {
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
                    token,
                    notification: {
                      title: pushTitle,
                      body: pushBody,
                    },
                    android: {
                      priority: "HIGH",
                      ttl: "86400s",
                      notification: {
                        channel_id: "chat_messages",
                        sound: "default",
                        default_sound: true,
                        default_vibrate_timings: true,
                        notification_priority: "PRIORITY_HIGH",
                        visibility: "PUBLIC",
                      },
                    },
                    data: {
                      type: "force_update",
                      screen: "ForceUpdate",
                      title: pushTitle,
                      body: pushBody,
                      latestVersion: nextConfig.latestVersion,
                      forceUpdate: String(nextConfig.forceUpdate),
                      updateUrl: nextConfig.updateUrl,
                      playStoreUrl: nextConfig.playStoreUrl,
                    },
                  },
                }),
              }
            );
            if (fcmRes.ok) pushedCount += 1;
          } catch (_) {}
        }
      }

      return new Response(
        JSON.stringify({ saved: true, pushedCount, totalTokens, config: nextConfig }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "register_token") {
      const fcmToken = cleanText(body?.token, 512);
      const platform = cleanText(body?.platform || "android", 24);
      if (!fcmToken || (target !== "admin" && target !== "user")) {
        return new Response(JSON.stringify({ error: "Invalid token registration payload" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (target === "admin") {
        const isAdminCaller = await verifyAdminCaller();
        if (!isAdminCaller) {
          return new Response(JSON.stringify({ error: "Admin authorization required" }), {
            status: 403,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const putRes = await fetch(\`\${FIREBASE_RTDB_URL}/app_config/pushTokens/admin.json\`, {
          method: "PUT",
          headers: {
            Authorization: \`Bearer \${accessToken}\`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            token: fcmToken,
            sessionId: adminSessionId,
            platform,
            updatedAt: Date.now(),
          }),
        });
        return new Response(JSON.stringify({ registered: putRes.ok }), {
          status: putRes.ok ? 200 : 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const putRes = await fetch(
        \`\${FIREBASE_RTDB_URL}/app_config/pushTokens/users/\${encodeURIComponent(caller.id)}.json\`,
        {
          method: "PUT",
          headers: {
            Authorization: \`Bearer \${accessToken}\`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            token: fcmToken,
            userId: caller.id,
            platform,
            updatedAt: Date.now(),
          }),
        }
      );
      return new Response(JSON.stringify({ registered: putRes.ok }), {
        status: putRes.ok ? 200 : 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userName = cleanText(body?.userName || caller.user_metadata?.display_name || "User", 40) || "User";
    const msgText = cleanText(body?.message, 200);
    const customTitle = cleanText(body?.title, 80);
    const requestedScreen = cleanText(body?.screen, 32);
    const highlightPaymentId = cleanText(body?.highlightPaymentId, 80);

    if ((target !== "admin" && target !== "user") || !msgText) {
      return new Response(JSON.stringify({ error: "Invalid target or empty message" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let userId = caller.id;
    if (target === "user") {
      const isAdminCaller = await verifyAdminCaller();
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

    const title = customTitle || (target === "admin" ? \`💬 Message from \${userName}\` : "🎧 Support Team");
    const allowedScreens = new Set(["Chat", "AdminChat", "Wallet"]);
    const screen = allowedScreens.has(requestedScreen)
      ? requestedScreen
      : (target === "admin" ? "AdminChat" : "Chat");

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
              ttl: "86400s",
              notification: {
                channel_id: "chat_messages",
                sound: "default",
                default_sound: true,
                default_vibrate_timings: true,
                notification_priority: "PRIORITY_HIGH",
                visibility: "PUBLIC",
              },
            },
            data: {
              screen,
              userId,
              userName,
              title,
              body: msgText,
              ...(highlightPaymentId ? { highlightPaymentId } : {}),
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
    // Sync Admin allowlist/OTP secrets from local .env if present
    try {
      const envContent = await fs.readFile(path.join(process.cwd(), ".env"), "utf8");
      const envVars = parseEnvFile(envContent);
      const secretPairs = [];
      if (envVars.ADMIN_PHONES) secretPairs.push(`ADMIN_PHONES=${envVars.ADMIN_PHONES}`);
      if (envVars.ADMIN_EMAILS) secretPairs.push(`ADMIN_EMAILS=${envVars.ADMIN_EMAILS}`);
      if (envVars.ADMIN_OTP) secretPairs.push(`ADMIN_OTP=${envVars.ADMIN_OTP}`);
      if (secretPairs.length > 0) {
        const secRes = spawnSync(
          "npx",
          [
            "-y",
            "supabase",
            "secrets",
            "set",
            "--project-ref",
            projectRef,
            ...(yesFlag ? ["--yes"] : []),
            ...secretPairs,
          ],
          { stdio: "inherit", env: process.env }
        );
        if (secRes.status !== 0) process.exit(secRes.status || 1);
      }
    } catch {}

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
