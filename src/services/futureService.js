import { NativeModules, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import database from "@react-native-firebase/database";
import { supabase } from "../config/supabase";
import { atomicRewardCoins } from "./supabaseService";
import { normalizeChatUrl } from "../utils/chatLinks";

const FUTURE_CONFIG_PATH = "/app_config/future";
const INSTALL_TRACKING_PATH = "/install_task_tracking";
const CLAIMED_INSTALL_TASKS_KEY = "CLAIMED_INSTALL_APP_TASKS_V1";
const STARTED_INSTALL_TASKS_KEY = "STARTED_INSTALL_APP_TASKS_V1";
export const INSTALL_VERIFY_WAIT_MS = 10000;
export const INSTALL_DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_KEEP_DAYS = 7;

export const KNOWN_TRACKED_PACKAGES = new Set([
  "com.rappletech.kidslearning",
  "com.aitradio",
  "com.emojibattery",
  "com.nutripulse",
  "com.plantcareai",
  "com.aipdfreaderspeech",
]);

export const KNOWN_APP_LOGOS = {
  "com.rappletech.kidslearning":
    "https://play-lh.googleusercontent.com/agPhbJsRWjIo2PKqPKUB8vzHjMwF8Bf2Bh2s_ncEmc5AZjIOSQlt95L3R-oNw43eqnhgimwpb3QFWt6pon5NNkU=w240-h480",
  "com.aitradio":
    "https://play-lh.googleusercontent.com/9-McyLHQ9Rniunf_qAultotp2iDRfAf9dWxFlreB-2MtxLLkrrqBGjGtvjBAlVkbfpeifEPT_5Yd0wOjZ7xXJw=w240-h480",
  "com.emojibattery":
    "https://play-lh.googleusercontent.com/u5oWoIVEYG9gALV_qwgMK5gPanlUrSJUd4P_TkTmnJ2PH8_ogoWMiynPLdnpmiKDChFeTiMgJSbk8Hchq57I=w240-h480",
  "com.nutripulse":
    "https://play-lh.googleusercontent.com/63V1aZElVcdBBmbvygY6v_EV0cIXMD116opAMGKvN_iRN3VjktzibbeoL-DUEJAzPXxaPanNO2HY5GyXQeO5ew=w240-h480",
  "com.plantcareai":
    "https://play-lh.googleusercontent.com/jlJ7HD4xeJAVZqI5UFBk86imOm0RHAbF0od9WDO2hj9tYrDbOmk6pO-Zdrc3tjv0SXY1otpknX5oZpszebBE=w240-h480",
  "com.aipdfreaderspeech":
    "https://play-lh.googleusercontent.com/tUkmxRrnRh5ReUnlijFjWQgzXLG-LK60YF8EdNlJbi0TRKyIUlum1REAHxWge8kjGHVT7nbqi6cSWJEB7J_OTbU=w240-h480",
};

export const DEFAULT_FUTURE_BUTTONS = [
  {
    id: "install_apps",
    title: "Install Apps",
    subtitle: "Install partner apps & keep for 7 days to earn coins",
    icon: "cellphone-arrow-down",
    color: "#22c55e",
    badge: "TASKS",
    route: "InstallApps",
    url: "",
    enabled: true,
    builtIn: true,
  },
  {
    id: "daily_fortune",
    title: "Spin & Daily Luck",
    subtitle: "Try daily bonus spins and collect extra wallet coins",
    icon: "ferris-wheel",
    color: "#facc15",
    badge: "BONUS",
    route: "SpinWheel",
    url: "",
    enabled: false,
    builtIn: true,
  },
  {
    id: "arcade_tasks",
    title: "Play & Earn Games",
    subtitle: "Finish quick mini-games to unlock instant rewards",
    icon: "controller",
    color: "#38bdf8",
    badge: "GAMES",
    route: "PlayGames",
    url: "",
    enabled: false,
    builtIn: true,
  },
  {
    id: "knowledge_boost",
    title: "Knowledge Quiz",
    subtitle: "Answer science trivia questions & boost your balance",
    icon: "brain",
    color: "#a855f7",
    badge: "QUIZ",
    route: "Quiz",
    url: "",
    enabled: false,
    builtIn: true,
  },
];

export const DEFAULT_INSTALL_TASKS = [
  {
    id: "task_kidslearning",
    appName: "Kids: Learn and Play",
    packageName: "com.rappletech.kidslearning",
    logoUrl: KNOWN_APP_LOGOS["com.rappletech.kidslearning"],
    description: "Install Kids: Learn and Play from Play Store and keep it installed for 7 continuous days to earn coins.",
    installUrl: "https://play.google.com/store/apps/details?id=com.rappletech.kidslearning&pcampaignid=web_share",
    rewardCoins: 50,
    keepDaysRequired: 7,
    instructions: "1. Tap Install App & install Kids: Learn and Play\n2. Return to verify installation\n3. Keep the app installed for 7 days to unlock your coins",
    icon: "google-play",
    color: "#22c55e",
    enabled: true,
  },
  {
    id: "task_aitradio",
    appName: "Air Radio",
    packageName: "com.aitradio",
    logoUrl: KNOWN_APP_LOGOS["com.aitradio"],
    description: "Install Air Radio from Play Store and keep it installed for 7 continuous days to earn coins.",
    installUrl: "https://play.google.com/store/apps/details?id=com.aitradio&pcampaignid=web_share",
    rewardCoins: 50,
    keepDaysRequired: 7,
    instructions: "1. Tap Install App & install Air Radio\n2. Return to verify installation\n3. Keep the app installed for 7 days to unlock your coins",
    icon: "radio",
    color: "#38bdf8",
    enabled: true,
  },
  {
    id: "task_emojibattery",
    appName: "Emoji Battery: Status Bar",
    packageName: "com.emojibattery",
    logoUrl: KNOWN_APP_LOGOS["com.emojibattery"],
    description: "Install Emoji Battery from Play Store and keep it installed for 7 continuous days to earn coins.",
    installUrl: "https://play.google.com/store/apps/details?id=com.emojibattery&pcampaignid=web_share",
    rewardCoins: 50,
    keepDaysRequired: 7,
    instructions: "1. Tap Install App & install Emoji Battery\n2. Return to verify installation\n3. Keep the app installed for 7 days to unlock your coins",
    icon: "emoticon-happy-outline",
    color: "#f59e0b",
    enabled: true,
  },
  {
    id: "task_nutripulse",
    appName: "Nutripulse",
    packageName: "com.nutripulse",
    logoUrl: KNOWN_APP_LOGOS["com.nutripulse"],
    description: "Install Nutripulse from Play Store and keep it installed for 7 continuous days to earn coins.",
    installUrl: "https://play.google.com/store/apps/details?id=com.nutripulse&pcampaignid=web_share",
    rewardCoins: 50,
    keepDaysRequired: 7,
    instructions: "1. Tap Install App & install Nutripulse\n2. Return to verify installation\n3. Keep the app installed for 7 days to unlock your coins",
    icon: "heart-pulse",
    color: "#ef4444",
    enabled: true,
  },
  {
    id: "task_plantcareai",
    appName: "PlantCare AI",
    packageName: "com.plantcareai",
    logoUrl: KNOWN_APP_LOGOS["com.plantcareai"],
    description: "Install PlantCare AI from Play Store and keep it installed for 7 continuous days to earn coins.",
    installUrl: "https://play.google.com/store/apps/details?id=com.plantcareai&pcampaignid=web_share",
    rewardCoins: 50,
    keepDaysRequired: 7,
    instructions: "1. Tap Install App & install PlantCare AI\n2. Return to verify installation\n3. Keep the app installed for 7 days to unlock your coins",
    icon: "sprout",
    color: "#10b981",
    enabled: true,
  },
  {
    id: "task_aipdfreaderspeech",
    appName: "AI PDF Reader & Speech",
    packageName: "com.aipdfreaderspeech",
    logoUrl: KNOWN_APP_LOGOS["com.aipdfreaderspeech"],
    description: "Install AI PDF Reader & Speech from Play Store and keep it installed for 7 continuous days to earn coins.",
    installUrl: "https://play.google.com/store/apps/details?id=com.aipdfreaderspeech&pcampaignid=web_share",
    rewardCoins: 50,
    keepDaysRequired: 7,
    instructions: "1. Tap Install App & install AI PDF Reader & Speech\n2. Return to verify installation\n3. Keep the app installed for 7 days to unlock your coins",
    icon: "file-document-outline",
    color: "#a855f7",
    enabled: true,
  },
];

export const DEFAULT_FUTURE_CONFIG = {
  enabled: true,
  buttons: DEFAULT_FUTURE_BUTTONS,
  installTasks: DEFAULT_INSTALL_TASKS,
};

const safeJsonParse = (raw, fallback) => {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

export const extractPackageNameFromUrl = (rawUrl) => {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const match = s.match(/[?&]id=([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)/);
    return match ? match[1] : "";
  } catch {
    return "";
  }
};

export const normalizeFutureButton = (btn, idx = 0) => {
  if (!btn || typeof btn !== "object") return null;
  const id = String(btn.id || `btn_${idx}`).trim() || `btn_${idx}`;
  const title = String(btn.title || "Action").trim().slice(0, 60) || "Action";
  const subtitle = String(btn.subtitle || "").trim().slice(0, 140);
  const icon = String(btn.icon || "star-four-points").trim() || "star-four-points";
  const color = /^#[0-9a-f]{3,8}$/i.test(String(btn.color || "")) ? String(btn.color) : "#38bdf8";
  const badge = String(btn.badge || "").trim().slice(0, 20);
  const route = String(btn.route || "").trim();
  const rawUrl = String(btn.url || "").trim();
  const url = rawUrl ? normalizeChatUrl(rawUrl) || "" : "";

  return {
    id,
    title,
    subtitle,
    icon,
    color,
    badge,
    route,
    url,
    enabled: btn.enabled === true,
    builtIn: Boolean(btn.builtIn),
  };
};

export const normalizeInstallTask = (task, idx = 0) => {
  if (!task || typeof task !== "object") return null;
  const id = String(task.id || `task_${idx}`).trim() || `task_${idx}`;
  const appName = String(task.appName || "App Task").trim().slice(0, 60) || "App Task";
  const description = String(task.description || "Install app and keep for 7 days to earn coins.")
    .trim()
    .slice(0, 180);
  const normalizedUrl = normalizeChatUrl(task.installUrl) || "https://play.google.com/store/apps";
  const explicitPkg = String(task.packageName || "").trim();
  const packageName = explicitPkg || extractPackageNameFromUrl(normalizedUrl);
  const rawLogo = String(task.logoUrl || task.iconUrl || "").trim();
  const normalizedLogo = rawLogo ? normalizeChatUrl(rawLogo) || "" : "";
  const logoUrl = normalizedLogo || KNOWN_APP_LOGOS[packageName] || "";
  const parsedCoins = parseInt(task.rewardCoins, 10);
  const rewardCoins = Number.isFinite(parsedCoins) && parsedCoins >= 0 ? Math.min(parsedCoins, 1000) : 50;
  const parsedKeep = parseInt(task.keepDaysRequired, 10);
  const keepDaysRequired =
    task.keepDaysRequired === 0 || task.keepDaysRequired === "0"
      ? 0
      : Number.isFinite(parsedKeep) && parsedKeep >= 0
      ? Math.min(parsedKeep, 60)
      : DEFAULT_KEEP_DAYS;
  const instructions = String(
    task.instructions ||
      `1. Tap Install App\n2. Install & open the app\n3. Keep it installed for ${keepDaysRequired} ${keepDaysRequired === 1 ? "day" : "days"} to claim`
  )
    .trim()
    .slice(0, 300);
  const icon = String(task.icon || "cellphone-arrow-down").trim() || "cellphone-arrow-down";
  const color = /^#[0-9a-f]{3,8}$/i.test(String(task.color || "")) ? String(task.color) : "#22c55e";

  return {
    id,
    appName,
    packageName,
    logoUrl,
    description,
    installUrl: normalizedUrl,
    rewardCoins,
    keepDaysRequired,
    instructions,
    icon,
    color,
    enabled: task.enabled !== false,
  };
};

/**
 * Best-effort lookup of Play Store app icon & title when Admin adds a new Play Store URL.
 */
export const fetchPlayStoreAppMeta = async (urlOrPkg) => {
  const pkg = extractPackageNameFromUrl(urlOrPkg) || String(urlOrPkg || "").trim();
  if (!pkg || !pkg.includes(".")) return { logoUrl: "", appName: "" };
  if (KNOWN_APP_LOGOS[pkg]) {
    return { logoUrl: KNOWN_APP_LOGOS[pkg], appName: "" };
  }
  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    const res = await fetch(`https://play.google.com/store/apps/details?id=${pkg}&hl=en&gl=US`, {
      signal: controller?.signal,
    });
    if (timer) clearTimeout(timer);
    const html = await res.text();
    const iconMatch =
      html.match(/src="(https:\/\/play-lh\.googleusercontent\.com\/[^"]+)"[^>]*alt="Icon image"/i)?.[1] ||
      html.match(/alt="Icon image"[^>]*src="(https:\/\/play-lh\.googleusercontent\.com\/[^"]+)"/i)?.[1] ||
      html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)?.[1] ||
      "";
    const titleMatch =
      html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i)?.[1] || "";
    return {
      logoUrl: iconMatch ? normalizeChatUrl(iconMatch) || "" : "",
      appName: titleMatch.replace(/\s*-\s*Apps on Google Play$/i, "").trim(),
    };
  } catch {
    return { logoUrl: "", appName: "" };
  }
};

