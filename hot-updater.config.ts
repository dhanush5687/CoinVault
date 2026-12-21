import 'dotenv/config';
import { existsSync } from 'node:fs';
import { defineConfig } from 'hot-updater';
import { supabaseStorage, supabaseDatabase } from "@hot-updater/supabase";
import { bare } from "@hot-updater/bare";

if (existsSync(".env.hotupdater") && typeof (process as any).loadEnvFile === "function") {
  (process as any).loadEnvFile(".env.hotupdater");
}

export default defineConfig({
  updateStrategy: "appVersion",
  build: bare({
    enableHermes: true,
  }),
  signing: {
    // Disabled until a new Play Store build ships with com.hotupdater.PUBLIC_KEY baked into AndroidManifest.xml
    enabled: false,
    privateKeyPath: process.env.HOT_UPDATER_PRIVATE_KEY_PATH || "./keys/private-key.pem",
  },
  storage: supabaseStorage({
    supabaseUrl: process.env.HOT_UPDATER_SUPABASE_URL!,
    supabaseServiceRoleKey: process.env.HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY!,
    bucketName: process.env.HOT_UPDATER_SUPABASE_BUCKET_NAME!,
  }),
  database: supabaseDatabase({
    supabaseUrl: process.env.HOT_UPDATER_SUPABASE_URL!,
    supabaseServiceRoleKey: process.env.HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY!,
  }),
});
