import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  DeviceEventEmitter,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import {
  checkAdBlockerStatus,
  openDeviceNetworkSettings,
  subscribeToAdBlockerStatus,
} from "../services/adBlockerDetectionService";
import { preloadRewardedAds } from "../ads/RewardedAdManager";
import { loadInterstitialAd } from "../ads/InterstitialAdManager";
import { loadAppOpenAd } from "../ads/AppOpenManager";
import { recordUserActivity } from "../services/userActivityService";

export const PLAY_AND_EARN_ROUTES = new Set([
  "PlayGames",
  "MemoryGame",
  "TicTacToeGame",
  "MathBlitzGame",
  "ReactionGame",
  "ColorSequenceGame",
  "Quiz",
  "Watch",
  "SpinWheel",
]);

export default function AdBlockerModal({ currentRoute, onExitPlay } = {}) {
  const isProtectedRoute =
    currentRoute === undefined || PLAY_AND_EARN_ROUTES.has(currentRoute);
  const [status, setStatus] = useState({ blocked: false, reasons: [] });
  const [checking, setChecking] = useState(false);
  const [retryFeedback, setRetryFeedback] = useState("");
  const wasBlockedRef = useRef(false);
  const currentRouteRef = useRef(currentRoute || "App");
  currentRouteRef.current = currentRoute || "App";

  const applyStatus = useCallback((next) => {
    if (!next) return;
    const isNowBlocked = Boolean(next.blocked);
    if (!wasBlockedRef.current && isNowBlocked) {
      recordUserActivity(
        "AD_BLOCKER_DETECTED",
        "Ad Blocker / VPN / DNS Detected",
        next.reason || "Blocked ads/network",
        { screen: currentRouteRef.current }
      );
    }
    if (wasBlockedRef.current && !isNowBlocked) {
      recordUserActivity(
        "AD_BLOCKER_CLEARED",
        "Ad Blocker / VPN Cleared",
        "Ads and normal network restored",
        { screen: currentRouteRef.current }
      );
      setRetryFeedback("");
      loadInterstitialAd();
      preloadRewardedAds();
      loadAppOpenAd();
    }
    wasBlockedRef.current = isNowBlocked;
    setStatus(next);
  }, []);

  const runCheck = useCallback(
    async ({ forceProbe = false } = {}) => {
      try {
        const res = await checkAdBlockerStatus({ forceProbe });
        applyStatus(res);
        return res;
      } catch {
        return null;
      }
    },
    [applyStatus]
  );

  useEffect(() => {
    const unsubStatus = subscribeToAdBlockerStatus((next) => {
      applyStatus(next);
    });

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active" && isProtectedRoute) {
        runCheck({ forceProbe: wasBlockedRef.current });
      }
    });

    if (!isProtectedRoute) {
      setRetryFeedback("");
      return () => {
        unsubStatus();
        appStateSub.remove();
      };
    }

    // Immediate fresh check whenever user navigates into a Play / Earn screen
    runCheck({ forceProbe: true });

    let networkEventTimer = null;
    const netSub = DeviceEventEmitter.addListener("NetworkSecurityChanged", () => {
      if (networkEventTimer) clearTimeout(networkEventTimer);
      networkEventTimer = setTimeout(() => {
        if (AppState.currentState !== "background") {
          runCheck({ forceProbe: true });
        }
      }, 700);
    });

    return () => {
      unsubStatus();
      appStateSub.remove();
      netSub.remove();
      if (networkEventTimer) clearTimeout(networkEventTimer);
    };
  }, [applyStatus, isProtectedRoute, runCheck]);

  useEffect(() => {
    // Only auto-poll while blocked so once VPN/DNS is off it stays dismissed
    if (!isProtectedRoute || !status.blocked) return undefined;
    const intervalId = setInterval(() => {
      if (AppState.currentState !== "background") {
        runCheck({ forceProbe: true });
      }
    }, 3000);
    return () => clearInterval(intervalId);
  }, [isProtectedRoute, runCheck, status.blocked]);

  const shouldShowModal = isProtectedRoute && status.blocked;

  useEffect(() => {
    if (!shouldShowModal) return undefined;
    const backSub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (typeof onExitPlay === "function") {
        onExitPlay();
      }
      return true;
    });
    return () => backSub.remove();
  }, [onExitPlay, shouldShowModal]);

  const handleRecheck = async () => {
    if (checking) return;
    setChecking(true);
    setRetryFeedback("");
    try {
      const res = await runCheck({ forceProbe: true });
      if (res?.blocked) {
        const activeList =
          Array.isArray(res.reasons) && res.reasons.length > 0
            ? res.reasons.join(", ")
            : "VPN / DNS ad blocker";
        setRetryFeedback(
          `Result: ${activeList} still enabled. Please disable it and tap again.`
        );
      }
    } finally {
      setChecking(false);
    }
  };

  if (!shouldShowModal) return null;

  return (
    <Modal
      visible={shouldShowModal}
      animationType="fade"
      transparent={false}
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <View style={styles.container}>
        <View style={styles.content}>
          <View style={styles.iconWrap}>
            <MaterialCommunityIcons
              name="shield-alert-outline"
              size={64}
              color="#18c964"
            />
          </View>

          <Text style={styles.title}>Ad Blocker Detected</Text>

          <Text style={styles.description}>
            You are using a DNS ad blocker or VPN that blocks ads. To continue
            using this app, please disable it to support us.
          </Text>

          {Array.isArray(status.reasons) && status.reasons.length > 0 ? (
            <View style={styles.reasonBadge}>
              <Text style={styles.reasonText}>
                Detected: {status.reasons.join(" • ")}
              </Text>
            </View>
          ) : null}

          <TouchableOpacity
            style={[styles.primaryButton, checking && styles.primaryButtonDisabled]}
            activeOpacity={0.85}
            disabled={checking}
            onPress={handleRecheck}
          >
            {checking ? (
              <View style={styles.checkingRow}>
                <ActivityIndicator size="small" color="#05160c" style={styles.spinner} />
                <Text style={styles.primaryButtonText}>Checking...</Text>
              </View>
            ) : (
              <Text style={styles.primaryButtonText}>I have disabled it</Text>
            )}
          </TouchableOpacity>

          {retryFeedback ? (
            <Text style={styles.retryFeedback}>{retryFeedback}</Text>
          ) : null}

          <TouchableOpacity
            style={styles.settingsLink}
            activeOpacity={0.75}
            onPress={() => openDeviceNetworkSettings()}
          >
            <Text style={styles.settingsLinkText}>Open DNS / VPN Settings</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#070c09",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 28,
  },
  content: {
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
  },
  iconWrap: {
    marginBottom: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    color: "#ffffff",
    fontSize: 24,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 14,
    letterSpacing: 0.2,
  },
  description: {
    color: "#9ca3af",
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 20,
  },
  reasonBadge: {
    backgroundColor: "rgba(24, 201, 100, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(24, 201, 100, 0.28)",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginBottom: 22,
  },
  reasonText: {
    color: "#86efac",
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  primaryButton: {
    width: "100%",
    backgroundColor: "#18c964",
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#18c964",
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 4,
  },
  primaryButtonDisabled: {
    opacity: 0.75,
  },
  checkingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  spinner: {
    marginRight: 8,
  },
  primaryButtonText: {
    color: "#04150a",
    fontSize: 16,
    fontWeight: "700",
  },
  retryFeedback: {
    color: "#fca5a5",
    fontSize: 13,
    textAlign: "center",
    marginTop: 14,
    lineHeight: 19,
  },
  settingsLink: {
    marginTop: 18,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  settingsLinkText: {
    color: "#6ee7b7",
    fontSize: 13,
    fontWeight: "600",
  },
});
