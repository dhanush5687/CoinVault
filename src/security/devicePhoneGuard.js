import EncryptedStorage from "react-native-encrypted-storage";
import DeviceInfo from "react-native-device-info";
import { isAdminPhone } from "../config/adminConfig";

const BOUND_PHONE_KEY = "BOUND_DEVICE_PHONE";
const SECURITY_STATE_KEY = "DEVICE_LOGIN_SECURITY";
const MAX_MULTI_NUMBER_TRIES = 3;
const MAX_FAILED_OTP_TRIES = 5;
const BLOCK_DURATION_MS = 24 * 60 * 60 * 1000;

export const normalizePhone10 = (rawPhone) => {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
};

const getValidBound10 = (candidate) => {
  const normalized = normalizePhone10(candidate);
  if (!normalized || isAdminPhone(normalized)) {
    return "";
  }
  return normalized;
};

const readLocalSecurityState = async () => {
  try {
    const raw = await EncryptedStorage.getItem(SECURITY_STATE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const writeLocalSecurityState = async (state) => {
  try {
    await EncryptedStorage.setItem(SECURITY_STATE_KEY, JSON.stringify(state));
  } catch {}
};

const syncDeviceSecurityToFirebase = async (devId, fields) => {
  if (!devId) return;
  try {
    const database = require("@react-native-firebase/database").default;
    await database().ref(`/users/${devId}`).update({
      uid: devId,
      isDeviceGuard: true,
      guardDeviceId: devId,
      lastActive: new Date().toISOString(),
      ...fields,
    });
  } catch (err) {
    console.warn("Device security sync note:", err.message);
  }
};

/**
 * Loads the persisted device-to-phone lock and block state from EncryptedStorage + Firebase.
 */
export const getDevicePhoneState = async () => {
  const devId = await DeviceInfo.getUniqueId().catch(() => "");
  let localBound10 = "";
  try {
    localBound10 = getValidBound10(await EncryptedStorage.getItem(BOUND_PHONE_KEY));
  } catch {}

  const localSec = await readLocalSecurityState();
  let fbData = null;

  if (devId) {
    try {
      const database = require("@react-native-firebase/database").default;
      const snap = await database().ref(`/users/${devId}`).once("value");
      if (snap.exists()) {
        fbData = snap.val();
      }
    } catch {}
  }

  const fbBound10 =
    getValidBound10(fbData?.boundMobile) || getValidBound10(fbData?.mobile);
  const boundPhone = fbBound10 || localBound10;
  const attempts = Math.max(
    parseInt(localSec.attempts || 0, 10) || 0,
    parseInt(fbData?.phoneMultipleTryCount || 0, 10) || 0
  );
  const blockedUntil = Math.max(
    parseInt(localSec.blockedUntil || 0, 10) || 0,
    parseInt(fbData?.phoneLoginBlockedUntil || 0, 10) || 0
  );
  const isBlocked = Boolean(
    fbData?.phoneLoginBlocked === true || (blockedUntil > 0 && blockedUntil > Date.now())
  );

  return {
    devId,
    boundPhone,
    attempts,
    blockedUntil,
    isBlocked,
  };
};

const persistBlockOrAttempt = async (state, nextAttempts, shouldBlock, reason, attemptedPhone10) => {
  const blockedUntil = shouldBlock ? Date.now() + BLOCK_DURATION_MS : state.blockedUntil || 0;
  const nextLocal = {
    attempts: nextAttempts,
    blockedUntil,
    lastTriedAt: Date.now(),
    lastTriedPhone: attemptedPhone10 || "",
  };
  await writeLocalSecurityState(nextLocal);

  await syncDeviceSecurityToFirebase(state.devId, {
    phoneMultipleTryCount: nextAttempts,
    phoneLoginBlocked: Boolean(shouldBlock || state.isBlocked),
    phoneLoginBlockedUntil: blockedUntil,
    lastAttemptMobile: attemptedPhone10 || "",
    lastBlockedReason: shouldBlock ? reason : undefined,
  });
};

/**
 * Enforces one-phone-number-per-device and blocks repeated attempts across different numbers.
 */
export const checkDevicePhoneLoginAllowed = async (rawPhone) => {
  if (isAdminPhone(rawPhone)) {
    return { allowed: true, isAdmin: true };
  }

  const requested10 = normalizePhone10(rawPhone);
  if (!requested10) {
    return {
      allowed: false,
      blocked: false,
      error: "Please enter a valid 10-digit phone number.",
    };
  }

  const state = await getDevicePhoneState();

  if (state.isBlocked) {
    return {
      allowed: false,
      blocked: true,
      error:
        "🚫 Device Blocked\n\nToo many login attempts with multiple numbers detected on this device. Please contact Admin Support.",
    };
  }

  if (state.boundPhone && state.boundPhone !== requested10) {
    const nextAttempts = state.attempts + 1;
    const shouldBlock = nextAttempts >= MAX_MULTI_NUMBER_TRIES;
    await persistBlockOrAttempt(
      state,
      nextAttempts,
      shouldBlock,
      `Tried switching from ******${state.boundPhone.slice(-4)} to ******${requested10.slice(-4)}`,
      requested10
    );

    if (shouldBlock) {
      return {
        allowed: false,
        blocked: true,
        error:
          "🚫 Device Blocked\n\nMultiple attempts to log in with different phone numbers on this device. This device has been blocked.",
      };
    }

    const remaining = MAX_MULTI_NUMBER_TRIES - nextAttempts;
    return {
      allowed: false,
      blocked: false,
      error: `⚠️ One Number Per Device\n\nThis device is already registered with ******${state.boundPhone.slice(-4)}. You can only log in with one number on this device.\n(${remaining} attempt${remaining === 1 ? "" : "s"} left before block)`,
    };
  }

  return {
    allowed: true,
    blocked: false,
    devId: state.devId,
    boundPhone: state.boundPhone,
  };
};

/**
 * Records a failed OTP/login attempt on the device and blocks the device after repeated tries.
 */
export const recordFailedPhoneAttempt = async (rawPhone, reason = "Repeated failed OTP attempts") => {
  if (isAdminPhone(rawPhone)) {
    return { blocked: false };
  }
  const requested10 = normalizePhone10(rawPhone);
  const state = await getDevicePhoneState();
  const nextAttempts = state.attempts + 1;
  const shouldBlock = nextAttempts >= MAX_FAILED_OTP_TRIES;

  await persistBlockOrAttempt(state, nextAttempts, shouldBlock, reason, requested10);

  return {
    blocked: shouldBlock,
    attempts: nextAttempts,
    remaining: Math.max(0, MAX_FAILED_OTP_TRIES - nextAttempts),
  };
};

/**
 * Binds the current device to the verified phone number and clears attempt counters.
 */
export const bindDeviceToPhone = async (userId, rawPhone) => {
  if (isAdminPhone(rawPhone)) return;
  const phone10 = normalizePhone10(rawPhone);
  if (!phone10) return;

  try {
    await EncryptedStorage.setItem(BOUND_PHONE_KEY, phone10);
  } catch {}
  await writeLocalSecurityState({ attempts: 0, blockedUntil: 0 });

  const devId = await DeviceInfo.getUniqueId().catch(() => "");
  if (devId) {
    await syncDeviceSecurityToFirebase(devId, {
      linkedUuid: userId || undefined,
      boundMobile: phone10,
      phoneMultipleTryCount: 0,
      phoneLoginBlocked: false,
      phoneLoginBlockedUntil: 0,
    });
  }
};
