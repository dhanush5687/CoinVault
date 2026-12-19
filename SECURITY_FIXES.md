# Phase 2 Security Hardening Report — FaceVaultApp (CoinVault)

> **Branch:** `security-hardening` (created cleanly from `Coinvalt_HotUpdate` baseline `e675eb1`; **not pushed to remote**)  
> **Date:** 2026-12-19  
> **Phase 3 Gate:** Awaiting user reply **`"START PHASE 3"`** before starting production-readiness phase.

---

## 1. Findings → Commits → Status

| # | Severity | Finding Summary | Commit | Status | Verification |
|---|---|---|---|---|---|
| 1 | Critical | Lock down Firebase RTDB rules (`database.rules.json`) | `cccc982` | **Partially fixed** *(Needs manual Firebase deploy & Firebase Auth/proxy alignment)* | JSON valid, `security:scan` + Jest rule test pass |
| 2 | Critical | Client-bundled Admin OTP/phones (`@env`) & `.env` admin session flow | `f0a9623` *(restored by owner request)* | **Open / Reverted (Owner Requested)** *(Restored past `.env` Admin OTP flow because Twilio SMS is unavailable; security risk remains until moved to server MFA/JWT)* | ESLint passes |
| 3 | Critical | Deterministic `derivePhoneAuthSecret` & `"123456"` client OTP fallback | `caa52c5` *(restored by owner request)* | **Open / Reverted (Owner Requested)** *(Restored past default OTP `123456` phone login because user has no Twilio account; security risk remains until Firebase Phone Auth or SMS provider is added)* | `npm test` passes |
| 4 | Critical | Stop tracking `.aab`/`.apk`/`dist/` in git, remove `"123456"` keystore fallback in `build.gradle` | `c8cf646` | **Partially fixed** *(Historical secrets/keystore prior to `0d6bbea` still require manual rotation)* | `git ls-files` clean, `security:scan` passes |
| 5 | Critical | Require verified JWT + caller role checks on `send-chat-push` Edge Function & client bearer header | `eac61e1` | **Partially fixed** *(Requires deploying updated Edge Function via `npm run push:server:deploy`)* | `node --check` passes, ESLint 0 errors, `security:scan` passes |
| 6 | High | Remove client `profiles.wallet_balance` update fallbacks (`atomicRewardCoins`, `atomicProcessWithdrawal`, Watch, Quiz, Games, Admin) | `a972b46` | **Fixed** *(Client side; server SQL deployment needed via Finding 8)* | Grep confirms 0 client `wallet_balance` updates, `security:scan` passes |
| 7 | High | Enable HotUpdater bundle signing (`hot-updater.config.ts` + `ab6738b`) & remove writable RTDB `/app_config/ota` fallback (`otaResolver.js`) | `6ae74b3`, `ab6738b` | **Partially fixed** *(Requires generating RSA keypair + embedding public key natively)* | ESLint 0 errors, Jest `otaResolver` tests pass |
| 8 | High | Commit full declarative Supabase RLS, sensitive-column `BEFORE UPDATE` trigger, & rate-limited/admin RPCs (`supabase_security_hardening.sql`) | `a26906f` | **Partially fixed** *(Must execute `supabase_security_hardening.sql` in Supabase SQL Editor)* | `security:scan` passes; live DB execution `NOT VERIFIED` |
| 9 | High | Remove leftover Stallion OTA credentials (`StallionAppToken` `spb_…[REDACTED]`), SDK (`115` packages), & empty `NSLocationWhenInUseUsageDescription` | `8c19511` | **Partially fixed** *(Requires `cd ios && pod install` on macOS + revoking Stallion token)* | `npm uninstall` clean, `security:scan` passes |
| 10 | High | Resolve npm audit critical advisories (`5 -> 0` critical), pin `package.json` versions, & fix Jest + add security tests | `07d62b5` | **Fixed** *(10 transitive high advisories remain in non-upgraded major SDKs)* | `npm test` `6/6` pass, `npm audit` critical = 0 |
| 11 | Medium | Add Android `network_security_config.xml` (release HTTPS-only) & strict HTTPS domain check in `quizService.js` | `b7d3a8e` | **Fixed** | `npm test` `6/6` pass, `security:scan` passes |
| 12 | Medium | Remove `AsyncStorage` JWT fallback, move `ADMIN_ACTIVE_SESSION` to `EncryptedStorage`, strip PII `console.log` | `5505dd6` | **Fixed** | ESLint 0 errors, `npm test` `6/6` pass |
| 13 | Medium | Remove unused `CAMERA` permission, drop GPS `latitude`/`longitude` tracking, add Privacy/Data Safety dialog, stop Play Store HTML scraping | `8305e3b` | **Partially fixed** *(Requires hosting real web Privacy Policy & Account Deletion URLs in Play Console)* | `npm test` `6/6` pass, `security:scan` passes |
| 14 | Low/Info | Harden `scripts/security_scan.sh` & add `.github/workflows/security.yml` CI gate | `8de6cf8` | **Fixed** | `npm run security:scan` & `npm test` `6/6` pass |

