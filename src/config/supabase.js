
import { AppState } from "react-native";
import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import EncryptedStorage from "react-native-encrypted-storage";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@env";

// 🛡️ Hardware-Backed Encrypted Session Storage Adapter (F-14)
const SecureAuthStorage = {
  getItem: async (key) => {
    try {
      const val = await EncryptedStorage.getItem(key);
      if (val !== null && val !== undefined) return val;
      return await AsyncStorage.getItem(key);
    } catch {
      return await AsyncStorage.getItem(key);
    }
  },
  setItem: async (key, value) => {
    try {
      await EncryptedStorage.setItem(key, value);
    } catch {
      await AsyncStorage.setItem(key, value);
    }
  },
  removeItem: async (key) => {
    try {
      await EncryptedStorage.removeItem(key);
    } catch {}
    await AsyncStorage.removeItem(key).catch(() => {});
  },
};

const createOfflineResponse = (message = "Network request failed (offline)") => {
  const payload = JSON.stringify({ message, error: "network_offline" });
  if (typeof global !== "undefined" && typeof global.Response === "function") {
    return new global.Response(payload, {
      status: 503,
      statusText: "Service Unavailable",
      headers: { "Content-Type": "application/json" },
    });
  }
  const fallback = {
    ok: false,
    status: 503,
    statusText: "Service Unavailable",
    headers: {
      get: (name) => (String(name).toLowerCase() === "content-type" ? "application/json" : null),
    },
    json: async () => JSON.parse(payload),
    text: async () => payload,
  };
  fallback.clone = () => fallback;
  return fallback;
};

// Wrap fetch so transient offline / DNS errors never trigger React Native console.error RedBox inside @supabase/auth-js
const safeSupabaseFetch = async (input, init = {}) => {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null;
  try {
    const fetchOptions = controller && !init.signal ? { ...init, signal: controller.signal } : init;
    return await fetch(input, fetchOptions);
  } catch (err) {
    console.warn("⚠️ Supabase offline/network warning:", err?.message || "Network unavailable");
    return createOfflineResponse(err?.message || "Network unavailable");
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  global: {
    fetch: safeSupabaseFetch,
  },
  auth: {
    storage: SecureAuthStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Handle AppState for better connection management
AppState.addEventListener("change", (state) => {
  if (state === "active") {
    supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
});

// 🔥 Handle Session Recovery Errors (Fix for "Invalid Refresh Token")
supabase.auth.onAuthStateChange(async (event, session) => {
  console.log("🔔 Supabase Auth Event:", event);
  
  // If the session refresh fails with an invalid token, clear local session without triggering offline network errors
  if (event === 'TOKEN_REFRESH_FINISHED' && !session) {
      console.log("⚠️ Refresh fail detected, cleaning up...");
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
  }
  
  if (event === 'SIGNED_OUT') {
    // Clear any local storage if needed
    console.log("🚪 User Signed Out");
  }
});
