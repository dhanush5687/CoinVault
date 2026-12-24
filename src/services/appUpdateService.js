// appUpdateService.js
// Handles version comparison, Firebase + Edge remote config, admin push publish, and force update logic

import DeviceInfo from "react-native-device-info";
import database from "@react-native-firebase/database";
import { DeviceEventEmitter, Linking } from "react-native";
import { SUPABASE_URL, SUPABASE_ANON_KEY, ADMIN_OTP } from "@env";
import { supabase } from "../config/supabase";
import { getStoredAdminSession } from "./adminSessionService";

const BASE_EDGE_URL = `${String(SUPABASE_URL || "https://uwpnfnwqluxhzlnewcgp.supabase.co").replace(/\/+$/, "")}/functions/v1/send-chat-push`;
export const FORCE_UPDATE_REFRESH_EVENT = "ForceUpdateRefresh";

export const emitForceUpdateRefresh = () => {
    try {
        DeviceEventEmitter.emit(FORCE_UPDATE_REFRESH_EVENT);
    } catch (_) {}
};

export const getInstalledVersionInfo = () => {
    const version = DeviceInfo.getVersion() || "1.0";
    const buildNumber = parseInt(DeviceInfo.getBuildNumber() || "1", 10);
    const bundleId = DeviceInfo.getBundleId() || "com.facevaultapp";
    return { version, buildNumber, bundleId };
};

/**
 * Compare two dot-separated version strings (e.g. "1.9" vs "1.8", "2.0.1" vs "2.0.0")
 * Returns:
 *   1 if v1 > v2
 *  -1 if v1 < v2
 *   0 if v1 === v2
 */
export const compareVersions = (v1, v2) => {
    if (!v1 && !v2) return 0;
    if (!v1) return -1;
    if (!v2) return 1;

    const clean1 = v1.toString().replace(/[^0-9.]/g, "").split(".").map((n) => parseInt(n, 10) || 0);
    const clean2 = v2.toString().replace(/[^0-9.]/g, "").split(".").map((n) => parseInt(n, 10) || 0);

    const maxLen = Math.max(clean1.length, clean2.length);
    for (let i = 0; i < maxLen; i += 1) {
        const num1 = clean1[i] || 0;
        const num2 = clean2[i] || 0;
        if (num1 > num2) return 1;
        if (num1 < num2) return -1;
    }
    return 0;
};

/**
 * Play Store HTML scraping removed (Finding 13).
 * Version enforcement uses Play In-App Updates API (MainActivity.kt) + server config.
 */
export const fetchPlayStoreVersion = async () => {
    return null;
};

export const evaluateAppVersionStatus = (remoteConfig, installedInfo = getInstalledVersionInfo()) => {
    const {
        version: installedVersion,
        buildNumber: installedVersionCode,
        bundleId,
    } = installedInfo;

    if (!remoteConfig || typeof remoteConfig !== "object") {
        return {
            isUpdateAvailable: false,
            isForceUpdate: false,
            installedVersion,
            installedVersionCode,
            latestVersion: installedVersion,
            latestVersionCode: installedVersionCode,
            minRequiredVersion: installedVersion,
            updateUrl: `market://details?id=${bundleId}`,
            playStoreWebUrl: `https://play.google.com/store/apps/details?id=${bundleId}`,
        };
    }

    const latestVersion = remoteConfig.latestVersion || installedVersion;
    const latestVersionCode = parseInt(remoteConfig.latestVersionCode || installedVersionCode, 10) || installedVersionCode;
    const minRequiredVersion = remoteConfig.minRequiredVersion || installedVersion;
    const minRequiredVersionCode = parseInt(remoteConfig.minRequiredVersionCode || installedVersionCode, 10) || installedVersionCode;
    const forceUpdateFlag = remoteConfig.forceUpdate === true;

    const isHigherVersion = compareVersions(latestVersion, installedVersion) > 0;
    const isHigherCode = latestVersionCode > installedVersionCode;
    const isBelowMinVer = compareVersions(minRequiredVersion, installedVersion) > 0;
    const isBelowMinCode = installedVersionCode < minRequiredVersionCode;
    const isBelowMin = isBelowMinVer || isBelowMinCode;

    const isUpdateAvailable = isHigherVersion || isHigherCode || isBelowMin;
    const isForceUpdate = isUpdateAvailable && (forceUpdateFlag || isBelowMin);

    const effectiveLatestVersion =
        compareVersions(minRequiredVersion, latestVersion) > 0 ? minRequiredVersion : latestVersion;
    const marketUrl = remoteConfig.updateUrl || `market://details?id=${bundleId}`;
    const webUrl = remoteConfig.playStoreUrl || `https://play.google.com/store/apps/details?id=${bundleId}`;

    return {
        isUpdateAvailable,
        isForceUpdate,
        installedVersion,
        installedVersionCode,
        latestVersion: effectiveLatestVersion,
        latestVersionCode: Math.max(latestVersionCode, minRequiredVersionCode),
        minRequiredVersion,
        updateUrl: marketUrl,
        playStoreWebUrl: webUrl,
        title: remoteConfig.title || "Update Required! 🚀",
        message:
            remoteConfig.message ||
            "A new version of CoinVault is available on Google Play Store. Please update the app to continue.",
        releaseNotes:
            remoteConfig.releaseNotes ||
            "• Bug fixes & performance improvements\n• Enhanced real ads and continuous playback",
    };
};

const fetchVersionConfigViaEdge = async () => {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
        const res = await fetch(`${BASE_EDGE_URL}/version-config`, {
            method: "GET",
            headers: {
                ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {}),
            },
            ...(controller ? { signal: controller.signal } : {}),
        });
        if (!res.ok) return null;
        const json = await res.json().catch(() => null);
        return json?.config || null;
    } catch {
        return null;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
};

