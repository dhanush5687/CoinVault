import { AppState, DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform } from "react-native";
import { getDatabase, ref, set, get, remove } from "@react-native-firebase/database";
import { SUPABASE_URL, SUPABASE_ANON_KEY, ADMIN_OTP } from "@env";
import { getStoredAdminSession } from "./adminSessionService";
import { triggerInAppNotification } from "../components/InAppNotificationBanner";
import { supabase } from "../config/supabase";
import { FORCE_UPDATE_REFRESH_EVENT, openPlayStore } from "./appUpdateService";

const ADMIN_TOKEN_PATH = "/app_config/pushTokens/admin";
const USER_TOKENS_BASE_PATH = "/app_config/pushTokens/users";
const CHAT_PUSH_ENDPOINT = `${String(SUPABASE_URL || "https://uwpnfnwqluxhzlnewcgp.supabase.co").replace(/\/+$/, "")}/functions/v1/send-chat-push`;

let pendingInitialPushData = null;
let lastNotificationOpenedAt = 0;

export const markNotificationOpened = () => {
  lastNotificationOpenedAt = Date.now();
};

export const wasNotificationRecentlyOpened = (windowMs = 25000) => {
  if (!lastNotificationOpenedAt) return false;
  return Date.now() - lastNotificationOpenedAt < windowMs;
};

const hasNativeMessaging = () => Boolean(NativeModules?.RNFBMessagingModule);

const getMessagingModule = () => {
  if (!hasNativeMessaging()) {
    return null;
  }
  try {
    return require("@react-native-firebase/messaging").default;
  } catch {
    return null;
  }
};

export const requestPushPermissions = async () => {
  try {
    if (Platform.OS === "android" && Platform.Version >= 33) {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
      ).catch(() => {});
    }
    const messaging = getMessagingModule();
    if (!messaging) return false;
    const authStatus = await messaging().requestPermission();
    return (
      authStatus === messaging.AuthorizationStatus?.AUTHORIZED ||
      authStatus === messaging.AuthorizationStatus?.PROVISIONAL ||
      authStatus === 1 ||
      authStatus === 2
    );
  } catch {
    return false;
  }
};

export const getCurrentFcmToken = async () => {
  try {
    const messaging = getMessagingModule();
    if (!messaging) return null;
    await messaging().registerDeviceForRemoteMessages().catch(() => {});
    const token = await messaging().getToken();
    return token || null;
  } catch (err) {
    console.warn("FCM token fetch note:", err?.message || err);
    return null;
  }
};

const getValidAccessTokenForPush = async (preferAdmin = false) => {
  if (preferAdmin) {
    try {
      const storedAdmin = await getStoredAdminSession();
      if (storedAdmin?.phone) {
        const { ensureAdminSupabaseSession } = require("./supabaseService");
        const recovered = await ensureAdminSupabaseSession(storedAdmin.phone);
        if (recovered?.access_token) return recovered.access_token;
      }
    } catch (_) {}
  }
  const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  if (sessionData?.session?.access_token) {
    return sessionData.session.access_token;
  }
  return null;
};

