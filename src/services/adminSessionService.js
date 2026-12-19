import AsyncStorage from "@react-native-async-storage/async-storage";
import EncryptedStorage from "react-native-encrypted-storage";
import { getDatabase, ref, get, set, onValue, remove } from "@react-native-firebase/database";
import DeviceInfo from "react-native-device-info";
import { supabase } from "../config/supabase";

export const ADMIN_SESSION_STORAGE_KEY = "ADMIN_ACTIVE_SESSION";
const ADMIN_REMOTE_SESSION_PATH = "/app_config/adminSession";
const ADMIN_PUSH_TOKEN_PATH = "/app_config/pushTokens/admin";

const generateSessionId = () =>
  `adm_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

export const getStoredAdminSession = async () => {
  try {
    const raw = await EncryptedStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.sessionId || !parsed?.adminId) return null;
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

  try {
    const db = getDatabase();
    await set(ref(db, ADMIN_REMOTE_SESSION_PATH), sessionRecord);
  } catch (err) {
    console.warn("Admin session remote sync note:", err?.message || err);
  }

  return sessionRecord;
};

/**
 * Checks whether this device holds the active Admin session.
 * Never logs out Admin due to offline/network issues; only returns displaced: true
 * when another Admin device overwrote /app_config/adminSession.
 */
export const checkAdminSessionValid = async () => {
  try {
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const authUser = sessionData?.session?.user || null;
    let hasAdminRole = Boolean(
      authUser && (authUser.app_metadata?.role === "admin" || authUser.app_metadata?.is_admin === true)
    );

    if (authUser?.id && !hasAdminRole) {
      try {
        const { data: prof } = await supabase
          .from("profiles")
          .select("is_admin")
          .eq("id", authUser.id)
          .maybeSingle();
        hasAdminRole = prof?.is_admin === true;
      } catch {}
    }

    const stored = await getStoredAdminSession();

    if (!hasAdminRole || !authUser?.id) {
      return { isAdmin: false, valid: false, displaced: false };
    }

    // Backfill local session record if verified server admin lacks local session ID
    let localSession = stored;
    if (!localSession || localSession.adminId !== authUser.id) {
      localSession = await claimAdminSession({
        adminId: authUser.id,
        phone: authUser.phone || stored?.phone || "",
        email: authUser.email || "",
        name: authUser.user_metadata?.display_name || "Admin",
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
  } catch (err) {
    console.warn("Clear remote admin session note:", err?.message || err);
  }
};
