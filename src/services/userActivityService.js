import AsyncStorage from "@react-native-async-storage/async-storage";
import { getDatabase, ref, get, update, set, remove } from "@react-native-firebase/database";
import { supabase } from "../config/supabase";

const ACTIVE_SESSION_STORAGE_KEY = "USER_ACTIVITY_ACTIVE_SESSION_V1";
const PENDING_SESSIONS_STORAGE_KEY = "USER_ACTIVITY_PENDING_SESSIONS_V1";
const PENDING_LOGS_STORAGE_KEY = "USER_ACTIVITY_PENDING_LOGS_V1";

const MAX_SESSION_EVENTS = 120;
const MAX_PENDING_LOGS = 200;
const MAX_REMOTE_LOGS = 220;
const MAX_REMOTE_SESSIONS = 60;
const DEBOUNCE_FLUSH_MS = 1500;

const IMMEDIATE_FLUSH_TYPES = new Set([
    "APP_OPEN",
    "APP_FOREGROUND",
    "APP_BACKGROUND",
    "APP_CLOSE",
    "LOGIN",
    "SIGNUP",
    "LOGOUT",
    "WATCH_AD_COMPLETE",
    "DAILY_SPIN_CLAIM",
    "GAME_COMPLETE",
    "QUIZ_50_LOCKED",
    "QUIZ_COMPLETED",
    "WALLET_WITHDRAW_REQUEST",
    "INSTALL_REWARD_CLAIMED",
]);

let currentSession = null;
let pendingLogQueue = [];
let flushTimer = null;
let activeFlushPromise = null;
let pendingReflush = false;
let verifiedNotDeletedUid = null;
let cachedUid = null;
let appLifecycleInitialized = false;

export const getActivityCategory = (type = "") => {
    const t = String(type || "").toUpperCase();
    if (t.startsWith("APP_")) return "lifecycle";
    if (t.startsWith("SCREEN_")) return "screen";
    if (t === "LOGIN" || t === "SIGNUP" || t === "LOGOUT" || t === "SESSION_SYNC") return "auth";
    if (t.startsWith("WALLET_")) return "wallet";
    if (t.startsWith("CHAT_")) return "chat";
    if (t.startsWith("AD_BLOCKER") || t.startsWith("DEVICE_")) return "security";
    if (
        t.startsWith("WATCH_") ||
        t.startsWith("DAILY_") ||
        t.startsWith("QUIZ_") ||
        t.startsWith("GAME_") ||
        t.startsWith("INSTALL_") ||
        t.startsWith("FUTURE_")
    ) {
        return "earn";
    }
    return "activity";
};

const makeId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

const resolveCurrentUserId = async () => {
    try {
        const { data } = await supabase.auth.getSession();
        const uid = data?.session?.user?.id || null;
        if (uid) cachedUid = uid;
        return uid || cachedUid;
    } catch {
        return cachedUid;
    }
};

export const setActivityUserId = (uid) => {
    if (uid) {
        cachedUid = uid;
        if (currentSession && !currentSession.uid) {
            currentSession.uid = uid;
        }
    }
};

const saveActiveSessionLocal = async (sessionObj) => {
    try {
        if (!sessionObj) {
            await AsyncStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
        } else {
            await AsyncStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(sessionObj));
        }
    } catch {}
};

const pushPendingClosedSession = async (sessionObj) => {
    if (!sessionObj || !sessionObj.sessionId) return;
    try {
        const raw = await AsyncStorage.getItem(PENDING_SESSIONS_STORAGE_KEY);
        const list = raw ? JSON.parse(raw) : [];
        const filtered = (Array.isArray(list) ? list : []).filter(
            (s) => s?.sessionId !== sessionObj.sessionId
        );
        filtered.push(sessionObj);
        await AsyncStorage.setItem(
            PENDING_SESSIONS_STORAGE_KEY,
            JSON.stringify(filtered.slice(-20))
        );
    } catch {}
};

const persistPendingLogQueue = async (queue) => {
    try {
        await AsyncStorage.setItem(
            PENDING_LOGS_STORAGE_KEY,
            JSON.stringify((queue || []).slice(-MAX_PENDING_LOGS))
        );
    } catch {}
};

