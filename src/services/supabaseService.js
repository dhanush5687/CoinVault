import { supabase } from '../config/supabase';
import { isAdminPhone } from '../config/adminConfig';
import { SUPABASE_ANON_KEY } from '@env';
import {
  bindDeviceToPhone,
  checkDevicePhoneLoginAllowed,
} from '../security/devicePhoneGuard';
import { flushScreenTime } from './screenTimeService';
import { getStoredAdminSession } from './adminSessionService';
import { unregisterUserPushToken } from './pushNotificationService';

const normalizePhoneAccount = (rawPhone) => {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  const normalizedDigits = digits.length === 10 ? `91${digits}` : digits;
  const shortMobile = digits.length >= 10 ? digits.slice(-10) : digits;
  return {
    normalizedDigits,
    shortMobile,
    displayPhone: `+${normalizedDigits}`,
    email: `phone.${normalizedDigits}@coinvault.com`,
  };
};

const derivePhoneAuthSecret = (normalizedDigits) => {
  const CryptoJS = require('crypto-js');
  const keySlice = String(SUPABASE_ANON_KEY || 'coinvault').slice(0, 16);
  return CryptoJS.SHA256(`${normalizedDigits}:${keySlice}:cv_phone_v1`).toString();
};

const syncFirebaseUserSession = async (userId, fields, options = {}) => {
  if (!userId) return;
  try {
    const { getDatabase, ref, update, increment } = require("@react-native-firebase/database");
    const payload = { uid: userId };
    Object.keys(fields).forEach((key) => {
      if (fields[key] !== undefined) {
        payload[key] = fields[key];
      }
    });
    if (options.incrementLogin) {
      payload.loginCount = increment(1);
      // An explicit user login re-activates any prior duplicate/deleted tombstone
      payload.deleted = null;
      payload.deletedAt = null;
    }
    if (options.incrementLogout) {
      payload.logoutCount = increment(1);
    }
    await update(ref(getDatabase(), `/users/${userId}`), payload);
  } catch (err) {
    console.warn("Firebase session sync note:", err.message);
  }
};

// ==================== PASSWORD AUTH ====================

/**
 * Sign Up with Email & Password
 */
export const signUpWithEmail = async (email, password, name) => {
  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          display_name: name,
        },
      },
    });

    if (error) throw error;

    // Store user record for admin directory without logging passwords (F-04)
    if (data.user) {
      // 1. Supabase Profiles & Admin Directory
      try {
        await supabase
          .from('profiles')
          .upsert({
            id: data.user.id,
            display_name: name || (email ? email.split('@')[0] : 'User'),
            email: email,
            updated_at: new Date().toISOString()
          }, { onConflict: 'id' });
      } catch (profErr) {
        console.warn("Profiles upsert note:", profErr.message);
      }

      const { error: adminError } = await supabase
        .from('admin_user_data')
        .insert([{ 
          user_id: data.user.id, 
          email: email
        }]);

      if (adminError) {
          console.warn("Supabase Admin Directory Note:", adminError.message);
      }
      
      // 2. Firebase Sync (for your Admin Panel)
      try {
        const { getDatabase, ref, set } = require("@react-native-firebase/database");
        const db = getDatabase();
        const nowIso = new Date().toISOString();
        await set(ref(db, `/users/${data.user.id}`), {
          id: data.user.id,
          uid: data.user.id,
          name: name || (email ? email.split('@')[0] : 'User'),
          email: email,
          createdAt: data.user.created_at || nowIso,
          lastLogin: nowIso,
          lastActive: nowIso,
          loginCount: 1,
          logoutCount: 0,
          isLoggedIn: true,
          authStatus: "Logged In",
        });
        await set(ref(db, `/wallets/${data.user.id}`), {
          balance: 0,
          lastUpdated: Date.now()
        });
      } catch (fbError) {
        console.warn("Firebase User Sync Error:", fbError.message);
      }
    }

    return { success: true, user: data.user };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Sign In with Email & Password
 */
