import { supabase } from '../config/supabase';
import {
  bindDeviceToPhone,
} from '../security/devicePhoneGuard';
import { flushScreenTime } from './screenTimeService';
import { unregisterUserPushToken } from './pushNotificationService';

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
    console.log("📨 Requesting OTP for:", email);
    const { error } = await supabase.auth.signInWithOtp({
      email: email,
      options: {
        shouldCreateUser: true,
      }
    });
    if (error) {
       console.log("❌ Supabase OTP Error:", error.message);
       throw error;
    }
    console.log("✅ OTP Request Success (Check Email)");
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
    console.log("📨 Requesting Phone OTP for:", phone);
    const { error } = await supabase.auth.signInWithOtp({
      phone: phone,
      options: {
        shouldCreateUser: true,
      }
    });
    if (error) {
       console.log("❌ Supabase Phone OTP Error:", error.message);
       throw error;
    }
    console.log("✅ Phone OTP Request Success");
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
 * Phone login/signup requires genuine server-side SMS OTP via verifyOtpForPhone.
 * Deterministic password derivation and client OTP bypass removed (Finding 3).
 */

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

    // Do not recreate or overwrite an account that admin marked deleted
    try {
      const database = require("@react-native-firebase/database").default;
      const existingSnap = await database().ref(`/users/${user.id}`).once("value");
      if (existingSnap.exists() && existingSnap.val()?.deleted === true) {
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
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
              latitude: json.latitude,
              longitude: json.longitude,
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
                  latitude: json2.latitude,
                  longitude: json2.longitude,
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

    const deviceInfo = {
      ipAddress: ipData.ip || "Unknown",
      latitude: ipData.latitude || 0,
      longitude: ipData.longitude || 0,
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
 * Server-Verified Admin Authorization Check (Finding 2)
 * Relies strictly on verified Supabase Auth JWT app_metadata or RLS-protected profiles.is_admin.
 * Never trusts client-bundled .env credentials, AsyncStorage caches, or editable user_metadata.
 */
export const isCurrentUserAdmin = async () => {
  try {
    const { data: { user } } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    let authUser = user;
    if (!authUser) {
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      authUser = sessionData?.session?.user || null;
    }
    if (!authUser?.id) {
      return false;
    }

    if (authUser.app_metadata?.role === "admin" || authUser.app_metadata?.is_admin === true) {
      return true;
    }

    const { data: prof } = await supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", authUser.id)
      .maybeSingle();

    return prof?.is_admin === true;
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
    const { data: rpcData, error: rpcErr } = await supabase.rpc('reward_user_coins', {
      p_amount: safeAmount,
      p_reason: String(reason || 'Reward').slice(0, 140),
    });

    if (rpcErr || !rpcData?.success) {
      throw new Error(rpcErr?.message || 'Server reward verification failed.');
    }

    return { success: true, newBalance: rpcData.new_balance, txLogged: true };
  } catch (e) {
    console.log("atomicRewardCoins error:", e?.message || e);
    return { success: false, error: e?.message || 'Reward failed' };
  }
};

/**
 * Atomic Server-Side Quiz Penalty (Finding 6)
 * Deducts wrong-answer penalty strictly via server-side RPC (capped at 10 coins).
 */
export const atomicQuizPenalty = async (amount, reason) => {
  try {
    const safePenalty = Math.min(Math.max(1, parseInt(amount, 10) || 1), 10);
    const { data: rpcData, error: rpcErr } = await supabase.rpc('apply_quiz_penalty', {
      p_amount: safePenalty,
      p_reason: String(reason || 'Quiz Penalty').slice(0, 140),
    });

    if (rpcErr || !rpcData?.success) {
      throw new Error(rpcErr?.message || 'Server penalty deduction failed.');
    }

    return { success: true, newBalance: rpcData.new_balance, txLogged: true };
  } catch (e) {
    console.log("atomicQuizPenalty error:", e?.message || e);
    return { success: false, error: e?.message || 'Penalty sync failed' };
  }
};

/**
 * Atomic Server-Side Withdrawal (Finding 6)
 * Executes strictly via row-locked server-side Supabase RPC (no client balance fallback).
 */
export const atomicProcessWithdrawal = async (amount, description, metadata) => {
  try {
    const { data: { user } } = await supabase.auth.getUser();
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

    if (rpcErr || !rpcData?.success) {
      throw new Error(rpcErr?.message || 'Withdrawal verification failed.');
    }

    return {
      success: true,
      transactionId: rpcData.transaction_id,
      newBalance: rpcData.new_balance,
    };
  } catch (e) {
    console.log("atomicProcessWithdrawal error:", e?.message || e);
    return { success: false, error: e?.message || 'Withdrawal failed' };
  }
};

/**
 * Admin Server-Side Balance Adjustment (Finding 6)
 * Executes only when caller holds server-verified Admin privilege inside Supabase.
 */
export const atomicAdminAdjustCoins = async (targetUserId, newBalance, reason = 'Admin Coin Adjustment') => {
  try {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('admin_adjust_user_balance', {
      p_target_user_id: targetUserId,
      p_new_balance: Math.max(0, parseInt(newBalance, 10) || 0),
      p_reason: String(reason || 'Admin Adjustment').slice(0, 140),
    });

    if (rpcErr || !rpcData?.success) {
      throw new Error(rpcErr?.message || 'Admin balance adjustment rejected by server.');
    }

    return { success: true, newBalance: rpcData.new_balance };
  } catch (e) {
    console.log("atomicAdminAdjustCoins error:", e?.message || e);
    return { success: false, error: e?.message || 'Admin adjustment failed' };
  }
};
