import { Linking, NativeModules, Platform } from "react-native";

const CONTROL_PROBE_URL = "https://clients3.google.com/generate_204";
const AD_PROBE_URLS = [
  "https://googleads.g.doubleclick.net/pagead/id",
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js",
];

const PROBE_TIMEOUT_MS = 3500;
const VERIFIED_CLEAN_GRACE_MS = 10000;

const HOST_BLOCK_PATTERNS = [
  "unable to resolve host",
  "no address associated with hostname",
  "err_name_not_resolved",
  "err_address_unreachable",
  "err_connection_refused",
  "enotfound",
  "eai_again",
  "failed to connect to googleads",
  "failed to connect to pagead",
  "doubleclick.net",
  "googlesyndication.com",
];

const listeners = new Set();
let lastStatus = {
  blocked: false,
  vpnActive: false,
  privateDnsActive: false,
  privateDnsServer: "",
  adblockDnsMatch: false,
  adHostsBlocked: false,
  isOffline: false,
  reasons: [],
  checkedAt: 0,
};
let inFlightCheck = null;

const notifyListeners = (status) => {
  listeners.forEach((cb) => {
    try {
      cb(status);
    } catch {}
  });
};

export const subscribeToAdBlockerStatus = (listener) => {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getLastAdBlockerStatus = () => lastStatus;

const fetchWithTimeout = async (url, timeoutMs = PROBE_TIMEOUT_MS) => {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timerId = null;
  try {
    const fetchPromise = fetch(url, {
      method: "HEAD",
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        if (controller) {
          try {
            controller.abort();
          } catch {}
        }
        reject(new Error("PROBE_TIMEOUT"));
      }, timeoutMs);
    });
    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    if (timerId) clearTimeout(timerId);
  }
};

const probeAdHostsOnline = async () => {
  try {
    await fetchWithTimeout(CONTROL_PROBE_URL, PROBE_TIMEOUT_MS);
  } catch {
    return { online: false, adHostsBlocked: false };
  }

  try {
    const results = await Promise.all(
      AD_PROBE_URLS.map(async (url) => {
        try {
          await fetchWithTimeout(url, PROBE_TIMEOUT_MS);
          return true;
        } catch {
          return false;
        }
      })
    );
    const allBlocked = results.length > 0 && results.every((ok) => !ok);
    return { online: true, adHostsBlocked: allBlocked };
  } catch {
    return { online: true, adHostsBlocked: false };
  }
};

export const isAdHostBlockError = (errorOrMessage) => {
  const msg = String(
    typeof errorOrMessage === "string"
      ? errorOrMessage
      : errorOrMessage?.message || ""
  ).toLowerCase();
  if (!msg) return false;
  // Never misclassify AdMob HTTP 403 / no-fill responses as a client ad blocker
  if (msg.includes("no-fill") || msg.includes("403")) return false;
  return HOST_BLOCK_PATTERNS.some((pattern) => msg.includes(pattern));
};

export const checkAdBlockerStatus = async ({ forceProbe = false } = {}) => {
  if (inFlightCheck) return inFlightCheck;

  inFlightCheck = (async () => {
    let nativeResult = null;
    if (Platform.OS === "android" && NativeModules.NetworkSecurityModule?.checkStatus) {
      try {
        nativeResult = await NativeModules.NetworkSecurityModule.checkStatus();
      } catch {
        nativeResult = null;
      }
    }

    const vpnActive = Boolean(nativeResult?.vpnActive);
    const privateDnsActive = Boolean(nativeResult?.privateDnsActive);
    const privateDnsServer = String(nativeResult?.privateDnsServer || "");
    const adblockDnsMatch = Boolean(nativeResult?.adblockDnsMatch);

    let hasInternet = nativeResult ? Boolean(nativeResult.hasInternet) : true;
    let adHostsBlocked = Boolean(nativeResult?.adHostsBlocked);

    // Run JS reachability probe when native module isn't present yet, on explicit retry,
    // or whenever Private DNS is enabled so custom adblock DNS domains are caught too.
    if (!nativeResult || forceProbe || (hasInternet && privateDnsActive && !adHostsBlocked)) {
      const probe = await probeAdHostsOnline();
      hasInternet = probe.online;
      if (probe.online && probe.adHostsBlocked) {
        adHostsBlocked = true;
      }
    }

    const reasons = [];
    if (vpnActive) reasons.push("VPN active");
    if (adblockDnsMatch) {
      reasons.push(privateDnsServer ? `DNS ad blocker (${privateDnsServer})` : "DNS ad blocker");
    } else if (privateDnsActive && adHostsBlocked) {
      reasons.push(privateDnsServer ? `Private DNS (${privateDnsServer})` : "Private DNS");
    }
    if (adHostsBlocked && reasons.length === 0) {
      reasons.push("Ad server blocked");
    }

    const wasBlocked = Boolean(lastStatus?.blocked);
    const blocked = vpnActive || adblockDnsMatch || adHostsBlocked;
    if (wasBlocked && !blocked) {
      lastVerifiedCleanAt = Date.now();
    } else if (blocked) {
      lastVerifiedCleanAt = 0;
    }

    const status = {
      blocked,
      vpnActive,
      privateDnsActive,
      privateDnsServer,
      adblockDnsMatch,
      adHostsBlocked,
      isOffline: !hasInternet,
      reasons,
      checkedAt: Date.now(),
    };

    lastStatus = status;
    notifyListeners(status);
    return status;
  })().finally(() => {
    inFlightCheck = null;
  });

  return inFlightCheck;
};

let lastErrorVerifyAt = 0;
let lastVerifiedCleanAt = 0;

export const resetAdBlockerDetectionStateForTests = () => {
  lastErrorVerifyAt = 0;
  lastVerifiedCleanAt = 0;
  lastStatus = {
    blocked: false,
    vpnActive: false,
    privateDnsActive: false,
    privateDnsServer: "",
    adblockDnsMatch: false,
    adHostsBlocked: false,
    isOffline: false,
    reasons: [],
    checkedAt: 0,
  };
};

export const reportAdHostNetworkError = (errorOrMessage) => {
  if (!isAdHostBlockError(errorOrMessage)) return;
  const now = Date.now();
  // Ignore stale in-flight AdMob error callbacks right after user disables VPN/DNS
  if (lastVerifiedCleanAt && now - lastVerifiedCleanAt < VERIFIED_CLEAN_GRACE_MS) {
    return;
  }
  if (now - lastErrorVerifyAt < 4000) return;
  lastErrorVerifyAt = now;
  checkAdBlockerStatus({ forceProbe: true }).catch(() => {});
};

export const openDeviceNetworkSettings = async () => {
  if (Platform.OS === "android" && NativeModules.NetworkSecurityModule?.openNetworkSettings) {
    try {
      await NativeModules.NetworkSecurityModule.openNetworkSettings();
      return;
    } catch {}
  }
  await Linking.openSettings().catch(() => {});
};