export const normalizeFutureConfig = (val) => {
  if (!val || typeof val !== "object") {
    return {
      enabled: true,
      buttons: DEFAULT_FUTURE_BUTTONS.map((b) => ({ ...b })),
      installTasks: DEFAULT_INSTALL_TASKS.map((t) => ({ ...t })),
    };
  }

  let buttons = Array.isArray(val.buttons)
    ? val.buttons.map(normalizeFutureButton).filter(Boolean)
    : Object.values(val.buttons && typeof val.buttons === "object" ? val.buttons : {})
        .map(normalizeFutureButton)
        .filter(Boolean);

  if (buttons.length === 0) {
    buttons = DEFAULT_FUTURE_BUTTONS.map((b) => ({ ...b }));
  } else {
    const hasInstallApps = buttons.some((b) => b.id === "install_apps" || b.route === "InstallApps");
    if (!hasInstallApps) {
      buttons = [{ ...DEFAULT_FUTURE_BUTTONS[0] }, ...buttons];
    }
  }

  let installTasks = Array.isArray(val.installTasks)
    ? val.installTasks.map(normalizeInstallTask).filter(Boolean)
    : Object.values(val.installTasks && typeof val.installTasks === "object" ? val.installTasks : {})
        .map(normalizeInstallTask)
        .filter(Boolean);

  const isLegacySinglePlaceholder =
    installTasks.length === 1 &&
    installTasks[0].id === "task_partner_app_1" &&
    installTasks[0].appName === "Featured Partner App";

  if (val.installTasks === undefined || isLegacySinglePlaceholder) {
    installTasks = DEFAULT_INSTALL_TASKS.map((t) => ({ ...t }));
  }

  return {
    enabled: val.enabled === true,
    buttons,
    installTasks,
  };
};