const hydratePendingQueue = async () => {
    if (pendingLogQueue.length > 0) return;
    try {
        const raw = await AsyncStorage.getItem(PENDING_LOGS_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed) && parsed.length > 0) {
            pendingLogQueue = parsed;
        }
    } catch {}
};

const upsertScreenDuration = (sessionObj, screenName, durationSec, timestampMs) => {
    if (!sessionObj || !screenName) return;
    const screens = Array.isArray(sessionObj.screensVisited) ? [...sessionObj.screensVisited] : [];
    const safeDur = Math.max(0, Math.round(Number(durationSec) || 0));
    const existingIdx = screens.findIndex((s) => s.screen === screenName);

    if (existingIdx >= 0) {
        const prev = screens[existingIdx];
        screens[existingIdx] = {
            ...prev,
            durationSeconds: (prev.durationSeconds || 0) + safeDur,
            lastVisitedAtMs: timestampMs,
            visits: (prev.visits || 1) + (safeDur === 0 ? 1 : 0),
        };
    } else {
        screens.push({
            screen: screenName,
            enteredAtMs: timestampMs,
            lastVisitedAtMs: timestampMs,
            durationSeconds: safeDur,
            visits: 1,
        });
    }
    sessionObj.screensVisited = screens.slice(-40);
};

const finalizePreviousScreen = (sessionObj, nowMs) => {
    if (!sessionObj || !sessionObj.currentScreen || !sessionObj.screenEnteredAtMs) return 0;
    const durSec = Math.max(0, Math.round((nowMs - sessionObj.screenEnteredAtMs) / 1000));
    if (durSec > 0) {
        upsertScreenDuration(sessionObj, sessionObj.currentScreen, durSec, nowMs);
    }
    sessionObj.screenEnteredAtMs = nowMs;
    return durSec;
};

const pruneOldActivityNodesIfNeeded = async (db, uid) => {
    try {
        const logsSnap = await get(ref(db, `/users/${uid}/activityLogs`));
        if (logsSnap.exists()) {
            const entries = Object.entries(logsSnap.val() || {});
            if (entries.length > MAX_REMOTE_LOGS) {
                entries.sort((a, b) => (a[1]?.timestampMs || 0) - (b[1]?.timestampMs || 0));
                const toDelete = entries.slice(0, entries.length - MAX_REMOTE_LOGS);
                for (const [k] of toDelete) {
                    await remove(ref(db, `/users/${uid}/activityLogs/${k}`)).catch(() => {});
                }
            }
        }
        const sessSnap = await get(ref(db, `/users/${uid}/activitySessions`));
        if (sessSnap.exists()) {
            const sEntries = Object.entries(sessSnap.val() || {});
            if (sEntries.length > MAX_REMOTE_SESSIONS) {
                sEntries.sort((a, b) => (a[1]?.openedAtMs || 0) - (b[1]?.openedAtMs || 0));
                const toDelete = sEntries.slice(0, sEntries.length - MAX_REMOTE_SESSIONS);
                for (const [k] of toDelete) {
                    await remove(ref(db, `/users/${uid}/activitySessions/${k}`)).catch(() => {});
                }
            }
        }
    } catch {}
};

