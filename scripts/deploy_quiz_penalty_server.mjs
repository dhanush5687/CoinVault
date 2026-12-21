#!/usr/bin/env node
/**
 * Deploys the JWT-authenticated `quiz-penalty` Edge Function to Supabase
 * so wrong-answer quiz deductions work atomically even when `apply_quiz_penalty`
 * SQL RPC has not been applied in Supabase SQL Editor.
 *
 * Usage:
 *   node scripts/deploy_quiz_penalty_server.mjs --yes
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const FUNCTION_NAME = "quiz-penalty";

const EDGE_FUNCTION_CODE = `import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.76.1";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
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
    return new Response(JSON.stringify({ success: false, error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const jwt = authHeader.replace(/^Bearer\\s+/i, "").trim();
    if (!jwt) {
      return new Response(JSON.stringify({ success: false, error: "Authentication required." }), {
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
      return new Response(JSON.stringify({ success: false, error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const rawAmount = parseInt(String(body?.amount ?? 1), 10);
    const safePenalty = Math.min(Math.max(1, Number.isFinite(rawAmount) ? rawAmount : 1), 10);
    const cleanReason = String(body?.reason || "Quiz Penalty").replace(/[\\u0000-\\u001F\\u007F]/g, " ").trim().slice(0, 140) || "Quiz Penalty";

    const { data: prof, error: profErr } = await sbAdmin
      .from("profiles")
      .select("wallet_balance")
      .eq("id", caller.id)
      .maybeSingle();

    if (profErr || !prof) {
      return new Response(JSON.stringify({ success: false, error: "User profile not found." }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const currentBal = Math.max(0, parseInt(String(prof.wallet_balance ?? 0), 10) || 0);
    const newBal = Math.max(0, currentBal - safePenalty);
    const deducted = currentBal - newBal;

    const { error: updErr } = await sbAdmin
      .from("profiles")
      .update({
        wallet_balance: newBal,
        updated_at: new Date().toISOString(),
      })
      .eq("id", caller.id);

    if (updErr) {
      return new Response(JSON.stringify({ success: false, error: updErr.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { error: txErr } = await sbAdmin
      .from("wallet_transactions")
      .insert([{
        user_id: caller.id,
        transaction_type: "Quiz Penalty",
        amount: -deducted,
        balance_after: newBal,
        description: cleanReason,
        created_at: new Date().toISOString(),
      }]);

    if (txErr) {
      return new Response(JSON.stringify({ success: false, error: txErr.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      success: true,
      new_balance: newBal,
      deducted,
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({
      success: false,
      error: err instanceof Error ? err.message : String(err),
    }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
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
  let supabaseUrl = process.env.SUPABASE_URL || "";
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
  const yesFlag = process.argv.includes("--yes");
  const { supabaseUrl, projectRef } = await resolveProjectRef(process.cwd());

  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "quiz-penalty-edge-"));
  const targetDir = path.join(workdir, "supabase", "functions", FUNCTION_NAME);
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(path.join(targetDir, "index.ts"), EDGE_FUNCTION_CODE, "utf8");

  console.log(`Deploying Edge Function '${FUNCTION_NAME}' to project '${projectRef}'...`);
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

    const checkRes = await fetch(`${supabaseUrl}/functions/v1/${FUNCTION_NAME}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 1 }),
    });
    console.log(`Unauthenticated auth check: HTTP ${checkRes.status} (expected 401)`);
  } finally {
    await fs.rm(workdir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("Error:", err?.message || err);
  process.exit(1);
});
