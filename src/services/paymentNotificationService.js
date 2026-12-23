import { getDatabase, ref, query, orderByChild, equalTo, onValue } from "@react-native-firebase/database";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "../config/supabase";
import { getChatUserId } from "./chatService";
import { findLatestUnseenApprovedPayment } from "../utils/paymentRequestHelpers";

const SEEN_APPROVED_STORAGE_KEY = "SEEN_APPROVED_PAYMENT_KEYS";

const safeParseList = (raw) => {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const getSeenApprovedPaymentKeys = async () => {
  const raw = await AsyncStorage.getItem(SEEN_APPROVED_STORAGE_KEY).catch(() => null);
  return safeParseList(raw);
};

export const markApprovedPaymentSeen = async (ackKey) => {
  if (!ackKey) return;
  try {
    const existing = await getSeenApprovedPaymentKeys();
    if (existing.includes(ackKey)) return;
    const next = [...existing.slice(-49), ackKey];
    await AsyncStorage.setItem(SEEN_APPROVED_STORAGE_KEY, JSON.stringify(next));
  } catch (_) {}
};

/**
 * Subscribes in real-time to admin-approved ("Paid") withdrawal requests for the current user.
 * Combines Firebase RTDB `/withdraw_requests` listener + Supabase `wallet_transactions` fallback.
 */
export const subscribeToApprovedPayments = (onUpdate) => {
  let currentUserId = null;
  let unsubscribeFirebase = null;
  let isDisposed = false;
  let latestFbData = {};
  let latestSupabaseRows = [];

  const emit = async () => {
    if (isDisposed || typeof onUpdate !== "function") return;
    const seenAckKeys = await getSeenApprovedPaymentKeys();
    if (isDisposed) return;
    const summary = findLatestUnseenApprovedPayment({
      fbData: latestFbData,
      supabaseRows: latestSupabaseRows,
      seenAckKeys,
    });
    onUpdate(summary);
  };

  const refreshSupabaseRows = async (userId) => {
    if (!userId || isDisposed) return;
    try {
      const { data } = await supabase
        .from("wallet_transactions")
        .select("id, created_at, amount, metadata")
        .eq("user_id", userId)
        .eq("transaction_type", "Withdrawal")
        .order("created_at", { ascending: false })
        .limit(15);
      if (Array.isArray(data)) {
        latestSupabaseRows = data;
        await emit();
      }
    } catch (_) {}
  };

  const attachListener = (userId) => {
    if (!userId || isDisposed) return;
    if (currentUserId === userId && unsubscribeFirebase) {
      refreshSupabaseRows(userId);
      return;
    }

    if (unsubscribeFirebase) {
      unsubscribeFirebase();
      unsubscribeFirebase = null;
    }

    currentUserId = userId;
    refreshSupabaseRows(userId);

    try {
      const db = getDatabase();
      const withdrawQ = query(ref(db, "/withdraw_requests"), orderByChild("userId"), equalTo(userId));
      unsubscribeFirebase = onValue(
        withdrawQ,
        (snapshot) => {
          if (isDisposed) return;
          latestFbData = snapshot.exists() ? snapshot.val() || {} : {};
          emit();
        },
        () => {
          if (!isDisposed) emit();
        }
      );
    } catch (_) {
      emit();
    }
  };

  getChatUserId().then((id) => {
    if (id && !isDisposed) attachListener(id);
  });

  const { data: authSub } = supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.user?.id && !isDisposed) {
      attachListener(session.user.id);
    }
  });

  return {
    refresh: () => {
      if (currentUserId && !isDisposed) {
        refreshSupabaseRows(currentUserId);
      } else {
        emit();
      }
    },
    unsubscribe: () => {
      isDisposed = true;
      if (authSub?.subscription) {
        authSub.subscription.unsubscribe();
      }
      if (unsubscribeFirebase) {
        unsubscribeFirebase();
        unsubscribeFirebase = null;
      }
    },
  };
};
