# CoinVault (FaceVaultApp) — Production Release Guide

This document describes the reproducible build, verification, OTA, and rollback procedures for **CoinVault** (`com.facevaultapp`).

---

## 1. Prerequisites

- **Node.js**: v20+ / v22+
- **JDK**: Java 17 (Azul Zulu 17 or OpenJDK 17 recommended for React Native 0.83+)
- **Android SDK**: Build-Tools `36.0.0`, `compileSdk 36`, `targetSdk 36`, `minSdk 24`
- **Android Release Keystore**: Dedicated rotated upload keystore (`android/app/<your-keystore>.jks`) stored safely offline / CI secret vault — **never committed to git**.
- **HotUpdater RSA Signing Keys**: Generated locally (`npx hot-updater keys generate`) under `./keys/` (gitignored), with the public key embedded natively before release.

---

## 2. Environment Separation (Dev vs. Production)

Keep local `.env` and `.env.hotupdater` untracked (never commit either file or reuse production secrets in dev):

```ini
APP_NAME=CoinVault
VERSION_NAME=2.2
VERSION_CODE=7
PACKAGE_NAME=com.facevaultapp

# Release Signing (supply locally or via CI secrets; build fails fast if missing)
RELEASE_STORE_FILE=CoinVault.jks
RELEASE_STORE_PASSWORD=<STRONG_STORE_PASSWORD>
RELEASE_KEY_ALIAS=<KEY_ALIAS>
RELEASE_KEY_PASSWORD=<STRONG_KEY_PASSWORD>

# AdMob & Supabase public client IDs
ADMOB_APP_ID=<ADMOB_APP_ID>
ADMOB_BANNER_ID=<ADMOB_BANNER_ID>
ADMOB_INTERSTITIAL_ID=<ADMOB_INTERSTITIAL_ID>
ADMOB_REWARDED_ID=<ADMOB_REWARDED_ID>
ADMOB_APP_OPEN_ID=<ADMOB_APP_OPEN_ID>

SUPABASE_URL=https://<PROJECT_REF>.supabase.co
SUPABASE_ANON_KEY=<SUPABASE_PUBLISHABLE_ANON_KEY>
```

> **Important:** Never add `ADMIN_OTP`, `ADMIN_PHONES`, `SUPABASE_SERVICE_ROLE_KEY`, or private third-party API keys to `.env` entries imported by `src/`. Store server secrets strictly in Supabase Secrets (`supabase secrets set`).

---

## 3. Pre-Flight Quality & Security Gates

Before building any store artifact, all four checks must pass cleanly:

```bash
npm run security:scan
npx tsc --noEmit
npm test -- --watchman=false --watchAll=false
npm audit --omit=dev --audit-level=critical
```

*(Note: Full JS/TS lint can be inspected cleanly with `npx eslint src/ App.jsx __tests__/`.)*

---

## 4. Building Production Release Artifacts

### Option A: Android App Bundle (`.aab`) for Google Play Console (Recommended)
```bash
# 1. Compile fresh JavaScript production bundle
npm run android-build

# 2. Build signed Android App Bundle (.aab)
npm run aab
```
Output: `android/app/build/outputs/bundle/release/app-release.aab`

### Option B: Universal APK for Local Verification
```bash
npm run android-build-release
```
Output: `android/app/build/outputs/apk/release/app-release.apk`

---

## 5. Signed Over-the-Air (OTA) Hot Updates & Edge Deployment

1. **Ensure native public key & RSA private key exist:**
   ```bash
   npx hot-updater keys generate
   npx hot-updater keys export-public
   ```
   Embed the exported public key in `android/app/src/main/AndroidManifest.xml` (`com.hotupdater.PUBLIC_KEY`) / `ios/FaceVaultApp/Info.plist` (`HOT_UPDATER_PUBLIC_KEY`) prior to native Play Store submission.
2. **Deploy signed Edge Functions (when backend code changes):**
   ```bash
   npm run ota:server:deploy
   npm run push:server:deploy -- --yes
   ```
3. **Deploy signed OTA JS bundle:**
   ```bash
   npm run ota -- -m "description of fix"
   ```

---

## 6. Emergency Rollback / Killswitch

1. **Disable / Roll back OTA Bundle:**
   ```bash
   npm run ota:console
   ```
   Disable the faulty deployment or promote the previous stable bundle ID.
2. **Emergency Native Update Enforcement:**
   Update `/app_config/version` via Admin / Firebase Admin SDK (`forceUpdate: true`, `minVersionCode: <safe_code>`), triggering `MainActivity` Google Play Immediate Update + `ForceUpdateModal`.