/**
 * Fetch raw version config from Firebase RTDB with Edge Function fallback
 * (works even before login or when Firebase auth is not yet initialized).
 */
export const getAppVersionConfig = async () => {
    try {
        const ref = database().ref("/app_config/version");
        const snap = await ref.once("value");
        if (snap.exists()) {
            return snap.val();
        }
    } catch (e) {
        console.warn("RTDB version config read note:", e?.message || e);
    }

    return await fetchVersionConfigViaEdge();
};

/**
 * Main version check: reads Firebase RTDB / Edge config and evaluates force-update status
 */
export const checkAppVersionStatus = async () => {
    const installedInfo = getInstalledVersionInfo();

    try {
        const remoteConfig = await getAppVersionConfig();
        return evaluateAppVersionStatus(remoteConfig, installedInfo);
    } catch (e) {
        console.warn("Version check error:", e?.message || e);
        return evaluateAppVersionStatus(null, installedInfo);
    }
};

/**
 * Open Play Store app page directly (market:// with fallback to https://)
 */
export const openPlayStore = async (customUrl) => {
    const { bundleId } = getInstalledVersionInfo();
    const marketUrl = customUrl || `market://details?id=${bundleId}`;
    const webUrl = `https://play.google.com/store/apps/details?id=${bundleId}`;

    try {
        const canOpen = await Linking.canOpenURL(marketUrl);
        if (canOpen) {
            await Linking.openURL(marketUrl);
        } else {
            await Linking.openURL(webUrl);
        }
    } catch (_) {
        await Linking.openURL(webUrl);
    }
};

/**
 * Realtime listener for app version changes from Firebase RTDB, auth state changes, and FCM push events.
 */
export const subscribeToVersionUpdates = (onStatusChange) => {
    let activeRef = null;
    let activeHandler = null;
    let isDisposed = false;

    const attachFirebaseListener = () => {
        if (isDisposed) return;
        try {
            if (activeRef && activeHandler) {
                activeRef.off("value", activeHandler);
            }
            activeRef = database().ref("/app_config/version");
            activeHandler = async (snap) => {
                if (isDisposed) return;
                if (snap?.exists?.()) {
                    onStatusChange(evaluateAppVersionStatus(snap.val()));
                } else {
                    const status = await checkAppVersionStatus();
                    onStatusChange(status);
                }
            };
            activeRef.on("value", activeHandler, () => {
                // Permission denied pre-auth or socket error: clean up silently; auth/push listeners re-trigger
            });
        } catch (e) {
            console.warn("subscribeToVersionUpdates error:", e?.message || e);
        }
    };

    attachFirebaseListener();

    const { data: authSub } = supabase.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") {
            attachFirebaseListener();
            checkAppVersionStatus().then((s) => {
                if (!isDisposed) onStatusChange(s);
            });
        }
    });

    const pushRefreshSub = DeviceEventEmitter.addListener(FORCE_UPDATE_REFRESH_EVENT, () => {
        checkAppVersionStatus().then((s) => {
            if (!isDisposed) onStatusChange(s);
        });
    });

    return () => {
        isDisposed = true;
        try {
            if (activeRef && activeHandler) {
                activeRef.off("value", activeHandler);
            }
        } catch (_) {}
        authSub?.subscription?.unsubscribe?.();
        pushRefreshSub?.remove?.();
    };
};

/**
 * Save / Update version config via Admin Edge Function (service-account RTDB write + optional broadcast push),
 * with direct RTDB fallback.
 */
export const saveAppVersionConfig = async (newConfig, { sendPush = false } = {}) => {
    try {
        let accessToken = null;
        let adminSessionId = "";

        const storedAdmin = await getStoredAdminSession().catch(() => null);
        if (storedAdmin?.phone) {
            adminSessionId = storedAdmin.sessionId || "";
            try {
                const { ensureAdminSupabaseSession } = require("./supabaseService");
                const recovered = await ensureAdminSupabaseSession(storedAdmin.phone);
                if (recovered?.access_token) accessToken = recovered.access_token;
            } catch (_) {}
        }

        if (!accessToken) {
            const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
            accessToken = sessionData?.session?.access_token || null;
        }

        if (accessToken) {
            const controller = typeof AbortController === "function" ? new AbortController() : null;
            const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null;
            try {
                const res = await fetch(BASE_EDGE_URL, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${accessToken}`,
                        ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {}),
                    },
                    ...(controller ? { signal: controller.signal } : {}),
                    body: JSON.stringify({
                        action: "publish_version_config",
                        config: newConfig,
                        sendPush: Boolean(sendPush),
                        ...(adminSessionId ? { adminSessionId } : {}),
                        ...(ADMIN_OTP ? { adminProof: String(ADMIN_OTP).trim() } : {}),
                    }),
                });
                const json = await res.json().catch(() => ({}));
                if (res.ok && json?.saved) {
                    emitForceUpdateRefresh();
                    return {
                        success: true,
                        pushedCount: json.pushedCount || 0,
                        totalTokens: json.totalTokens || 0,
                    };
                }
                if (!sendPush && json?.error) {
                    console.warn("Edge publish_version_config fallback:", json.error);
                } else if (sendPush) {
                    return { success: false, error: json?.error || `HTTP ${res.status}` };
                }
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }
        }
    } catch (e) {
        console.warn("Edge publish_version_config note:", e?.message || e);
    }

    try {
        const ref = database().ref("/app_config/version");
        await ref.update({
            ...newConfig,
            lastUpdated: Date.now(),
        });
        emitForceUpdateRefresh();
        return { success: true, pushedCount: 0, totalTokens: 0 };
    } catch (e) {
        console.warn("Error saving version config:", e?.message || e);
        return { success: false, error: e.message };
    }
};