---

## 2. Manual Actions Required From You (Outside Codebase)

> **I must rotate these secrets manually** (previously committed before `0d6bbea`, stored in `.env`, or shipped in earlier binaries):
> 1. **`ADMIN_OTP`** (`.env:40`, `8856…[REDACTED]`) — Delete from client build usage and move strictly to Supabase Secrets if using server-side verification, or retire static OTP entirely in favor of real SMS/MFA.
> 2. **`CLIPDROP_API_KEY`** (`.env:1`, `7f98…[REDACTED]`) — Revoke/rotate in Clipdrop dashboard (unused in app) and remove from `.env`.
> 3. **Stallion App Token (`spb_…[REDACTED]`)** — Revoke/delete project/token in Stallion dashboard.
> 4. **Android Release Keystore (`android/app/CoinVault.jks` from pre-`0d6bbea` git history & `1234…` password in `.env:32,34`)** — If Google Play App Signing is active, request an **Upload Key Reset** in Play Console, generate a new keystore with strong passwords, and set `RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD` in local `.env` / CI secrets (never commit `.jks` or `.env`).
> 5. **`HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY`** (`.env.hotupdater:2`) & Google Play/FCM service account key — Rotate if `.env`/backups were ever shared outside your machine.

### Backend, Console & Build Steps Needed Before Next Release
1. **Supabase SQL & Auth (`uwpnfnwqluxhzlnewcgp`):**
   - Paste and execute the updated [supabase_security_hardening.sql](file:///Users/dhanushraj/Desktop/desktopReactNativeApps/FaceVaultApp/FaceVaultApp/supabase_security_hardening.sql) in the Supabase SQL Editor.
   - Promote your Admin account in Supabase Dashboard / SQL (`UPDATE public.profiles SET is_admin = TRUE WHERE id = '<ADMIN_UUID>';` and/or set `app_metadata: { "role": "admin" }` via Supabase Auth Admin API).
   - Enable and configure a working SMS OTP provider (Twilio / MSG91) under **Authentication → Providers → Phone** (since deterministic/default `"123456"` client login has been removed).
   - Require password reset / re-login for any legacy accounts created under the old derived-password phone scheme.
2. **Deploy Hardened Push Edge Function:**
   - Run `npm run push:server:deploy -- --yes` so `send-chat-push` deploys **with** JWT verification enabled.
3. **Firebase Realtime Database (`facevaultapp-bb50e`):**
   - Deploy locked [database.rules.json](file:///Users/dhanushraj/Desktop/desktopReactNativeApps/FaceVaultApp/FaceVaultApp/database.rules.json) via Firebase CLI (`firebase deploy --only database`) or Firebase Console.
   - **Architecture Note:** Because `database.rules.json` now requires `auth != null`, client-side RTDB writes will fail once published unless clients either sign into Firebase Auth (`signInWithCustomToken` minted from a Supabase Edge Function) OR RTDB reads/writes (`users`, `wallets`, `withdraw_requests`, `adminSession`, `pushTokens`) are proxied via authenticated Supabase Edge Functions.
4. **HotUpdater RSA Signing Keys (Before Deploying OTA or Release Build):**
   - Run `npx hot-updater keys generate` (saves keys under `./keys/` which is now `.gitignore`d) and follow `npx hot-updater keys export-public` to embed `<meta-data android:name="com.hotupdater.PUBLIC_KEY" android:value="..." />` into `AndroidManifest.xml` (and `HOT_UPDATER_PUBLIC_KEY` in `Info.plist`) before your next native Play Store release. *(Ensure the current live native binary also has the public key embedded before enabling `signing.enabled: true` for production OTA deployments.)*
5. **iOS & Store Compliance:**
   - Run `cd ios && pod install` on macOS to remove `react-native-stallion` cleanly from `ios/Podfile.lock` and `ios/Pods/`.
   - Host your public Privacy Policy + Account Deletion web URLs, and update Google Play **Data Safety** + **App Store Privacy** disclosures cleanly.
   - Restrict your Google Cloud / Firebase Android API key by package name (`com.facevaultapp`) + release SHA-1 fingerprint.

---

## 3. Remaining Risks & Unverified Items

- **Unverified Live Deployments (`NOT VERIFIED`):** Live Supabase SQL tables/policies, live Supabase Auth SMS provider config, live Firebase RTDB rule enforcement, and live `send-chat-push` JWT rejection were not executed against production servers.
- **Unverified Native Builds (`NOT VERIFIED`):**
  - Android Release Gradle (`./gradlew bundleRelease`) could not run because `android/app/CoinVault.jks` is intentionally absent on disk and `signingConfigs.release` now fails fast without signing credentials.
  - iOS Xcode/CocoaPods native build was not executed here.
- **Remaining npm Advisories:** `npm audit --omit=dev` shows **0 critical**, **10 high** (9 from transitive `@grpc/grpc-js` / `@firebase/firestore` inside `@react-native-firebase/*` `23.8.4` and 1 from `hono` inside `@hot-updater/supabase` `0.35.12` CLI tooling — upgrades require semver-major changes to `@react-native-firebase` / `@hot-updater`), **17 moderate**, **8 low**.
- **Client-Side Guard Scope:** Features like Watch & Earn AdMob verification (`AdMob SSV`) and server-evaluated Quiz/Game sessions still rely on client triggers calling `reward_user_coins` (now rate-limited at 20 calls/min and capped at 100 coins, with no direct client `wallet_balance` table writes). Full anti-cheat requires AdMob SSV callbacks and server-verified game/quiz sessions.
- **Pre-existing ESLint / TS Checks:** `npx tsc --noEmit` still flags `@types/node` absence for `hot-updater.config.ts` (`process` / `node:fs` types in RN project tsconfig). Full-repo `eslint` has pre-existing style warnings/errors in untouched UI screen files; all modified security modules pass ESLint with 0 errors.

---

## 4. Verification Results & Re-Test Checklist

### Checks Executed on Branch `security-hardening`
- **`npm test -- --watchman=false --watchAll=false`**: **PASSED** (`2 test suites, 6/6 tests passed`: `__tests__/App.test.tsx` + `__tests__/security.test.js`).
- **`npm run security:scan`**: **PASSED** (verifies `.gitignore`/git index hygiene, zero `"123456"` signing fallbacks, zero client `ADMIN_*`/`service_role`/`Stallion*` secrets, zero client `wallet_balance` updates, JWT verification on `send-chat-push`, zero open RTDB rules, release HTTPS network config).
- **`npx eslint` on modified JS services/configs/tests**: **0 errors** across all security-modified service/config/test files (`src/screens/PhoneScreen.jsx` and `src/screens/OTPScreen.jsx` retain pre-existing `slideAnim` `exhaustive-deps` hook lint notice on unmodified `useEffect` lines).
- **`npm audit --omit=dev`**: **0 critical** vulnerabilities remaining.

### Dynamic Re-Test Checklist (Run in Staging / Emulator Before Play Release)
1. **RTDB Lockdown Check:** `curl -s "https://facevaultapp-bb50e-default-rtdb.firebaseio.com/users.json"` returns `Permission denied` (`401`).
2. **Push Function Auth Check:** `curl -X POST https://uwpnfnwqluxhzlnewcgp.supabase.co/functions/v1/send-chat-push` without `Authorization` returns `401 Unauthorized`; calling with a non-admin JWT and `"target":"user"` returns `403 Forbidden`.
3. **Auth & Phone Bypass Check:** Entering `"123456"` on `OTPScreen` fails unless validated by SMS provider; APK JS bundle decompilation (`strings index.android.bundle`) yields zero admin phones, OTPs, or Stallion tokens.
4. **Wallet Tamper Check:** Calling Supabase REST `PATCH /rest/v1/profiles` with `{ wallet_balance: 99999 }` as an authenticated user fails with trigger exception (`Direct client modification of wallet_balance is forbidden`).
5. **Signed OTA Tamper Check:** Serving an unsigned bundle or external non-Supabase `fileUrl` is rejected on-device before loading.
6. **Release Build Verification:** With your rotated `CoinVault.jks` + `.env` release passwords configured locally, run `npm run aab` and inspect `AndroidManifest.xml` merged release flags (`usesCleartextTraffic="false"`, `allowBackup="false"`, no `CAMERA` permission).