export const flushUserActivity = async () => {
    if (activeFlushPromise) {
        pendingReflush = true;
        return activeFlushPromise;
    }

    activeFlushPromise = (async () => {
        let lastResult = false;
        do {
            pendingReflush = false;
            try {
                await hydratePendingQueue();
                const uid = currentSession?.uid || (await resolveCurrentUserId());
                if (!uid) {
                    lastResult = false;
                    continue;
                }

                const db = getDatabase();
                if (verifiedNotDeletedUid !== uid) {
                    const delSnap = await get(ref(db, `/users/${uid}/deleted`)).catch(() => null);
                    if (delSnap && delSnap.val() === true) {
                        lastResult = false;
                        continue;
                    }
                    verifiedNotDeletedUid = uid;
                }

                // 1. Flush any pending closed sessions saved prior to connectivity / process kill
                try {
                    const pendingSessRaw = await AsyncStorage.getItem(PENDING_SESSIONS_STORAGE_KEY);
                    const pendingSessions = pendingSessRaw ? JSON.parse(pendingSessRaw) : [];
                    if (Array.isArray(pendingSessions) && pendingSessions.length > 0) {
                        for (const ps of pendingSessions) {
                            if (ps?.sessionId) {
                                const targetUid = ps.uid || uid;
                                await set(ref(db, `/users/${targetUid}/activitySessions/${ps.sessionId}`), {
                                    ...ps,
                                    uid: targetUid,
                                });
                            }
                        }
                        await AsyncStorage.removeItem(PENDING_SESSIONS_STORAGE_KEY);
                    }
                } catch {}

                // 2. Flush current active session snapshot
                if (currentSession?.sessionId) {
                    const nowMs = Date.now();
                    const liveDurSec = Math.max(
                        currentSession.durationSeconds || 0,
                        Math.round((nowMs - currentSession.openedAtMs) / 1000)
                    );
                    const sessionPayload = {
                        ...currentSession,
                        uid,
                        durationSeconds: liveDurSec,
                        lastEventAt: currentSession.lastEventAt || new Date(nowMs).toISOString(),
                        lastEventAtMs: currentSession.lastEventAtMs || nowMs,
                    };
                    await set(ref(db, `/users/${uid}/activitySessions/${currentSession.sessionId}`), sessionPayload);
                    currentSession.dirty = false;
                    await saveActiveSessionLocal(currentSession);
                }

                // 3. Flush queued event logs
                if (pendingLogQueue.length > 0) {
                    const batch = pendingLogQueue.splice(0, 60);
                    const updates = {};
                    for (const entry of batch) {
                        if (entry?.id) {
                            updates[entry.id] = {
                                ...entry,
                                uid: entry.uid || uid,
                            };
                        }
                    }
                    if (Object.keys(updates).length > 0) {
                        await update(ref(db, `/users/${uid}/activityLogs`), updates);
                    }
                    await persistPendingLogQueue(pendingLogQueue);

                    if ((currentSession?.eventCount || 0) > 0 && currentSession.eventCount % 25 === 0) {
                        await pruneOldActivityNodesIfNeeded(db, uid);
                    }
                }

                lastResult = true;
            } catch (err) {
                console.warn("User activity flush note:", err?.message || err);
                lastResult = false;
            }
        } while (pendingReflush);
        return lastResult;
    })();

    try {
        return await activeFlushPromise;
    } finally {
        activeFlushPromise = null;
    }
};

const scheduleFlush = (immediate = false) => {
    if (immediate) {
        if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
        }
        flushUserActivity().catch(() => {});
        return;
    }
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
        flushTimer = null;
        flushUserActivity().catch(() => {});
    }, DEBOUNCE_FLUSH_MS);
};