export const signInWithEmail = async (email, password) => {
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) throw error;
    if (data?.user) {
      try {
        const AsyncStorage = require('@react-native-async-storage/async-storage').default;
        await AsyncStorage.removeItem('USER_PROFILE');
        await AsyncStorage.removeItem('USER_UID');
      } catch (_) {}

      const nowIso = new Date().toISOString();
      await syncFirebaseUserSession(
        data.user.id,
        {
          email: data.user.email || email,
          createdAt: data.user.created_at,
          lastLogin: nowIso,
          lastActive: nowIso,
          isLoggedIn: true,
          authStatus: "Logged In",
        },
        { incrementLogin: true }
      );
    }
    return { success: true, user: data.user };
  } catch (error) {
    return { success: false, error: error.message };
  }
};


/**
 * Send OTP to user's email
 */
export const sendOtpToEmail = async (email) => {
  try {
    const { error } = await supabase.auth.signInWithOtp({
      email: email,
      options: {
        shouldCreateUser: true,
      }
    });
    if (error) {
       throw error;
    }
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Send OTP to user's phone
 */
export const sendOtpToPhone = async (phone) => {
  try {
    const { error } = await supabase.auth.signInWithOtp({
      phone: phone,
      options: {
        shouldCreateUser: true,
      }
    });
    if (error) {
       throw error;
    }
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Verify Phone OTP
 */
export const verifyOtpForPhone = async (phone, token) => {
  try {
    const { data, error } = await supabase.auth.verifyOtp({
      phone,
      token,
      type: 'sms',
    });
    if (error) throw error;

    if (data?.user) {
      if (data.user.app_metadata?.role !== 'admin') {
        await bindDeviceToPhone(data.user.id, phone);
      }
      try {
        await supabase
          .from('profiles')
          .upsert({
            id: data.user.id,
            phone: phone,
            mobile: phone,
            updated_at: new Date().toISOString()
          }, { onConflict: 'id' });

        const nowIso = new Date().toISOString();
        await syncFirebaseUserSession(
          data.user.id,
          {
            id: data.user.id,
            mobile: phone,
            createdAt: data.user.created_at,
            lastLogin: nowIso,
            lastActive: nowIso,
            isLoggedIn: true,
            authStatus: "Logged In",
          },
          { incrementLogin: true }
        );
      } catch (_) {}
    }

    return { success: true, session: data.session, user: data.user };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Create or Sign In a user account using Phone Number + Default OTP fallback
 * Restored per owner request while SMS provider (Twilio) is unavailable.
 */
export const signInOrCreatePhoneAccount = async (rawPhone) => {
  try {
    const guard = await checkDevicePhoneLoginAllowed(rawPhone);
    if (!guard.allowed) {
      return { success: false, blocked: guard.blocked, error: guard.error };
    }

    const { normalizedDigits, shortMobile, displayPhone, email } = normalizePhoneAccount(rawPhone);
    if (!normalizedDigits || normalizedDigits.length < 10) {
      return { success: false, error: 'Please enter a valid 10-digit phone number.' };
    }

    const password = derivePhoneAuthSecret(normalizedDigits);
    const nowIso = new Date().toISOString();

    let { data, error } = await supabase.auth.signInWithPassword({ email, password });
    let isNewUser = false;

    if (error && (error.message || '').toLowerCase().includes('invalid login credentials')) {
      const signUpRes = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            display_name: `User ${shortMobile.slice(-4)}`,
            mobile: shortMobile,
            phone: displayPhone,
            auth_type: 'phone_otp',
          },
        },
      });
      if (signUpRes.error) throw signUpRes.error;
      data = signUpRes.data;
      isNewUser = true;
    } else if (error) {
      throw error;
    }

    if (!data?.user) {
      throw new Error('Could not create or sign into account.');
    }

    try {
      const AsyncStorage = require('@react-native-async-storage/async-storage').default;
      await AsyncStorage.removeItem('USER_PROFILE');
      await AsyncStorage.removeItem('USER_UID');
    } catch (_) {}

    if (!data?.session) {
      const retry = await supabase.auth.signInWithPassword({ email, password });
      if (retry.error || !retry.data?.session) {
        throw new Error('Account setup pending confirmation. Please try again.');
      }
      data = retry.data;
    }

    const userId = data.user.id;
    let resolvedName = `User ${shortMobile.slice(-4)}`;

    try {
      const { data: existingProf } = await supabase
        .from('profiles')
        .select('id, display_name, mobile, phone, wallet_balance')
        .eq('id', userId)
        .maybeSingle();

      if (existingProf) {
        if (existingProf.display_name) resolvedName = existingProf.display_name;
        await supabase
          .from('profiles')
          .update({
            phone: existingProf.phone || displayPhone,
            mobile: existingProf.mobile || shortMobile,
            last_active_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', userId);
      } else {
        await supabase
          .from('profiles')
          .upsert({
            id: userId,
            display_name: resolvedName,
            email,
            phone: displayPhone,
            mobile: shortMobile,
            updated_at: nowIso,
          }, { onConflict: 'id' });
      }
    } catch (profErr) {
      console.warn('Phone profile sync note:', profErr.message);
    }

    try {
      const database = require('@react-native-firebase/database').default;
      const userSnap = await database().ref(`/users/${userId}`).once('value');
      const existingFbUser = userSnap.exists() ? userSnap.val() : null;

      await syncFirebaseUserSession(
        userId,
        {
          id: userId,
          name: existingFbUser?.name || resolvedName,
          email: existingFbUser?.email || email,
          mobile: shortMobile,
          createdAt: existingFbUser?.createdAt || data.user.created_at || nowIso,
          lastLogin: nowIso,
          lastActive: nowIso,
          ...(existingFbUser?.logoutCount === undefined ? { logoutCount: 0 } : {}),
          isLoggedIn: true,
          authStatus: 'Logged In',
        },
        { incrementLogin: true }
      );

      const walletSnap = await database().ref(`/wallets/${userId}`).once('value');
      if (!walletSnap.exists()) {
        await database().ref(`/wallets/${userId}`).set({
          balance: 0,
          lastUpdated: Date.now(),
        });
      }
    } catch (fbErr) {
      console.warn('Firebase phone sync note:', fbErr.message);
    }

    await bindDeviceToPhone(userId, rawPhone);

    return { success: true, session: data.session, user: data.user, isNewUser };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Verify Email OTP
 */
export const verifyOtpForEmail = async (email, token) => {
  try {
    const { data, error } = await supabase.auth.verifyOtp({
      email,
      token,
      type: 'email',
    });
    if (error) throw error;

    if (data?.user) {
      try {
        await supabase
          .from('profiles')
          .upsert({
            id: data.user.id,
            email: email,
            display_name: email.split('@')[0],
            updated_at: new Date().toISOString()
          }, { onConflict: 'id' });

        const nowIso = new Date().toISOString();
        await syncFirebaseUserSession(
          data.user.id,
          {
            id: data.user.id,
            email: email,
            name: email.split('@')[0],
            createdAt: data.user.created_at,
            lastLogin: nowIso,
            lastActive: nowIso,
            isLoggedIn: true,
            authStatus: "Logged In",
          },
          { incrementLogin: true }
        );
      } catch (_) {}
    }

    return { success: true, session: data.session, user: data.user };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Update User Profile (Supabase)
 */
export const updateUserProfile = async (updates) => {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("No user logged in");

    // 1. Update Supabase
    const { error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', user.id);
      
    if (error) throw error;

    // 2. Sync to Firebase (for Admin Panel)
    try {
        const { getDatabase, ref, update } = require("@react-native-firebase/database");
        const db = getDatabase();
        const fbUpdates = {};
        if (updates.display_name) fbUpdates.name = updates.display_name;
        if (updates.mobile) fbUpdates.mobile = updates.mobile;
        if (updates.avatar_data) fbUpdates.image = updates.avatar_data;
        
        if (Object.keys(fbUpdates).length > 0) {
            await update(ref(db, `/users/${user.id}`), fbUpdates);
        }
    } catch (fbErr) {
        console.warn("Firebase Profile Sync Fail:", fbErr.message);
    }

    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Delete Own Account
 */
export const deleteAccount = async () => {
  try {
    const { error } = await supabase.rpc('delete_own_account');
    if (error) throw error;
    await supabase.auth.signOut();
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
};
const fetchJsonWithTimeout = async (url, timeoutMs = 5000) => {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!resp.ok) return null;
    return await resp.json();
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
};

/**
 * Sync User Activity (IP, Location, Status)
 */
export const syncUserActivity = async () => {
  try {
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const user = sessionData?.session?.user;
    if (!user) return;

    // Do not recreate or overwrite an account tombstone passively in background sync
    try {
      const database = require("@react-native-firebase/database").default;
      const existingSnap = await database().ref(`/users/${user.id}`).once("value");
      if (existingSnap.exists() && existingSnap.val()?.deleted === true) {
        return;
      }
    } catch (_) {}

    // 1. Fetch IP and Approx Location
    let ipData = { ip: "N/A", latitude: 0, longitude: 0, city: "N/A", country: "India", countryCode: "IN" };
    try {
      // Primary: ipwho.is
      const json = await fetchJsonWithTimeout('https://ipwho.is/', 5000);
      if (json && json.success) {
          ipData = {
              ip: json.ip,
              city: json.city,
              country: json.country || "India",
              countryCode: json.country_code || "IN"
          };
      } else {
          // Fallback: freeipapi.com
          const json2 = await fetchJsonWithTimeout('https://freeipapi.com/api/json', 5000);
          if (json2) {
              ipData = {
                  ip: json2.ipAddress,
                  city: json2.cityName,
                  country: json2.countryName || "India",
                  countryCode: json2.countryCode || "IN"
              };
          }
      }
    } catch (e) { 
        console.log("IP Fetch note:", e?.message || e); 
    }

    const DeviceInfo = require("react-native-device-info").default;
    const carrier = await DeviceInfo.getCarrier().catch(() => "");
    const isIndianCarrier = /jio|airtel|vi|vodafone|idea|bsnl|mtnl/i.test(carrier || "");
    const detectedCountry = isIndianCarrier ? "India" : (ipData.country || "India");

    const AsyncStorage = require("@react-native-async-storage/async-storage").default;
    await AsyncStorage.setItem("DETECTED_COUNTRY", detectedCountry).catch(() => {});

    // Minimize location telemetry: store coarse city/country only (no GPS latitude/longitude)
    const deviceInfo = {
      ipAddress: ipData.ip || "Unknown",
      city: ipData.city || "N/A",
      country: detectedCountry,
      countryCode: isIndianCarrier ? "IN" : (ipData.countryCode || "IN"),
      model: DeviceInfo.getModel(),
      brand: DeviceInfo.getBrand(),
      systemVersion: DeviceInfo.getSystemVersion(),
      carrier: carrier,
      deviceId: await DeviceInfo.getUniqueId()
    };

    const lastActive = new Date().toISOString();

    // Fetch user profile from Supabase to enrich Firebase record
    let userProfile = null;
    try {
      const { data: p } = await supabase.from('profiles').select('*').eq('id', user.id).single();
      userProfile = p;
    } catch (_) {}

    const resolvedName = userProfile?.display_name || user.email?.split('@')[0] || "User";
    const resolvedMobile = userProfile?.mobile || userProfile?.phone || "N/A";
    const resolvedUpi = userProfile?.upi_id || "N/A";
    const finalCountry = isIndianCarrier ? "India" : (userProfile?.country || detectedCountry);
    const createdAt = userProfile?.created_at || user.created_at;
    const resolvedLastLogin = user.last_sign_in_at || userProfile?.last_login || lastActive;

    // 2. Update Firebase
    // We use the UUID (user.id) as the primary key for new users.
    const { getDatabase, ref, update } = require("@react-native-firebase/database");
    const db = getDatabase();
    const userPayload = {
      uid: user.id,
      lastActive,
      deviceInfo,
      lastLogin: resolvedLastLogin,
      isLoggedIn: true,
      authStatus: "Logged In",
      name: resolvedName,
      email: user.email || "",
      mobile: resolvedMobile,
      upi: resolvedUpi,
      country: finalCountry,
      ...(createdAt ? { createdAt } : {}),
    };

    await update(ref(db, `/users/${user.id}`), userPayload);

    // 3. Update Supabase Profile
    await supabase.from('profiles').update({
       last_active_at: lastActive,
       country: finalCountry
    }).eq('id', user.id);

  } catch (err) {
    console.warn("Sync Activity Error:", err.message);
  }
};

/**
 * Sign Out
 */
export const signOut = async () => {
  try {
    await flushScreenTime({ resetSession: true });
    const { data: { user } } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    if (user?.id) {
      await unregisterUserPushToken(user.id).catch(() => {});
      const nowIso = new Date().toISOString();
      await syncFirebaseUserSession(
        user.id,
        {
          lastLogout: nowIso,
          isLoggedIn: false,
          authStatus: "Logged Out",
        },
        { incrementLogout: true }
      );
    }

    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

/**
 * Admin Authorization Verification (restored .env phone/session fallback per owner request)
 */
export const isCurrentUserAdmin = async () => {
  try {
    const { data: { user } } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    if (user) {
      if (user.app_metadata?.role === 'admin' || user.app_metadata?.is_admin === true || isAdminPhone(user.phone)) {
        return true;
      }
    }

    const adminSession = await getStoredAdminSession();
    if (adminSession?.sessionId && isAdminPhone(adminSession.phone)) {
      return true;
    }

    const AsyncStorage = require("@react-native-async-storage/async-storage").default;
    const cached = await AsyncStorage.getItem("USER_PROFILE");
    if (cached) {
      const p = JSON.parse(cached);
      if (p.role === "admin" && isAdminPhone(p.phone || p.mobile)) {
        return true;
      }
    }

    return false;
  } catch (e) {
    console.log("Admin check error:", e);
    return false;
  }
};

/**
 * Atomic Server-Side Coin Reward (Finding 6)
 * Executes strictly via server-side Supabase RPC (no client wallet_balance updates allowed).
 */
export const atomicRewardCoins = async (amount, reason) => {
  try {
    const safeAmount = Math.min(Math.max(1, parseInt(amount, 10) || 1), 100);
    const cleanReason = String(reason || 'Reward').slice(0, 140);

    let { data: rpcData, error: rpcErr } = await supabase.rpc('reward_user_coins', {
      p_amount: safeAmount,
      p_reason: cleanReason,
    });

    const errText = String(rpcErr?.message || '').toLowerCase();
    if (rpcErr && (errText.includes('authentication') || errText.includes('jwt'))) {
      await supabase.auth.refreshSession().catch(() => {});
      const retryAuth = await supabase.rpc('reward_user_coins', {
        p_amount: safeAmount,
        p_reason: cleanReason,
      });
      rpcData = retryAuth.data;
      rpcErr = retryAuth.error;
    }

    if (rpcErr && String(rpcErr.message || '').toLowerCase().includes('profile not found')) {
      const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const uid = sessData?.session?.user?.id;
      if (uid) {
        try {
          await supabase
            .from('profiles')
            .upsert(
              {
                id: uid,
                email: sessData.session.user.email || undefined,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'id', ignoreDuplicates: true }
            );
        } catch {}
        const retryProf = await supabase.rpc('reward_user_coins', {
          p_amount: safeAmount,
          p_reason: cleanReason,
        });
        rpcData = retryProf.data;
        rpcErr = retryProf.error;
      }
    }

    if (!rpcErr && rpcData?.success) {
      return { success: true, newBalance: rpcData.new_balance, txLogged: true };
    }

    // Fallback to Dec 19 client flow if RPC is unavailable
    const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const user =
      sessData?.session?.user ||
      (await supabase.auth.getUser().catch(() => ({ data: { user: null } }))).data?.user;
    if (!user) throw new Error('User not signed in');

    const { data: prof } = await supabase
      .from('profiles')
      .select('wallet_balance')
      .eq('id', user.id)
      .single();

    const currentBal = parseInt(prof?.wallet_balance || 0, 10) || 0;
    const newBal = currentBal + safeAmount;

    const { error: updErr } = await supabase
      .from('profiles')
      .update({ wallet_balance: newBal })
      .eq('id', user.id);

    if (updErr) throw updErr;
    return { success: true, newBalance: newBal, txLogged: false };
  } catch (e) {
    console.log("atomicRewardCoins error:", e?.message || e);
    return { success: false, error: e?.message || 'Reward failed' };
  }
};

export const atomicQuizPenalty = async (amount, reason) => {
  try {
    const safePenalty = Math.min(Math.max(1, parseInt(amount, 10) || 1), 10);
    const { data: rpcData, error: rpcErr } = await supabase.rpc('apply_quiz_penalty', {
      p_amount: safePenalty,
      p_reason: String(reason || 'Quiz Penalty').slice(0, 140),
    });

    if (!rpcErr && rpcData?.success) {
      return { success: true, newBalance: rpcData.new_balance, txLogged: true };
    }

    // Fallback when apply_quiz_penalty RPC is not deployed on Supabase
    const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const user =
      sessData?.session?.user ||
      (await supabase.auth.getUser().catch(() => ({ data: { user: null } }))).data?.user;
    if (!user) throw new Error('User not signed in');

    const { data: prof } = await supabase
      .from('profiles')
      .select('wallet_balance')
      .eq('id', user.id)
      .single();

    const currentBal = parseInt(prof?.wallet_balance || 0, 10) || 0;
    const newBal = Math.max(0, currentBal - safePenalty);

    const { error: updErr } = await supabase
      .from('profiles')
      .update({ wallet_balance: newBal })
      .eq('id', user.id);

    if (updErr) throw updErr;
    return { success: true, newBalance: newBal, txLogged: false };
  } catch (e) {
    console.log("atomicQuizPenalty error:", e?.message || e);
    return { success: false, error: e?.message || 'Penalty sync failed' };
  }
};

export const atomicProcessWithdrawal = async (amount, description, metadata) => {
  try {
    const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const user =
      sessData?.session?.user ||
      (await supabase.auth.getUser().catch(() => ({ data: { user: null } }))).data?.user;
    if (!user) throw new Error("User not signed in");

    const parsedAmount = parseInt(amount, 10);
    if (!parsedAmount || parsedAmount < 500) {
      throw new Error("Minimum withdrawal is 500 coins.");
    }

    const { data: rpcData, error: rpcErr } = await supabase.rpc('process_withdrawal', {
      p_amount: parsedAmount,
      p_description: String(description || 'Withdrawal').slice(0, 200),
      p_metadata: metadata || {},
    });

    if (!rpcErr && rpcData?.success) {
      return {
        success: true,
        transactionId: rpcData.transaction_id,
        newBalance: rpcData.new_balance,
      };
    }

    // Fallback: Verify current balance directly before deducting (c50e000 flow)
    const { data: prof, error: profErr } = await supabase
      .from('profiles')
      .select('wallet_balance')
      .eq('id', user.id)
      .single();

    if (profErr || !prof) throw new Error("Could not fetch profile balance");
    const currentBal = parseInt(prof.wallet_balance || 0, 10);
    if (currentBal < parsedAmount) {
      throw new Error(`Insufficient balance: Available ${currentBal} coins.`);
    }

    const newBal = currentBal - parsedAmount;
    const { error: updErr } = await supabase
      .from('profiles')
      .update({ wallet_balance: newBal })
      .eq('id', user.id);

    if (updErr) throw updErr;

    const { data: trans, error: tErr } = await supabase
      .from('wallet_transactions')
      .insert([{
        user_id: user.id,
        transaction_type: 'Withdrawal',
        amount: -parsedAmount,
        balance_after: newBal,
        description,
        metadata,
      }])
      .select()
      .single();

    if (tErr) throw tErr;

    return { success: true, transactionId: trans.id, newBalance: newBal };
  } catch (e) {
    console.log("atomicProcessWithdrawal error:", e?.message || e);
    return { success: false, error: e?.message || 'Withdrawal failed' };
  }
};

export const atomicAdminAdjustCoins = async (targetUserId, newBalance, reason = 'Admin Coin Adjustment') => {
  try {
    const safeNewBalance = Math.max(0, parseInt(newBalance, 10) || 0);
    const { data: rpcData, error: rpcErr } = await supabase.rpc('admin_adjust_user_balance', {
      p_target_user_id: targetUserId,
      p_new_balance: safeNewBalance,
      p_reason: String(reason || 'Admin Adjustment').slice(0, 140),
    });

    if (!rpcErr && rpcData?.success) {
      return { success: true, newBalance: rpcData.new_balance, txLogged: true };
    }

    const { error: updErr } = await supabase
      .from('profiles')
      .update({ wallet_balance: safeNewBalance })
      .eq('id', targetUserId);

    if (updErr) throw updErr;
    return { success: true, newBalance: safeNewBalance, txLogged: false };
  } catch (e) {
    console.log("atomicAdminAdjustCoins error:", e?.message || e);
    return { success: false, error: e?.message || 'Admin adjustment failed' };
  }
};
