import AsyncStorage from "@react-native-async-storage/async-storage";
import EncryptedStorage from "react-native-encrypted-storage";
import { getDatabase, ref, get, set, onValue, remove } from "@react-native-firebase/database";
import DeviceInfo from "react-native-device-info";
import { SUPABASE_URL, SUPABASE_ANON_KEY, ADMIN_OTP } from "@env";
import { isAdminPhone } from "../config/adminConfig";
import { supabase } from "../config/supabase";

export const ADMIN_SESSION_STORAGE_KEY = "ADMIN_ACTIVE_SESSION";
const ADMIN_REMOTE_SESSION_PATH = "/app_config/adminSession";
const ADMIN_PUSH_TOKEN_PATH = "/app_config/pushTokens/admin";
const CHAT_PUSH_ENDPOINT = `${String(SUPABASE_URL || "https://uwpnfnwqluxhzlnewcgp.supabase.co").replace(/\/+$/, "")}/functions/v1/send-chat-push`;

const syncAdminSessionEdge = async (action, sessionRecord = {}) => {
  try {
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) return false;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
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
          action,
          adminSessionId: sessionRecord.sessionId || "",
          phone: sessionRecord.phone || "",
          deviceId: sessionRecord.deviceId || "",
          name: sessionRecord.name || "Admin",
          adminProof: String(ADMIN_OTP || "").trim(),
        }),
      });
      return res.ok;
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return false;
  }
};

const generateSessionId = () =>
  `adm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

export const getStoredAdminSession = async () => {
  try {
    const raw = await EncryptedStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.sessionId || !isAdminPhone(parsed.phone)) return null;
    return parsed;
  } catch {
    return null;
  }
};

/**
 * Claims exclusive single-admin access in Firebase RTDB and stores the active
 * session locally so any other logged-in admin device is automatically logged out.
 */
export const claimAdminSession = async ({ adminId, phone, email, name }) => {
  const cleanPhone = String(phone || "").trim();
  const deviceId = await DeviceInfo.getUniqueId().catch(() => "unknown-device");
  const sessionId = generateSessionId();

  const sessionRecord = {
    sessionId,
    deviceId,
    phone: cleanPhone,
    adminId: adminId || "",
    email: email || "",
    name: name || "Admin",
    loggedInAt: Date.now(),
  };

  await EncryptedStorage.setItem(
    ADMIN_SESSION_STORAGE_KEY,
    JSON.stringify(sessionRecord)
  );

  // Sync adminSession server-side (and promote caller role) before/alongside RTDB write
  await syncAdminSessionEdge("claim_admin_session", sessionRecord);

  try {
    const db = getDatabase();
    await set(ref(db, ADMIN_REMOTE_SESSION_PATH), sessionRecord);
  } catch (_) {}

  return sessionRecord;
};

/**
 * Checks whether this device holds the active Admin session.
 * Never logs out Admin due to offline/network issues; only returns displaced: true
 * when another Admin device overwrote /app_config/adminSession.
 */
export const checkAdminSessionValid = async () => {
  try {
    const profileRaw = await AsyncStorage.getItem("USER_PROFILE");
    const profile = profileRaw ? JSON.parse(profileRaw) : null;
    const stored = await getStoredAdminSession();

    const phoneCandidate = stored?.phone || profile?.phone || profile?.mobile;
    const hasAdminRole =
      (profile?.role === "admin" || Boolean(stored?.sessionId)) &&
      isAdminPhone(phoneCandidate);

    if (!hasAdminRole) {
      return { isAdmin: false, valid: false, displaced: false };
    }

    // Backfill local session record if upgrading from an older admin login
    let localSession = stored;
    if (!localSession) {
      localSession = await claimAdminSession({
        adminId: profile?.id || "",
        phone: phoneCandidate,
        email: profile?.email || "",
        name: profile?.name || profile?.display_name || "Admin",
      });
    }

    try {
      const db = getDatabase();
      const snap = await get(ref(db, ADMIN_REMOTE_SESSION_PATH));
      if (!snap.exists()) {
        await set(ref(db, ADMIN_REMOTE_SESSION_PATH), localSession);
        return { isAdmin: true, valid: true, displaced: false, session: localSession };
      }

      const remote = snap.val();
      if (remote?.sessionId && remote.sessionId !== localSession.sessionId) {
        return { isAdmin: true, valid: false, displaced: true, remote };
      }
      return { isAdmin: true, valid: true, displaced: false, session: localSession };
    } catch {
      // Offline or transient DB error: keep Admin logged in
      return { isAdmin: true, valid: true, displaced: false, session: localSession };
    }
  } catch {
    return { isAdmin: false, valid: false, displaced: false };
  }
};

/**
 * Watches /app_config/adminSession in real time and invokes onDisplaced
 * immediately if another device logs in as Admin.
 */
export const subscribeAdminSessionDisplacement = (onDisplaced) => {
  let isDisposed = false;
  let unsubscribe = null;

  getStoredAdminSession().then((localSession) => {
    if (isDisposed || !localSession?.sessionId) return;
    const db = getDatabase();
    const sessionRef = ref(db, ADMIN_REMOTE_SESSION_PATH);

    unsubscribe = onValue(sessionRef, (snapshot) => {
      if (isDisposed || !snapshot.exists()) return;
      const remote = snapshot.val();
      if (remote?.sessionId && remote.sessionId !== localSession.sessionId) {
        onDisplaced(remote);
      }
    });
  });

  return () => {
    isDisposed = true;
    if (unsubscribe) unsubscribe();
  };
};

/**
 * Clears local Admin session on explicit logout (or when displaced).
 * Only clears remote session/push token if this device still owns the active sessionId.
 */
export const clearAdminSession = async ({ clearRemote = true } = {}) => {
  const stored = await getStoredAdminSession();
  await EncryptedStorage.removeItem(ADMIN_SESSION_STORAGE_KEY).catch(() => {});
  await AsyncStorage.multiRemove([
    ADMIN_SESSION_STORAGE_KEY,
    "USER_PROFILE",
    "USER_UID",
  ]).catch(() => {});

  if (!clearRemote || !stored?.sessionId) return;

  await syncAdminSessionEdge("clear_admin_session", stored);

  try {
    const db = getDatabase();
    const remoteSnap = await get(ref(db, ADMIN_REMOTE_SESSION_PATH));
    if (remoteSnap.exists() && remoteSnap.val()?.sessionId === stored.sessionId) {
      await remove(ref(db, ADMIN_REMOTE_SESSION_PATH));
    }
    const tokenSnap = await get(ref(db, ADMIN_PUSH_TOKEN_PATH));
    if (tokenSnap.exists() && tokenSnap.val()?.sessionId === stored.sessionId) {
      await remove(ref(db, ADMIN_PUSH_TOKEN_PATH));
    }
  } catch (_) {}
};
