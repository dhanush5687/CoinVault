import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getDatabase, ref, get, update, increment } from "@react-native-firebase/database";
import { supabase } from "../config/supabase";
import {
  closeActivitySession,
  recordScreenView,
  setActivityUserId,
  startActivitySession,
} from "./userActivityService";

const FLUSH_INTERVAL_MS = 30000;
const DAILY_STORAGE_PREFIX = "USER_SCREEN_TIME_DAILY_";

let currentAppState = AppState.currentState || "active";
let activeSinceMs = currentAppState === "active" ? Date.now() : 0;
let sessionSeconds = 0;
let currentRouteName = null;
let isFlushing = false;
let isStarted = false;
let stopCallback = null;
let verifiedActiveUid = null;

export const getLocalDateKey = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const formatScreenTime = (totalSeconds) => {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  if (sec <= 0) return "0s";
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hrs > 0) {
    return `${hrs}h ${mins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${remSec}s`;
  }
  return `${remSec}s`;
};

export const setActiveScreenName = (routeName) => {
  if (routeName && typeof routeName === "string") {
    currentRouteName = routeName;
    recordScreenView(routeName).catch(() => {});
  }
};

const consumeElapsedSeconds = () => {
  if (currentAppState !== "active" || !activeSinceMs) return 0;
  const now = Date.now();
  const elapsedSec = Math.floor((now - activeSinceMs) / 1000);
  if (elapsedSec <= 0) return 0;
  // Advance anchor by whole counted seconds to avoid sub-second drift
  activeSinceMs += elapsedSec * 1000;
  sessionSeconds += elapsedSec;
  return elapsedSec;
};

export const flushScreenTime = async ({ resetSession = false } = {}) => {
  if (isFlushing) return;
  const elapsedSec = consumeElapsedSeconds();
  const sessionDuration = Math.max(elapsedSec, sessionSeconds);
  if (resetSession) {
    sessionSeconds = 0;
    verifiedActiveUid = null;
  }
  if (elapsedSec <= 0) return;

  isFlushing = true;
  try {
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const userId = sessionData?.session?.user?.id;
    if (!userId) return;
    setActivityUserId(userId);

    const db = getDatabase();
    if (verifiedActiveUid !== userId) {
      const snap = await get(ref(db, `/users/${userId}/deleted`)).catch(() => null);
      if (snap && snap.val() === true) {
        return;
      }
      verifiedActiveUid = userId;
    }

    const todayKey = getLocalDateKey();
    const storageKey = `${DAILY_STORAGE_PREFIX}${userId}`;
    let todayTotal = elapsedSec;
    try {
      const cachedRaw = await AsyncStorage.getItem(storageKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (parsed?.date === todayKey) {
          todayTotal = Math.max(0, parseInt(parsed.seconds, 10) || 0) + elapsedSec;
        }
      }
      await AsyncStorage.setItem(storageKey, JSON.stringify({ date: todayKey, seconds: todayTotal }));
    } catch (_) {}

    const payload = {
      uid: userId,
      lastActive: new Date().toISOString(),
      screenTimeSeconds: increment(elapsedSec),
      screenTimeTodaySeconds: todayTotal,
      screenTimeDate: todayKey,
      lastSessionSeconds: sessionDuration,
      ...(currentRouteName ? { currentScreen: currentRouteName } : {}),
    };

    await update(ref(db, `/users/${userId}`), payload);
  } catch (err) {
    console.warn("Screen time sync note:", err?.message || err);
  } finally {
    isFlushing = false;
  }
};

export const startScreenTimeTracking = () => {
  if (isStarted && stopCallback) return stopCallback;
  isStarted = true;
  currentAppState = AppState.currentState || "active";
  activeSinceMs = currentAppState === "active" ? Date.now() : 0;
  if (currentAppState === "active") {
    startActivitySession({ reason: "app_open", entryScreen: currentRouteName }).catch(() => {});
  }

  const appStateSub = AppState.addEventListener("change", (nextState) => {
    const prevState = currentAppState;
    currentAppState = nextState;

    if (prevState === "active" && nextState !== "active") {
      flushScreenTime({ resetSession: true });
      closeActivitySession({ reason: "background" }).catch(() => {});
      activeSinceMs = 0;
    } else if (prevState !== "active" && nextState === "active") {
      activeSinceMs = Date.now();
      sessionSeconds = 0;
      startActivitySession({
        reason: "app_foreground",
        entryScreen: currentRouteName,
        forceNew: true,
      }).catch(() => {});
    }
  });

  const intervalId = setInterval(() => {
    if (currentAppState === "active") {
      flushScreenTime();
    }
  }, FLUSH_INTERVAL_MS);

  stopCallback = () => {
    appStateSub.remove();
    clearInterval(intervalId);
    flushScreenTime({ resetSession: true });
    closeActivitySession({ reason: "unmount" }).catch(() => {});
    isStarted = false;
    stopCallback = null;
  };

  return stopCallback;
};