export const startActivitySession = async ({
    reason = "app_open",
    entryScreen = null,
    forceNew = false,
} = {}) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const uid = await resolveCurrentUserId();

    // Recover any unclosed session from a previous runtime / force close
    if (!currentSession) {
        try {
            const prevRaw = await AsyncStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
            if (prevRaw) {
                const prev = JSON.parse(prevRaw);
                if (prev && prev.sessionId && prev.status === "active") {
                    const closedAtMs = prev.lastEventAtMs || prev.openedAtMs || nowMs;
                    const durSec = Math.max(0, Math.round((closedAtMs - (prev.openedAtMs || closedAtMs)) / 1000));
                    const closedPrev = {
                        ...prev,
                        status: "closed",
                        closeReason: "process_closed",
                        closedAt: new Date(closedAtMs).toISOString(),
                        closedAtMs,
                        durationSeconds: durSec,
                    };
                    const recoveryEvent = {
                        id: `${closedAtMs}_close_${Math.random().toString(36).slice(2, 6)}`,
                        sessionId: prev.sessionId,
                        uid: prev.uid || uid || null,
                        type: "APP_CLOSE",
                        category: "lifecycle",
                        title: "App Closed",
                        details: `Previous session ended (Duration: ${durSec}s${prev.lastScreen ? ` • Last screen: ${prev.lastScreen}` : ""})`,
                        screen: prev.lastScreen || prev.entryScreen || "App",
                        durationSeconds: durSec,
                        timestamp: new Date(closedAtMs).toISOString(),
                        timestampMs: closedAtMs,
                    };
                    closedPrev.events = [...(closedPrev.events || []), recoveryEvent].slice(-MAX_SESSION_EVENTS);
                    closedPrev.eventCount = (closedPrev.eventCount || 0) + 1;
                    await pushPendingClosedSession(closedPrev);
                    pendingLogQueue.push(recoveryEvent);
                    await persistPendingLogQueue(pendingLogQueue);
                }
            }
        } catch {}
    } else if (forceNew && currentSession.status === "active") {
        await closeActivitySession({ reason: "new_session" });
    } else if (currentSession.status === "active") {
        return currentSession;
    }

    const sessionId = makeId("sess");
    const openType = reason === "app_foreground" ? "APP_FOREGROUND" : "APP_OPEN";
    const openTitle = reason === "app_foreground" ? "App Returned to Foreground" : "App Opened";
    const firstEvent = {
        id: `${nowMs}_open_${Math.random().toString(36).slice(2, 6)}`,
        sessionId,
        uid: uid || null,
        type: openType,
        category: "lifecycle",
        title: openTitle,
        details: entryScreen ? `Entry screen: ${entryScreen}` : "Session started",
        screen: entryScreen || "Splash",
        timestamp: nowIso,
        timestampMs: nowMs,
    };

    currentSession = {
        sessionId,
        uid: uid || null,
        status: "active",
        openedAt: nowIso,
        openedAtMs: nowMs,
        closedAt: null,
        closedAtMs: 0,
        lastEventAt: nowIso,
        lastEventAtMs: nowMs,
        durationSeconds: 0,
        entryScreen: entryScreen || "Splash",
        currentScreen: entryScreen || "Splash",
        lastScreen: entryScreen || "Splash",
        screenEnteredAtMs: nowMs,
        screensVisited: entryScreen
            ? [{ screen: entryScreen, enteredAtMs: nowMs, lastVisitedAtMs: nowMs, durationSeconds: 0, visits: 1 }]
            : [],
        events: [firstEvent],
        eventCount: 1,
        dirty: true,
    };

    pendingLogQueue.push(firstEvent);
    await persistPendingLogQueue(pendingLogQueue);
    await saveActiveSessionLocal(currentSession);
    scheduleFlush(true);
    return currentSession;
};

