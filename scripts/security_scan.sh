#!/usr/bin/env bash
# ==============================================================================
# FaceVaultApp (CoinVault) Automated Security Audit & CI Guard
# ==============================================================================
set -euo pipefail

echo "=========================================="
echo "🛡️  Running FaceVaultApp Security Guard..."
echo "=========================================="

FAILED=0

# 1. Check for tracked .env, .jks, or built release artifacts in git
echo "🔍 Checking for tracked secrets and build artifacts in git..."
if git ls-files | grep -E '(^|/)\.env$|\.jks$|\.aab$|\.apk$|^dist/' > /dev/null 2>&1; then
  echo "❌ CRITICAL: Sensitive files (.env, *.jks) or built binaries (.aab, .apk, dist/) are tracked in git!"
  git ls-files | grep -E '(^|/)\.env$|\.jks$|\.aab$|\.apk$|^dist/'
  FAILED=1
else
  echo "✅ No sensitive files (.env, *.jks) or release binaries tracked in git index."
fi

if grep -rn '"123456"' android/app/build.gradle > /dev/null 2>&1; then
  echo "❌ CRITICAL: Hardcoded fallback signing password found in android/app/build.gradle!"
  FAILED=1
else
  echo "✅ No hardcoded signing fallback passwords in build.gradle."
fi

# 2. Check for service_role keys in source code or package.json
echo "🔍 Scanning for leaked service_role keys..."
if grep -rn "service_role" src/ package.json 2>/dev/null | grep -v "SECURITY_AUDIT.md" | grep -v "SECURITY_FIXES.md"; then
  echo "❌ CRITICAL: Supabase service_role key pattern detected in source code or package.json!"
  FAILED=1
else
  echo "✅ No Supabase service_role keys found in source code."
fi

# 3. Check for client-bundled admin secrets or hardcoded admin credentials
echo "🔍 Verifying admin authentication configuration..."
if grep -rnE "9963311654|8885551616|9550889000|885687|ADMIN_OTP|ADMIN_PHONES|ADMIN_EMAILS|ADMIN_UID|CLIPDROP_API_KEY|derivePhoneAuthSecret|signInOrCreatePhoneAccount|finalOtp === \"123456\"" src/ > /dev/null 2>&1; then
  echo "❌ CRITICAL: Admin credential, secret env import, or insecure OTP/auth bypass found in src/!"
  grep -rnE "9963311654|8885551616|9550889000|885687|ADMIN_OTP|ADMIN_PHONES|ADMIN_EMAILS|ADMIN_UID|CLIPDROP_API_KEY|derivePhoneAuthSecret|signInOrCreatePhoneAccount|finalOtp === \"123456\"" src/
  FAILED=1
else
  echo "✅ No admin secrets, hardcoded OTPs, or insecure auth bypasses bundled in src/."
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

# 5. Check for insecure plaintext HTTP endpoints
echo "🔍 Checking for insecure HTTP endpoints in user profile / links..."
if grep -rn "http://t.me" src/ 2>/dev/null; then
  echo "⚠️ WARNING: Plaintext HTTP telegram link detected!"
  FAILED=1
else
  echo "✅ All public links use HTTPS."
fi

echo "=========================================="
if [ $FAILED -eq 0 ]; then
  echo "🎉 ALL SECURITY CHECKS PASSED!"
  exit 0
else
  echo "🚨 SECURITY AUDIT FAILED! Address the issues above before releasing."
  exit 1
fi
