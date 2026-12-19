const HOT_UPDATER_SDK_VERSION = "0.35.12";

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export const OTA_EDGE_BASE_URL =
  "https://uwpnfnwqluxhzlnewcgp.supabase.co/functions/v1/update-server";

export const OTA_FIREBASE_MANIFEST_BASE =
  "https://facevaultapp-bb50e-default-rtdb.firebaseio.com/app_config/ota";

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

const isVersionMatch = (targetAppVersion, currentAppVersion) => {
  if (!targetAppVersion || targetAppVersion === "*") return true;
  if (targetAppVersion === currentAppVersion) return true;
  if (targetAppVersion.endsWith(".x")) {
    const prefix = targetAppVersion.slice(0, -1);
    return String(currentAppVersion || "").startsWith(prefix);
  }
  return false;
};

const isBundleNewer = (candidateId, currentBundleId, minBundleId) => {
  if (!candidateId || typeof candidateId !== "string") return false;
  if (candidateId === currentBundleId) return false;
  if (minBundleId && candidateId < minBundleId) return false;
  if (!currentBundleId || currentBundleId === NIL_UUID) return true;
  return candidateId > currentBundleId;
};

/**
 * Resolves OTA updates via the Supabase Edge Function first, then seamlessly
 * falls back to Firebase RTDB manifest if the Edge Function is unreachable or 404.
 */
export function createResilientOtaResolver() {
  return {
    checkUpdate: async (params) => {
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
            "Hot-Updater-SDK-Version": HOT_UPDATER_SDK_VERSION || "0.35.12",
          },
        },
        Math.min(timeoutMs, 3500)
      );

      if (edgeInfo && edgeInfo.id) {
        return edgeInfo;
      }

      const channel = params.channel || "production";
      const platform = params.platform || "android";
      const fallbackUrl = `${OTA_FIREBASE_MANIFEST_BASE}/${platform}/${channel}.json`;
      const manifest = await fetchJsonWithTimeout(
        fallbackUrl,
        { headers: { "Cache-Control": "no-cache" } },
        timeoutMs
      );

      if (!manifest || manifest.enabled === false || !manifest.id || !manifest.fileUrl) {
        return null;
      }
      if (!isVersionMatch(manifest.targetAppVersion, params.appVersion)) {
        return null;
      }
      if (!isBundleNewer(manifest.id, params.bundleId, params.minBundleId)) {
        return null;
      }

      return {
        id: manifest.id,
        status: "UPDATE",
        shouldForceUpdate: manifest.shouldForceUpdate !== false,
        message: manifest.message || null,
        fileUrl: manifest.fileUrl,
        fileHash: manifest.fileHash || null,
      };
    },
  };
}
