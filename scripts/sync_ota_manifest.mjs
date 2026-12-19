#!/usr/bin/env node
/**
 * Deprecated: RTDB OTA manifest publishing removed for security (Finding 7).
 * OTA bundles must be served strictly via the signed Supabase Edge Function (`update-server`).
 */
console.error(
  "❌ Refused: Publishing OTA manifests to Firebase RTDB is disabled for security (Finding 7). Use `npm run ota` with signed HotUpdater bundles."
);
process.exit(1);