const registerPushTokenViaEdge = async ({ target, token, userId, sessionId }) => {
  if (!token) return false;
  try {
    const accessToken = await getValidAccessTokenForPush(target === "admin");
    if (!accessToken) {
      console.warn(`Push token register skipped (${target}): no Supabase auth session`);
      return false;
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const res = await fetch(CHAT_PUSH_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {}),
        },
        ...(controller ? { signal: controller.signal } : {}),
        body: JSON.stringify({
          action: "register_token",
          target: target === "admin" ? "admin" : "user",
          token,
          userId: userId || "",
          adminSessionId: sessionId || "",
          ...(target === "admin" && ADMIN_OTP ? { adminProof: String(ADMIN_OTP).trim() } : {}),
          platform: Platform.OS,
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        console.warn(`Push token register failed (${target}): HTTP ${res.status}`, errBody);
      } else {
        console.log(`✅ FCM Push token synced (${target})`);
      }
      return res.ok;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  } catch {
    return false;
  }
};

export const registerAdminPushToken = async (sessionIdOverride) => {
  try {
    if (!hasNativeMessaging()) return null;
    const granted = await requestPushPermissions();
    if (!granted && Platform.OS === "ios") return null;

    const token = await getCurrentFcmToken();
    if (!token) return null;

    const stored = await getStoredAdminSession();
    const sessionId = sessionIdOverride || stored?.sessionId || "";
    if (!sessionId) return null;

    try {
      const db = getDatabase();
      await set(ref(db, ADMIN_TOKEN_PATH), {
        token,
        sessionId,
        platform: Platform.OS,
        updatedAt: Date.now(),
      });
    } catch (_) {}

    await registerPushTokenViaEdge({ target: "admin", token, sessionId });
    return token;
  } catch (err) {
    console.warn("Register admin push token note:", err?.message || err);
    return null;
  }
};

export const registerUserPushToken = async (userId) => {
  try {
    if (!userId || !hasNativeMessaging()) return null;
    await requestPushPermissions();
    const token = await getCurrentFcmToken();
    if (!token) return null;

    try {
      const db = getDatabase();
      await set(ref(db, `${USER_TOKENS_BASE_PATH}/${userId}`), {
        token,
        userId,
        platform: Platform.OS,
        updatedAt: Date.now(),
      });
    } catch (_) {}

    await registerPushTokenViaEdge({ target: "user", token, userId });
    return token;
  } catch (err) {
    console.warn("Register user push token note:", err?.message || err);
    return null;
  }
};

export const unregisterUserPushToken = async (userId) => {
  if (!userId || !hasNativeMessaging()) return;
  try {
    const db = getDatabase();
    const currentToken = await getCurrentFcmToken();
    const snap = await get(ref(db, `${USER_TOKENS_BASE_PATH}/${userId}`));
    if (snap.exists() && (!currentToken || snap.val()?.token === currentToken)) {
      await remove(ref(db, `${USER_TOKENS_BASE_PATH}/${userId}`));
    }
  } catch {}
};

export const syncPushTokenForCurrentAccount = async () => {
  if (!hasNativeMessaging()) return null;
  const adminSession = await getStoredAdminSession();
  if (adminSession?.sessionId) {
    return registerAdminPushToken(adminSession.sessionId);
  }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user?.id) {
      return registerUserPushToken(session.user.id);
    }
  } catch {}
  return null;
};

/**
 * Triggers the Supabase Edge Function to deliver an FCM push notification to
 * either the active Admin ("admin") or a specific User ("user") even when closed.
 */
export const sendChatPushNotification = async ({
  target,
  userId,
  userName,
  message,
  screen,
  title,
  highlightPaymentId,
}) => {
  if (!target || !message) return;
  try {
    const accessToken = await getValidAccessTokenForPush(target === "user");
    if (!accessToken) {
      console.warn("Chat push skipped: no Supabase auth session");
      return;
    }

    let adminSessionId = "";
    if (target === "user") {
      const storedAdmin = await getStoredAdminSession().catch(() => null);
      adminSessionId = storedAdmin?.sessionId || "";
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const res = await fetch(CHAT_PUSH_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {}),
        },
        ...(controller ? { signal: controller.signal } : {}),
        body: JSON.stringify({
          target: target === "user" ? "user" : "admin",
          userId: userId || "",
          userName: String(userName || "User").slice(0, 40),
          message: String(message).slice(0, 200),
          ...(screen ? { screen: String(screen).slice(0, 32) } : {}),
          ...(title ? { title: String(title).slice(0, 80) } : {}),
          ...(highlightPaymentId ? { highlightPaymentId: String(highlightPaymentId).slice(0, 80) } : {}),
          ...(adminSessionId ? { adminSessionId } : {}),
          ...(target === "user" && ADMIN_OTP ? { adminProof: String(ADMIN_OTP).trim() } : {}),
        }),
      });
      const resText = await res.text().catch(() => "");
      if (!res.ok || resText.includes('"sent":false')) {
        console.warn(`Chat push response (${target}): HTTP ${res.status}`, resText);
      } else {
        console.log(`📩 Chat push dispatched (${target})`);
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  } catch (err) {
    console.warn("Chat push trigger note:", err?.message || err);
  }
};

export const resolvePushNavigationTarget = (data) => {
  if (!data || typeof data !== "object") return null;
  const screen = data.screen;
  if (data.type === "force_update" || screen === "ForceUpdate") {
    return {
      screen: "ForceUpdate",
      params: {
        updateUrl: data.updateUrl || data.playStoreUrl || null,
      },
    };
  }
  if (screen === "AdminChat" && data.userId) {
    return {
      screen: "AdminChat",
      params: {
        userId: data.userId,
        userName: data.userName || "User",
      },
    };
  }
  if (screen === "Wallet") {
    return {
      screen: "Wallet",
      params: {
        ...(data.highlightPaymentId ? { highlightPaymentId: data.highlightPaymentId } : {}),
        highlightTimestamp: Date.now(),
      },
    };
  }
  if (screen === "Chat") {
    return { screen: "Chat" };
  }
  return null;
};