export const getFutureConfig = async () => {
  try {
    const snap = await database().ref(FUTURE_CONFIG_PATH).once("value");
    if (snap.exists()) {
      return normalizeFutureConfig(snap.val());
    }
  } catch (e) {
    console.warn("getFutureConfig note:", e?.message || e);
  }
  return normalizeFutureConfig(null);
};

export const subscribeToFutureConfig = (onChange) => {
  try {
    const ref = database().ref(FUTURE_CONFIG_PATH);
    const handler = (snap) => {
      onChange(normalizeFutureConfig(snap.exists() ? snap.val() : null));
    };
    ref.on("value", handler);
    return () => ref.off("value", handler);
  } catch (e) {
    console.warn("subscribeToFutureConfig note:", e?.message || e);
    return () => {};
  }
};

export const saveFutureConfig = async (config) => {
  try {
    const normalized = normalizeFutureConfig(config);
    await database().ref(FUTURE_CONFIG_PATH).set({
      ...normalized,
      lastUpdated: Date.now(),
    });
    return { success: true, config: normalized };
  } catch (e) {
    console.warn("saveFutureConfig note:", e?.message || e);
    return { success: false, error: e?.message || "Failed to save Future settings" };
  }
};

const getCurrentUserSafe = async () => {
  const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  return (
    sessionData?.session?.user ||
    (await supabase.auth.getUser().catch(() => ({ data: { user: null } }))).data?.user ||
    null
  );
};

