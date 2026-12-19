const HOT_UPDATER_SDK_VERSION = "0.35.12";

const ALLOWED_OTA_HOST = "uwpnfnwqluxhzlnewcgp.supabase.co";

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
            "Hot-Updater-SDK-Version": HOT_UPDATER_SDK_VERSION,
          },
        },
        Math.min(timeoutMs, 4500)
      );

      return validateOtaUpdatePayload(edgeInfo);
    },
  };
}