export const consumePendingPushNavigation = () => {
  const data = pendingInitialPushData;
  pendingInitialPushData = null;
  return resolvePushNavigationTarget(data);
};

const navigateFromPushData = (navigationRef, data) => {
  const target = resolvePushNavigationTarget(data);
  if (!target) return;
  if (target.screen === "ForceUpdate") {
    try {
      DeviceEventEmitter.emit(FORCE_UPDATE_REFRESH_EVENT);
    } catch (_) {}
    openPlayStore(target.params?.updateUrl).catch(() => {});
    return;
  }
  if (!navigationRef?.current) return;
  if (target.screen === "Wallet") {
    navigationRef.current.navigate("MainTabs", {
      screen: "Wallet",
      params: target.params,
    });
  } else if (target.params) {
    navigationRef.current.navigate(target.screen, target.params);
  } else {
    navigationRef.current.navigate(target.screen);
  }
};

/**
 * Registers background, foreground, token-refresh, and tap-to-open notification handlers.
 * Safely no-ops on older native APKs that do not yet include RNFBMessagingModule.
 */
export const initPushNotifications = (navigationRef) => {
  try {
    const messaging = getMessagingModule();
    if (!messaging) {
      return () => {};
    }

    const msgInstance = messaging();
    syncPushTokenForCurrentAccount().catch(() => {});

    const unsubTokenRefresh = msgInstance.onTokenRefresh(() => {
      syncPushTokenForCurrentAccount().catch(() => {});
    });

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") {
        if (session?.user?.id) {
          syncPushTokenForCurrentAccount().catch(() => {});
        }
      }
    });

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        syncPushTokenForCurrentAccount().catch(() => {});
      }
    });

    const unsubForeground = msgInstance.onMessage(async (remoteMessage) => {
      const title = remoteMessage?.notification?.title || remoteMessage?.data?.title || "New Message";
      const body = remoteMessage?.notification?.body || remoteMessage?.data?.body || "";
      const data = remoteMessage?.data || {};
      const currentRoute = navigationRef?.current?.getCurrentRoute()?.name;

      if (data.type === "force_update" || data.screen === "ForceUpdate") {
        try {
          DeviceEventEmitter.emit(FORCE_UPDATE_REFRESH_EVENT);
        } catch (_) {}
      }

      if (data.screen === "Chat" && currentRoute === "Chat") return;
      if (data.screen === "AdminChat" && currentRoute === "AdminChat") return;

      if (body) {
        triggerInAppNotification(title, body, () => navigateFromPushData(navigationRef, data));
      }
    });

    const unsubOpened = msgInstance.onNotificationOpenedApp((remoteMessage) => {
      if (remoteMessage?.data) {
        markNotificationOpened();
        const currentRoute = navigationRef?.current?.getCurrentRoute()?.name;
        if (!currentRoute || currentRoute === "Splash") {
          pendingInitialPushData = remoteMessage.data;
          return;
        }
        setTimeout(() => navigateFromPushData(navigationRef, remoteMessage.data), 350);
      }
    });

    msgInstance
      .getInitialNotification()
      .then((remoteMessage) => {
        if (remoteMessage?.data) {
          markNotificationOpened();
          const currentRoute = navigationRef?.current?.getCurrentRoute()?.name;
          if (!currentRoute || currentRoute === "Splash") {
            pendingInitialPushData = remoteMessage.data;
          } else {
            navigateFromPushData(navigationRef, remoteMessage.data);
          }
        }
      })
      .catch(() => {});

    return () => {
      unsubTokenRefresh?.();
      authSub?.subscription?.unsubscribe?.();
      appStateSub?.remove?.();
      unsubForeground?.();
      unsubOpened?.();
    };
  } catch (err) {
    console.warn("Push notifications init note:", err?.message || err);
    return () => {};
  }
};

export const registerBackgroundMessageHandler = () => {
  try {
    const messaging = getMessagingModule();
    if (!messaging) return;
    messaging().setBackgroundMessageHandler(async (remoteMessage) => {
      // Android displays system notifications automatically for payloads carrying `notification`
      console.log("📩 Background/Killed FCM received:", remoteMessage?.messageId || "ok");
    });
  } catch (err) {
    console.warn("Background FCM handler registration note:", err?.message || err);
  }
};
