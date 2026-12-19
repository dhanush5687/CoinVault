#!/usr/bin/env bash
# ==============================================================================
# FaceVaultApp (CoinVault) Automated Security Audit & CI Guard
# ==============================================================================
set -euo pipefail

echo "=========================================="
echo "🛡️  Running FaceVaultApp Security Guard..."
echo "=========================================="

FAILED=0

# 1. Check for tracked .env, private keys, or built release artifacts in git
echo "🔍 Checking for tracked secrets and build artifacts in git..."
if git ls-files | grep -E '(^|/)\.env$|\.jks$|\.pem$|\.aab$|\.apk$|^dist/' > /dev/null 2>&1; then
  echo "❌ CRITICAL: Sensitive files (.env, *.jks, *.pem) or built binaries (.aab, .apk, dist/) are tracked in git!"
  git ls-files | grep -E '(^|/)\.env$|\.jks$|\.pem$|\.aab$|\.apk$|^dist/'
  FAILED=1
else
  echo "✅ No sensitive files or release binaries tracked in git index."
fi

if grep -rn '"123456"' android/app/build.gradle > /dev/null 2>&1; then
  echo "❌ CRITICAL: Hardcoded fallback signing password found in android/app/build.gradle!"
  FAILED=1
else
  echo "✅ No hardcoded signing fallback passwords in build.gradle."
fi

# 2. Check for service_role keys, leftover Stallion keys, or private env secrets in source
echo "🔍 Scanning for leaked keys and private @env imports..."
if grep -rnE "service_role|ADMIN_OTP|ADMIN_PHONES|ADMIN_EMAILS|ADMIN_UID|CLIPDROP_API_KEY|derivePhoneAuthSecret|signInOrCreatePhoneAccount" src/ package.json 2>/dev/null; then
  echo "❌ CRITICAL: Private key, admin secret, or insecure auth helper found in src/ or package.json!"
  FAILED=1
else
  echo "✅ No service_role keys, client admin secrets, or derived-password helpers in src/."
fi

if grep -rnE "StallionAppToken|StallionPublicSigningKey|react-native-stallion" android/app/src/ ios/FaceVaultApp/ package.json src/ 2>/dev/null; then
  echo "❌ HIGH: Leftover Stallion OTA credentials or SDK found!"
  FAILED=1
else
  echo "✅ Zero leftover Stallion OTA tokens or SDK dependencies."
fi

# 3. Check for client wallet_balance updates & unauthenticated Edge deploy flags
echo "🔍 Checking wallet mutation & Edge Function deployment guards..."
if grep -rn "wallet_balance" src/ | grep -E "\.update\(" > /dev/null 2>&1; then
  echo "❌ HIGH: Direct client wallet_balance update detected in src/!"
  grep -rn "wallet_balance" src/ | grep -E "\.update\("
  FAILED=1
else
  echo "✅ Zero direct client wallet_balance updates in src/."
fi

if grep -rn -- "--no-verify-jwt" scripts/deploy_push_server.mjs > /dev/null 2>&1; then
  echo "❌ CRITICAL: send-chat-push deploy script still disables JWT verification!"
  FAILED=1
else
  echo "✅ send-chat-push enforces JWT verification."
fi

# 4. Check for open Firebase Realtime Database rules anywhere in database.rules.json
echo "🔍 Verifying database.rules.json integrity..."
if grep -rnE '"\.(read|write)"[[:space:]]*:[[:space:]]*true' database.rules.json > /dev/null 2>&1; then
  echo "❌ CRITICAL: database.rules.json contains unauthenticated .read or .write = true!"
  grep -rnE '"\.(read|write)"[[:space:]]*:[[:space:]]*true' database.rules.json
  FAILED=1
else
  echo "✅ Firebase Realtime Database rules contain zero unauthenticated read/write permissions."
fi

# 5. Check Android Network Security Config & HTTPS enforcement
echo "🔍 Checking HTTPS & Android network security config..."
if [ ! -f android/app/src/main/res/xml/network_security_config.xml ] || ! grep -q 'cleartextTrafficPermitted="false"' android/app/src/main/res/xml/network_security_config.xml; then
  echo "❌ MEDIUM: Missing release network_security_config.xml with cleartextTrafficPermitted=false!"
  FAILED=1
elif grep -rn "http://t.me" src/ > /dev/null 2>&1; then
  echo "❌ MEDIUM: Plaintext HTTP Telegram link detected!"
  FAILED=1
else
  echo "✅ Release network security config enforces HTTPS."
fi

echo "=========================================="
if [ $FAILED -eq 0 ]; then
  echo "🎉 ALL SECURITY CHECKS PASSED!"
  exit 0
else
  echo "🚨 SECURITY AUDIT FAILED! Address the issues above before releasing."
  exit 1
fi
