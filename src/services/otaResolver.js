import { NativeModules } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

const HOT_UPDATER_SDK_VERSION = "0.35.12";

const ALLOWED_OTA_HOST = "uwpnfnwqluxhzlnewcgp.supabase.co";
const OTA_LOOP_GUARD_KEY = "OTA_FORCE_RELOAD_GUARD_V1";
const OTA_LOOP_WINDOW_MS = 5 * 60 * 1000;

export const OTA_EDGE_BASE_URL =
  `https://${ALLOWED_OTA_HOST}/functions/v1/update-server`;

export const isTrustedOtaBundleUrl = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === ALLOWED_OTA_HOST
    );
  } catch {
    return false;
  }
};

export const validateOtaUpdatePayload = (edgeInfo) => {
  if (!edgeInfo || typeof edgeInfo !== "object") return null;
  if (edgeInfo.status === "UP_TO_DATE") return edgeInfo;
  if (!edgeInfo.id) return null;

  // Allow NIL_UUID forced rollback payload with null fileUrl
  if (edgeInfo.fileUrl === null || edgeInfo.fileUrl === undefined) {
    return edgeInfo;
  }

  if (!isTrustedOtaBundleUrl(edgeInfo.fileUrl)) {
    return null;
  }

  if (!edgeInfo.fileHash || typeof edgeInfo.fileHash !== "string") {
    return null;
  }

  return edgeInfo;
};

const fetchJsonWithTimeout = async (url, options = {}, timeoutMs = 4500) => {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
};

/**
 * Resolves OTA updates strictly via the trusted Supabase Edge Function
 * with HTTPS origin and integrity-hash validation (Finding 7).
 */
export const isDebugNativeBuild = () =>
  Boolean(NativeModules?.NetworkSecurityModule?.isDebugBuild);

export function createResilientOtaResolver(options = {}) {
  const { allowInDev = false } = options;

  return {
    checkUpdate: async (params) => {
      // Debug APKs (including standalone --dev false debug builds) pass jsBundleFilePath = null
      // in MainApplication.kt; running HotUpdater reloads there causes an infinite restart loop.
      if (isDebugNativeBuild() || (!allowInDev && typeof __DEV__ !== "undefined" && __DEV__)) {
        return null;
      }

      const timeoutMs = params.requestTimeout || 4500;
      const cohortPath = `/${encodeURIComponent(params.cohort || "1")}`;
      const edgeUrl =
        params.updateStrategy === "fingerprint" && params.fingerprintHash
          ? `${OTA_EDGE_BASE_URL}/fingerprint/${params.platform}/${params.fingerprintHash}/${params.channel}/${params.minBundleId}/${params.bundleId}${cohortPath}`
          : `${OTA_EDGE_BASE_URL}/app-version/${params.platform}/${params.appVersion}/${params.channel}/${params.minBundleId}/${params.bundleId}${cohortPath}`;

      const edgeInfo = await fetchJsonWithTimeout(
        edgeUrl,
        {
          headers: {
            "Content-Type": "application/json",
            ...(params.requestHeaders || {}),
            "Hot-Updater-SDK-Version": HOT_UPDATER_SDK_VERSION,
          },
        },
        Math.min(timeoutMs, 4500)
      );

      const validated = validateOtaUpdatePayload(edgeInfo);
      if (!validated || validated.status === "UP_TO_DATE") {
        await AsyncStorage.removeItem(OTA_LOOP_GUARD_KEY).catch(() => {});
        return validated;
      }

      // If the server returned the bundle we are already running, do not restart
      if (validated.id && params.bundleId && validated.id === params.bundleId) {
        await AsyncStorage.removeItem(OTA_LOOP_GUARD_KEY).catch(() => {});
        return null;
      }

      // Break potential release restart loops if the same force-update bundle reloads repeatedly without applying
      if (validated.shouldForceUpdate) {
        try {
          const now = Date.now();
          const rawGuard = await AsyncStorage.getItem(OTA_LOOP_GUARD_KEY);
          const guard = rawGuard ? JSON.parse(rawGuard) : null;
          const isRecentSameBundle =
            guard &&
            guard.id === validated.id &&
            typeof guard.ts === "number" &&
            now - guard.ts < OTA_LOOP_WINDOW_MS;

          const nextCount = isRecentSameBundle ? (Number(guard.count) || 0) + 1 : 1;
          if (nextCount >= 2) {
            console.warn(
              "[HotUpdater] Breaking force-update restart loop for bundle:",
              validated.id
            );
            return null;
          }

          await AsyncStorage.setItem(
            OTA_LOOP_GUARD_KEY,
            JSON.stringify({ id: validated.id, count: nextCount, ts: now })
          );
        } catch {}
      }

      return validated;
    },
  };
}