export const recordUserActivity = async (type, title, details = "", extra = {}) => {
    try {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();

        if (!currentSession || currentSession.status !== "active") {
            await startActivitySession({
                reason: "app_open",
                entryScreen: extra?.screen || null,
            });
        }

        const uid = currentSession?.uid || (await resolveCurrentUserId());
        if (uid && currentSession && !currentSession.uid) {
            currentSession.uid = uid;
        }

        const screen = extra?.screen || currentSession?.currentScreen || "App";
        const eventEntry = {
            id: `${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
            sessionId: currentSession?.sessionId || null,
            uid: uid || null,
            type: String(type || "ACTION"),
            category: getActivityCategory(type),
            title: String(title || type || "Activity").slice(0, 120),
            details: String(details || "").slice(0, 260),
            screen,
            ...(extra?.durationSeconds !== undefined ? { durationSeconds: extra.durationSeconds } : {}),
            timestamp: nowIso,
            timestampMs: nowMs,
        };

        if (currentSession) {
            currentSession.events = [...(currentSession.events || []), eventEntry].slice(-MAX_SESSION_EVENTS);
            currentSession.eventCount = (currentSession.eventCount || 0) + 1;
            currentSession.lastEventAt = nowIso;
            currentSession.lastEventAtMs = nowMs;
            currentSession.lastScreen = screen;
            currentSession.durationSeconds = Math.max(
                0,
                Math.round((nowMs - (currentSession.openedAtMs || nowMs)) / 1000)
            );
            currentSession.dirty = true;
            await saveActiveSessionLocal(currentSession);
        }

        pendingLogQueue.push(eventEntry);
        if (pendingLogQueue.length > MAX_PENDING_LOGS) {
            pendingLogQueue = pendingLogQueue.slice(-MAX_PENDING_LOGS);
        }
        await persistPendingLogQueue(pendingLogQueue);

        const isImmediate = IMMEDIATE_FLUSH_TYPES.has(String(type || "").toUpperCase());
        scheduleFlush(isImmediate);
        return eventEntry;
    } catch (e) {
        console.warn("recordUserActivity note:", e?.message || e);
        return null;
    }
};

export const recordScreenView = async (screenName) => {
    if (!screenName || typeof screenName !== "string") return;
    const nowMs = Date.now();
    if (!currentSession || currentSession.status !== "active") {
        await startActivitySession({ reason: "app_open", entryScreen: screenName });
    }

    const prevScreen = currentSession.currentScreen;
    if (prevScreen === screenName) return;

    const spentOnPrevSec = finalizePreviousScreen(currentSession, nowMs);
    currentSession.currentScreen = screenName;
    currentSession.lastScreen = screenName;
    currentSession.screenEnteredAtMs = nowMs;
    upsertScreenDuration(currentSession, screenName, 0, nowMs);

    const detailMsg = prevScreen
        ? `Navigated from ${prevScreen} (spent ${spentOnPrevSec}s) -> ${screenName}`
        : `Opened screen ${screenName}`;

    await recordUserActivity("SCREEN_VIEW", `Visited ${screenName}`, detailMsg, {
        screen: screenName,
        previousScreen: prevScreen || null,
        durationSeconds: spentOnPrevSec,
    });
};

export const closeActivitySession = async ({ reason = "background" } = {}) => {
    if (!currentSession || currentSession.status !== "active") return null;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    finalizePreviousScreen(currentSession, nowMs);

    const durSec = Math.max(0, Math.round((nowMs - (currentSession.openedAtMs || nowMs)) / 1000));
    const closeType = reason === "logout" ? "LOGOUT" : "APP_CLOSE";
    const closeTitle = reason === "logout" ? "App Session Ended (Logout)" : "App Closed / Backgrounded";
    const uid = currentSession.uid || (await resolveCurrentUserId());

    const closeEvent = {
        id: `${nowMs}_close_${Math.random().toString(36).slice(2, 6)}`,
        sessionId: currentSession.sessionId,
        uid: uid || null,
        type: closeType,
        category: reason === "logout" ? "auth" : "lifecycle",
        title: closeTitle,
        details: `Session duration: ${durSec}s • Last screen: ${currentSession.currentScreen || currentSession.lastScreen || "App"}`,
        screen: currentSession.currentScreen || currentSession.lastScreen || "App",
        durationSeconds: durSec,
        timestamp: nowIso,
        timestampMs: nowMs,
    };

    const closedSnapshot = {
        ...currentSession,
        uid: uid || null,
        status: "closed",
        closeReason: reason,
        closedAt: nowIso,
        closedAtMs: nowMs,
        lastEventAt: nowIso,
        lastEventAtMs: nowMs,
        durationSeconds: durSec,
        events: [...(currentSession.events || []), closeEvent].slice(-MAX_SESSION_EVENTS),
        eventCount: (currentSession.eventCount || 0) + 1,
        dirty: false,
    };

    currentSession = null;
    await saveActiveSessionLocal(null);
    await pushPendingClosedSession(closedSnapshot);
    pendingLogQueue.push(closeEvent);
    await persistPendingLogQueue(pendingLogQueue);
    await flushUserActivity();
    return closedSnapshot;
};

export const markActivityLifecycleStarted = () => {
    const wasStarted = appLifecycleInitialized;
    appLifecycleInitialized = true;
    return !wasStarted;
};

export const __resetUserActivityForTests = () => {
    currentSession = null;
    pendingLogQueue = [];
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    activeFlushPromise = null;
    pendingReflush = false;
    verifiedNotDeletedUid = null;
    cachedUid = null;
    appLifecycleInitialized = false;
};