export const checkNativeAppInstalled = async (packageName) => {
  const cleanPkg = String(packageName || "").trim();
  if (!cleanPkg || Platform.OS !== "android") {
    return {
      checked: false,
      installed: false,
      androidApi: 0,
      firstInstallTime: 0,
      lastUpdateTime: 0,
    };
  }
  try {
    const mod = NativeModules?.NetworkSecurityModule;
    if (mod && typeof mod.isPackageInstalled === "function") {
      const res = await mod.isPackageInstalled(cleanPkg);
      return {
        checked: true,
        installed: Boolean(res?.installed),
        androidApi: Number(res?.androidApi || 0),
        firstInstallTime: Number(res?.firstInstallTime || 0),
        lastUpdateTime: Number(res?.lastUpdateTime || 0),
      };
    }
  } catch (_) {}
  return {
    checked: false,
    installed: false,
    androidApi: 0,
    firstInstallTime: 0,
    lastUpdateTime: 0,
  };
};

export const checkAllTasksInstalledStatus = async (tasks = []) => {
  const statusMap = {};
  await Promise.all(
    (tasks || []).map(async (task) => {
      if (!task?.id) return;
      const resolvedPkg = task.packageName || extractPackageNameFromUrl(task.installUrl);
      const res = await checkNativeAppInstalled(resolvedPkg);
      statusMap[task.id] = Boolean(res.installed);
    })
  );
  return statusMap;
};

export const getClaimedInstallTaskIds = async () => {
  const raw = await AsyncStorage.getItem(CLAIMED_INSTALL_TASKS_KEY).catch(() => null);
  const parsed = safeJsonParse(raw, []);
  return Array.isArray(parsed) ? parsed : [];
};

