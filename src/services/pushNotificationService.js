import { NativeModules, PermissionsAndroid, Platform } from "react-native";
import { getDatabase, ref, set, get, remove } from "@react-native-firebase/database";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@env";
import { getStoredAdminSession } from "./adminSessionService";
import { triggerInAppNotification } from "../components/InAppNotificationBanner";
import { supabase } from "../config/supabase";

const ADMIN_TOKEN_PATH = "/app_config/pushTokens/admin";
const USER_TOKENS_BASE_PATH = "/app_config/pushTokens/users";
const CHAT_PUSH_ENDPOINT = `${String(SUPABASE_URL || "https://uwpnfnwqluxhzlnewcgp.supabase.co").replace(/\/+$/, "")}/functions/v1/send-chat-push`;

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

    const db = getDatabase();
    await set(ref(db, ADMIN_TOKEN_PATH), {
      token,
      sessionId,
      platform: Platform.OS,
      updatedAt: Date.now(),
    });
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

    const db = getDatabase();
    await set(ref(db, `${USER_TOKENS_BASE_PATH}/${userId}`), {
      token,
      userId,
      platform: Platform.OS,
      updatedAt: Date.now(),
    });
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
}) => {
  if (!target || !message) return;
  try {
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      return;
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      await fetch(CHAT_PUSH_ENDPOINT, {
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
        }),
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  } catch (err) {
    console.warn("Chat push trigger note:", err?.message || err);
  }
};

const navigateFromPushData = (navigationRef, data) => {
  if (!navigationRef?.current || !data) return;
  const screen = data.screen;
  if (screen === "AdminChat" && data.userId) {
    navigationRef.current.navigate("AdminChat", {
      userId: data.userId,
      userName: data.userName || "User",
    });
  } else if (screen === "Chat") {
    navigationRef.current.navigate("Chat");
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

    const unsubForeground = msgInstance.onMessage(async (remoteMessage) => {
      const title = remoteMessage?.notification?.title || remoteMessage?.data?.title || "New Message";
      const body = remoteMessage?.notification?.body || remoteMessage?.data?.body || "";
      const data = remoteMessage?.data || {};
      const currentRoute = navigationRef?.current?.getCurrentRoute()?.name;

      if (data.screen === "Chat" && currentRoute === "Chat") return;
      if (data.screen === "AdminChat" && currentRoute === "AdminChat") return;

      if (body) {
        triggerInAppNotification(title, body, () => navigateFromPushData(navigationRef, data));
      }
    });

    const unsubOpened = msgInstance.onNotificationOpenedApp((remoteMessage) => {
      if (remoteMessage?.data) {
        setTimeout(() => navigateFromPushData(navigationRef, remoteMessage.data), 350);
      }
    });

    msgInstance
      .getInitialNotification()
      .then((remoteMessage) => {
        if (remoteMessage?.data) {
          setTimeout(() => navigateFromPushData(navigationRef, remoteMessage.data), 1200);
        }
      })
      .catch(() => {});

    return () => {
      unsubTokenRefresh?.();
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