export const getStartedInstallTasksMap = async () => {
  const raw = await AsyncStorage.getItem(STARTED_INSTALL_TASKS_KEY).catch(() => null);
  const parsed = safeJsonParse(raw, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
};

export const getLocalDayKey = (ms = Date.now()) => {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const normalizeCheckedDays = (rawDays) => {
  if (!Array.isArray(rawDays)) return [];
  return Array.from(
    new Set(rawDays.map((d) => String(d || "").trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
  ).sort();
};

const normalizeStartedEntry = (rawVal) => {
  if (!rawVal) return null;
  if (typeof rawVal === "number") {
    return {
      startedAt: rawVal,
      awayDurationMs: 0,
      returnedAt: 0,
      installedVerifiedAt: 0,
      lastVerifiedAt: 0,
      nativeVerified: false,
      nativeInstalled: false,
      checkedDays: [],
      lastCheckDay: "",
      daysKept: 0,
      status: "started",
    };
  }
  if (typeof rawVal === "object") {
    const checkedDays = normalizeCheckedDays(rawVal.checkedDays);
    return {
      startedAt: Number(rawVal.startedAt || 0),
      awayDurationMs: Number(rawVal.awayDurationMs || 0),
      returnedAt: Number(rawVal.returnedAt || 0),
      installedVerifiedAt: Number(rawVal.installedVerifiedAt || 0),
      lastVerifiedAt: Number(rawVal.lastVerifiedAt || 0),
      nativeVerified: Boolean(rawVal.nativeVerified),
      nativeInstalled: Boolean(rawVal.nativeInstalled),
      checkedDays,
      lastCheckDay: String(rawVal.lastCheckDay || (checkedDays[checkedDays.length - 1] || "")),
      daysKept: Number(rawVal.daysKept ?? checkedDays.length),
      status: String(rawVal.status || "started"),
    };
  }
  return null;
};

export const formatRemainingDuration = (remainingMs) => {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return `${Math.max(1, mins)}m`;
};

const syncRemoteInstallTracking = async (taskId, patch) => {
  try {
    const user = await getCurrentUserSafe();
    if (!user?.id || !taskId) return;
    const payload = {
      userId: user.id,
      userName: user.user_metadata?.display_name || user.email || user.phone || "User",
      mobile: user.user_metadata?.mobile || user.phone || "",
      taskId,
      ...patch,
      updatedAt: Date.now(),
    };
    // Write primarily to /users/{uid}/installTasks/{taskId} (already permitted on live RTDB rules)
    await database()
      .ref(`/users/${user.id}/installTasks/${taskId}`)
      .update(payload)
      .catch(() => {});

    // Best-effort mirror to /install_task_tracking once rules are deployed
    await database()
      .ref(`${INSTALL_TRACKING_PATH}/${user.id}/${taskId}`)
      .update(payload)
      .catch(() => {});
  } catch (_) {}
};

export const markInstallTaskStarted = async (taskOrId, nowMs = Date.now()) => {
  const taskId = typeof taskOrId === "string" ? taskOrId : taskOrId?.id;
  if (!taskId) return {};
  const map = await getStartedInstallTasksMap();
  const prev = normalizeStartedEntry(map[taskId]);
  const entry = {
    startedAt: prev?.startedAt || nowMs,
    awayDurationMs: prev?.awayDurationMs || 0,
    returnedAt: prev?.returnedAt || 0,
    installedVerifiedAt: prev?.installedVerifiedAt || 0,
    lastVerifiedAt: prev?.lastVerifiedAt || 0,
    nativeVerified: prev?.nativeVerified || false,
    nativeInstalled: prev?.nativeInstalled || false,
    checkedDays: prev?.checkedDays || [],
    lastCheckDay: prev?.lastCheckDay || "",
    daysKept: prev?.daysKept || 0,
    status: prev?.installedVerifiedAt ? prev.status : "started",
  };
  const next = { ...map, [taskId]: entry };
  await AsyncStorage.setItem(STARTED_INSTALL_TASKS_KEY, JSON.stringify(next)).catch(() => {});

  if (typeof taskOrId === "object" && taskOrId) {
    syncRemoteInstallTracking(taskId, {
      appName: taskOrId.appName || "App Task",
      packageName: taskOrId.packageName || extractPackageNameFromUrl(taskOrId.installUrl),
      installUrl: taskOrId.installUrl || "",
      rewardCoins: parseInt(taskOrId.rewardCoins, 10) || 0,
      keepDaysRequired: Number.isFinite(parseInt(taskOrId.keepDaysRequired, 10))
        ? parseInt(taskOrId.keepDaysRequired, 10)
        : DEFAULT_KEEP_DAYS,
      status: entry.status,
      startedAt: entry.startedAt,
      awayDurationMs: entry.awayDurationMs,
    });
  }

  return next;
};

/**
 * Tracks real time the user spent outside the app in Play Store / installer before returning.
 */
export const recordInstallTaskAwayReturn = async (leftAtMs, returnedAtMs = Date.now()) => {
  if (!leftAtMs || returnedAtMs <= leftAtMs) return {};
  const delta = returnedAtMs - leftAtMs;
  const map = await getStartedInstallTasksMap();
  const claimed = await getClaimedInstallTaskIds();
  let changed = false;
  const next = { ...map };

  Object.keys(map).forEach((taskId) => {
    if (claimed.includes(taskId)) return;
    const entry = normalizeStartedEntry(map[taskId]);
    if (!entry || entry.startedAt <= 0 || entry.startedAt > returnedAtMs) return;
    const updatedEntry = {
      ...entry,
      awayDurationMs: (entry.awayDurationMs || 0) + delta,
      returnedAt: returnedAtMs,
      status: entry.installedVerifiedAt ? entry.status : "returned",
    };
    next[taskId] = updatedEntry;
    changed = true;
    syncRemoteInstallTracking(taskId, {
      status: updatedEntry.status,
      awayDurationMs: updatedEntry.awayDurationMs,
      returnedAt: returnedAtMs,
    });
  });

  if (changed) {
    await AsyncStorage.setItem(STARTED_INSTALL_TASKS_KEY, JSON.stringify(next)).catch(() => {});
  }
  return next;
};

const evaluateTaskProgress = ({ task, entry, nativeStatus, nowMs }) => {
  if (!entry || !entry.startedAt) return null;

  const resolvedPkg = task.packageName || extractPackageNameFromUrl(task.installUrl);
  const keepDaysRequired = Number.isFinite(parseInt(task.keepDaysRequired, 10))
    ? parseInt(task.keepDaysRequired, 10)
    : DEFAULT_KEEP_DAYS;
  const requiredKeepMs = Math.max(0, keepDaysRequired) * INSTALL_DAY_MS;
  const canInspectTarget =
    KNOWN_TRACKED_PACKAGES.has(resolvedPkg) ||
    entry.nativeVerified ||
    nativeStatus.checked ||
    (nativeStatus.androidApi > 0 && nativeStatus.androidApi < 30);

  let installedVerifiedAt = entry.installedVerifiedAt || 0;
  let nativeVerified = entry.nativeVerified || false;
  let nativeInstalled = Boolean(nativeStatus.installed);
  let checkedDays = normalizeCheckedDays(entry.checkedDays);
  let status = entry.status || "started";
  const todayKey = getLocalDayKey(nowMs);

  if (nativeStatus.installed) {
    nativeVerified = true;
    const validInstallTs =
      nativeStatus.firstInstallTime > 0 && nativeStatus.firstInstallTime >= entry.startedAt - 60000
        ? nativeStatus.firstInstallTime
        : nowMs;
    if (!installedVerifiedAt) {
      installedVerifiedAt = validInstallTs;
    }
    if (!checkedDays.includes(todayKey)) {
      checkedDays = [...checkedDays, todayKey].sort();
    }
  } else if (canInspectTarget) {
    if (installedVerifiedAt > 0 || checkedDays.length > 0) {
      // User uninstalled the app before finishing 7 daily checks -> reset streak
      installedVerifiedAt = 0;
      checkedDays = [];
      status = "uninstalled";
    } else if (status !== "uninstalled") {
      status = "not_installed";
    }
  } else if (!installedVerifiedAt && (entry.awayDurationMs || 0) >= INSTALL_VERIFY_WAIT_MS && (nowMs - entry.startedAt) >= INSTALL_VERIFY_WAIT_MS) {
    installedVerifiedAt = entry.returnedAt || nowMs;
    if (!checkedDays.includes(todayKey)) {
      checkedDays = [...checkedDays, todayKey].sort();
    }
  }

  let keptMs = 0;
  let daysKept = checkedDays.length;
  let remainingMs = requiredKeepMs;
  const isDaysComplete = keepDaysRequired <= 0 ? installedVerifiedAt > 0 : daysKept >= keepDaysRequired;

  if (installedVerifiedAt > 0) {
    keptMs = Math.max(0, nowMs - installedVerifiedAt);
    daysKept = keepDaysRequired > 0 ? Math.min(keepDaysRequired, checkedDays.length) : 0;
    const remainingDays = keepDaysRequired > 0 ? Math.max(0, keepDaysRequired - daysKept) : 0;
    remainingMs = remainingDays * INSTALL_DAY_MS;
    status = isDaysComplete ? "ready" : "keeping";
  }

  return {
    ...entry,
    installedVerifiedAt,
    lastVerifiedAt: nativeStatus.installed ? nowMs : entry.lastVerifiedAt || 0,
    nativeVerified,
    nativeInstalled,
    checkedDays,
    lastCheckDay: checkedDays[checkedDays.length - 1] || "",
    daysKept,
    keepDaysRequired,
    keptMs,
    remainingMs,
    status,
  };
};

/**
 * Re-checks ALL active tasks against native Android PackageManager (both unstarted and started)
 * so already-installed apps are immediately detected and daily check-in tracking stays live.
 */
export const syncInstallTasksProgress = async (tasks = [], claimedIds = [], nowMs = Date.now()) => {
  const map = await getStartedInstallTasksMap();
  const next = { ...map };
  let changed = false;

  for (const task of tasks) {
    if (!task?.id || claimedIds.includes(task.id)) continue;
    const resolvedPkg = task.packageName || extractPackageNameFromUrl(task.installUrl);
    const nativeStatus = await checkNativeAppInstalled(resolvedPkg);

    let entry = normalizeStartedEntry(map[task.id]);
    if (!entry || !entry.startedAt) {
      if (!nativeStatus.installed) continue;
      entry = {
        startedAt: nowMs,
        awayDurationMs: 0,
        returnedAt: 0,
        installedVerifiedAt: 0,
        lastVerifiedAt: nowMs,
        nativeVerified: true,
        nativeInstalled: true,
        checkedDays: [],
        lastCheckDay: "",
        daysKept: 0,
        status: "keeping",
      };
    }

    const updated = evaluateTaskProgress({ task, entry, nativeStatus, nowMs });
    if (!updated) continue;

    const prevStatus = entry.status;
    const prevDays = entry.daysKept || 0;
    const prevVerifiedAt = entry.installedVerifiedAt || 0;
    const prevInstalledFlag = Boolean(entry.nativeInstalled);
    const prevLastCheck = entry.lastCheckDay || "";
    if (
      !map[task.id] ||
      updated.status !== prevStatus ||
      updated.daysKept !== prevDays ||
      updated.installedVerifiedAt !== prevVerifiedAt ||
      updated.nativeInstalled !== prevInstalledFlag ||
      updated.lastCheckDay !== prevLastCheck
    ) {
      next[task.id] = updated;
      changed = true;
      syncRemoteInstallTracking(task.id, {
        appName: task.appName || "App Task",
        packageName: resolvedPkg,
        rewardCoins: parseInt(task.rewardCoins, 10) || 0,
        keepDaysRequired: updated.keepDaysRequired,
        daysKept: updated.daysKept,
        checkedDays: updated.checkedDays,
        lastCheckDay: updated.lastCheckDay,
        installedVerifiedAt: updated.installedVerifiedAt,
        lastVerifiedAt: nowMs,
        nativeVerified: updated.nativeVerified,
        appStillInstalled: updated.installedVerifiedAt > 0,
        status: updated.status,
      });
    }
  }

  if (changed) {
    await AsyncStorage.setItem(STARTED_INSTALL_TASKS_KEY, JSON.stringify(next)).catch(() => {});
  }
  return next;
};

/**
 * Verifies real app-install + 7-day retention tracking signals before crediting wallet coins.
 */
export const claimInstallAppTaskReward = async (task, nowMs = Date.now()) => {
  if (!task || !task.id || task.enabled === false) {
    return { rewarded: false, reason: "disabled", message: "This app task is currently paused by Admin." };
  }

  const reward = parseInt(task.rewardCoins, 10) || 0;
  if (reward <= 0) {
    return { rewarded: false, reason: "zero_reward", message: "Task reward is 0 coins." };
  }

  const claimed = await getClaimedInstallTaskIds();
  if (claimed.includes(task.id)) {
    return { rewarded: false, reason: "already_claimed", message: "You already claimed the reward for this app." };
  }

  const resolvedPkg = task.packageName || extractPackageNameFromUrl(task.installUrl);
  const nativeStatus = await checkNativeAppInstalled(resolvedPkg);

  const startedMap = await getStartedInstallTasksMap();
  let entry = normalizeStartedEntry(startedMap[task.id]);
  if (!entry || !entry.startedAt) {
    if (nativeStatus.installed) {
      entry = {
        startedAt: nowMs,
        awayDurationMs: 0,
        returnedAt: 0,
        installedVerifiedAt: 0,
        lastVerifiedAt: nowMs,
        nativeVerified: true,
        nativeInstalled: true,
        daysKept: 0,
        status: "keeping",
      };
    } else {
      return {
        rewarded: false,
        reason: "not_started",
        message: `${task.appName} is not installed on this device yet. Tap 'Install App' to install it from Play Store.`,
      };
    }
  }

  const user = await getCurrentUserSafe();
  if (!user) {
    return { rewarded: false, reason: "no_user", message: "Please sign in to claim task coins." };
  }

  // Sync with Firebase remote record so clearing app cache cannot bypass claim or 7-day timer
  let remoteVal = null;
  try {
    const [userSnap, trackingSnap] = await Promise.all([
      database().ref(`/users/${user.id}/installTasks/${task.id}`).once("value").catch(() => null),
      database().ref(`${INSTALL_TRACKING_PATH}/${user.id}/${task.id}`).once("value").catch(() => null),
    ]);
    const userVal = userSnap?.exists?.() ? userSnap.val() : null;
    const trkVal = trackingSnap?.exists?.() ? trackingSnap.val() : null;
    remoteVal = userVal || trkVal;
    if (userVal?.status === "claimed" || trkVal?.status === "claimed") {
      const nextClaimed = Array.from(new Set([...claimed, task.id]));
      await AsyncStorage.setItem(CLAIMED_INSTALL_TASKS_KEY, JSON.stringify(nextClaimed)).catch(() => {});
      return { rewarded: false, reason: "already_claimed", message: "Reward already claimed for this account." };
    }
  } catch (_) {}

  const mergedCheckedDays = normalizeCheckedDays([
    ...(entry.checkedDays || []),
    ...((remoteVal?.status !== "uninstalled" && Array.isArray(remoteVal?.checkedDays)) ? remoteVal.checkedDays : []),
  ]);

  const mergedEntry = {
    ...entry,
    installedVerifiedAt:
      entry.installedVerifiedAt > 0
        ? entry.installedVerifiedAt
        : Number(remoteVal?.installedVerifiedAt || 0),
    nativeVerified: entry.nativeVerified || Boolean(remoteVal?.nativeVerified),
    checkedDays: mergedCheckedDays,
  };

  const progress = evaluateTaskProgress({ task, entry: mergedEntry, nativeStatus, nowMs });
  const nextMap = { ...startedMap, [task.id]: progress };
  await AsyncStorage.setItem(STARTED_INSTALL_TASKS_KEY, JSON.stringify(nextMap)).catch(() => {});

  await syncRemoteInstallTracking(task.id, {
    appName: task.appName || "App Task",
    packageName: resolvedPkg,
    installUrl: task.installUrl || "",
    rewardCoins: reward,
    keepDaysRequired: progress.keepDaysRequired,
    daysKept: progress.daysKept,
    checkedDays: progress.checkedDays,
    lastCheckDay: progress.lastCheckDay,
    installedVerifiedAt: progress.installedVerifiedAt,
    lastVerifiedAt: nowMs,
    nativeVerified: progress.nativeVerified,
    appStillInstalled: progress.installedVerifiedAt > 0,
    awayDurationMs: progress.awayDurationMs,
    status: progress.status,
  });

  if (progress.status === "uninstalled") {
    return {
      rewarded: false,
      reason: "uninstalled",
      progressMap: nextMap,
      message: `${task.appName} was uninstalled! Daily check-in streak reset. Please reinstall and complete ${progress.keepDaysRequired} daily checks to earn +${reward} coins.`,
    };
  }

  if (progress.installedVerifiedAt <= 0) {
    if (resolvedPkg && (KNOWN_TRACKED_PACKAGES.has(resolvedPkg) || nativeStatus.checked)) {
      return {
        rewarded: false,
        reason: "not_installed_on_device",
        progressMap: nextMap,
        message: `${task.appName} (${resolvedPkg}) is not installed on this device yet. Install it from Google Play Store first.`,
      };
    }

    const elapsedTotal = nowMs - entry.startedAt;
    const trackedAway = entry.awayDurationMs || 0;
    const remainingSecs = Math.max(1, Math.ceil((INSTALL_VERIFY_WAIT_MS - Math.min(trackedAway, elapsedTotal)) / 1000));
    return {
      rewarded: false,
      reason: "wait",
      progressMap: nextMap,
      message:
        trackedAway === 0
          ? "No Play Store switch tracked yet. Tap 'Install App', install the app, then return here."
          : `Keep installing & opening ${task.appName} (${remainingSecs}s more tracking needed).`,
    };
  }

  const todayKey = getLocalDayKey(nowMs);
  const alreadyCheckedBefore = mergedEntry.checkedDays.includes(todayKey);

  if (progress.keepDaysRequired > 0 && progress.daysKept < progress.keepDaysRequired) {
    const remainingDays = Math.max(1, progress.keepDaysRequired - progress.daysKept);
    if (!alreadyCheckedBefore) {
      try {
        const { recordUserActivity } = require("./userActivityService");
        recordUserActivity(
          "INSTALL_CHECKIN",
          `Daily Check-In: ${task.appName}`,
          `Day ${progress.daysKept}/${progress.keepDaysRequired} verified`,
          { screen: "InstallApps" }
        );
      } catch {}
    }
    return {
      rewarded: false,
      checked: true,
      checkedNow: !alreadyCheckedBefore,
      reason: "keep_days",
      daysKept: progress.daysKept,
      keepDaysRequired: progress.keepDaysRequired,
      remainingDays,
      progressMap: nextMap,
      message: alreadyCheckedBefore
        ? `${task.appName} is Installed ✓\n\nToday (Day ${progress.daysKept}/${progress.keepDaysRequired}) is already checked! Keep it installed and open Daily Check tomorrow (${remainingDays} ${remainingDays === 1 ? "day" : "days"} left for +${reward} coins).`
        : `${task.appName} Day ${progress.daysKept}/${progress.keepDaysRequired} Checked ✓!\n\nKeep the app installed and come back tomorrow (${remainingDays} ${remainingDays === 1 ? "day" : "days"} remaining to unlock +${reward} coins).`,
    };
  }

  const reasonText = `App Install Task (${progress.keepDaysRequired}d Daily Check): ${task.appName} (+${reward} Coins)`;
  const rewardRes = await atomicRewardCoins(reward, reasonText);
  if (!rewardRes.success) {
    return { rewarded: false, reason: "error", message: rewardRes.error || "Could not credit coins right now." };
  }

  const parsedRpcBal = parseFloat(rewardRes.newBalance);
  const newBalance = Number.isFinite(parsedRpcBal) ? parsedRpcBal : reward;

  try {
    await database().ref(`/wallets/${user.id}`).update({
      balance: newBalance,
      lastUpdated: Date.now(),
    });
  } catch (fbErr) {
    console.warn("Install task Firebase wallet sync note:", fbErr?.message || fbErr);
  }

  if (!rewardRes.txLogged) {
    try {
      await supabase.from("wallet_transactions").insert([{
        user_id: user.id,
        transaction_type: `App Install Task (+${reward})`,
        amount: reward,
        balance_after: newBalance,
        description: reasonText,
      }]);
    } catch (_) {}
  }

  await syncRemoteInstallTracking(task.id, {
    appName: task.appName || "App Task",
    packageName: resolvedPkg,
    installUrl: task.installUrl || "",
    rewardCoins: reward,
    keepDaysRequired: progress.keepDaysRequired,
    daysKept: progress.daysKept,
    installedVerifiedAt: progress.installedVerifiedAt,
    claimedAt: nowMs,
    awayDurationMs: progress.awayDurationMs,
    nativeVerified: progress.nativeVerified,
    appStillInstalled: true,
    verifiedInstalled: progress.nativeVerified || nativeStatus.installed,
    status: "claimed",
  });

  const nextClaimed = Array.from(new Set([...claimed, task.id]));
  await AsyncStorage.setItem(CLAIMED_INSTALL_TASKS_KEY, JSON.stringify(nextClaimed)).catch(() => {});

  return {
    rewarded: true,
    coinsAdded: reward,
    newBalance,
    claimedIds: nextClaimed,
    progressMap: nextMap,
    verifiedInstalled: progress.nativeVerified || nativeStatus.installed,
  };
};

export const getInstallTrackingLogs = async () => {
  try {
    const mergedMap = new Map();

    const [usersSnap, trackingSnap] = await Promise.all([
      database().ref("/users").once("value").catch(() => null),
      database().ref(INSTALL_TRACKING_PATH).once("value").catch(() => null),
    ]);

    if (usersSnap?.exists?.()) {
      const allUsers = usersSnap.val() || {};
      Object.keys(allUsers).forEach((uid) => {
        const u = allUsers[uid];
        const tasks = u?.installTasks;
        if (!tasks || typeof tasks !== "object") return;
        Object.keys(tasks).forEach((taskId) => {
          const entry = tasks[taskId];
          if (entry && typeof entry === "object") {
            const key = `${uid}_${taskId}`;
            mergedMap.set(key, {
              id: key,
              userId: uid,
              userName: entry.userName || u.name || u.display_name || u.email || "User",
              taskId,
              ...entry,
            });
          }
        });
      });
    }

    if (trackingSnap?.exists?.()) {
      const usersMap = trackingSnap.val() || {};
      Object.keys(usersMap).forEach((uid) => {
        const userTasks = usersMap[uid];
        if (!userTasks || typeof userTasks !== "object") return;
        Object.keys(userTasks).forEach((taskId) => {
          const entry = userTasks[taskId];
          if (entry && typeof entry === "object") {
            const key = `${uid}_${taskId}`;
            const prev = mergedMap.get(key);
            if (!prev || (entry.updatedAt || 0) >= (prev.updatedAt || 0)) {
              mergedMap.set(key, { id: key, userId: uid, taskId, ...entry });
            }
          }
        });
      });
    }

    const logs = Array.from(mergedMap.values());
    logs.sort((a, b) => (b.updatedAt || b.claimedAt || b.startedAt || 0) - (a.updatedAt || a.claimedAt || a.startedAt || 0));
    return logs;
  } catch (_) {
    return [];
  }
};
