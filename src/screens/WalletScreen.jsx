

import React, { useEffect, useState, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  RefreshControl,
  Modal,
  ScrollView,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "../config/supabase";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import AdmobBannerCard from "../components/AdmobBannerCard";
import { showAppOpenAd } from "../ads/AppOpenManager";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";
import {
  FAKE_REQUEST_REASON,
  FAKE_REQUEST_STATUS,
  isFakeRequestRecord,
  isPayPalRequest,
  resolveWithdrawalDisplayState,
} from "../utils/paymentRequestHelpers";

const COIN_RATE = 0.01;            // 1 coin = ₹0.01 INR
const USD_RATE = 0.48 / 45;        // ₹45 INR = $0.48 USD (1 INR ≈ $0.01067 USD)
const MIN_WITHDRAW_UPI = 500;      // 500 coins = ₹5 INR
const MIN_WITHDRAW_USD = 4500;     // 4,500 coins = $0.48 USD
const MAX_WITHDRAW = 10000;        // ₹100 INR / $1.07 USD

const classifyCoinSource = (typeRaw, descRaw, amountNum) => {
  const t = String(typeRaw || "").toLowerCase();
  const d = String(descRaw || "").toLowerCase();
  const amt = parseFloat(amountNum || 0) || 0;

  if (t.includes("refund") || d.includes("refund")) {
    return { key: "refund", icon: "↩️", label: "Withdrawal Refund", color: "#38bdf8" };
  }
  if (t.includes("withdraw")) {
    return { key: "withdraw", icon: "💸", label: "Withdrawal", color: "#f87171" };
  }
  if (t.includes("quiz") || d.includes("quiz")) {
    if (amt < 0 || t.includes("penalty") || d.includes("wrong") || d.includes("penalty")) {
      return { key: "quiz_penalty", icon: "⚠️", label: "Quiz Penalty (Wrong)", color: "#ef4444" };
    }
    return { key: "quiz_reward", icon: "🧠", label: "Quiz Reward (Correct)", color: "#22c55e" };
  }
  if (t.includes("admin") || t.includes("manual") || d.includes("admin") || d.includes("edit")) {
    return { key: "admin", icon: "👑", label: "Admin Added", color: "#facc15" };
  }
  if (
    t.includes("game") ||
    d.includes("game complete") ||
    d.includes("completed ") ||
    d.includes("neon pattern") ||
    d.includes("memory match") ||
    d.includes("tic-tac-toe") ||
    d.includes("math blitz") ||
    d.includes("reflex tap")
  ) {
    return { key: "game", icon: "🎮", label: "Play Games Reward", color: "#ec4899" };
  }
  if (t.includes("install") || d.includes("app install task")) {
    return { key: "install_app", icon: "📲", label: "Install App Task", color: "#22c55e" };
  }
  if (t.includes("daily") || d.includes("daily") || d.includes("spin") || d.includes("bonus")) {
    return { key: "daily", icon: "🎁", label: "Daily Spin Bonus", color: "#f59e0b" };
  }
  if (t.includes("ad reward") || t.includes("rewarded ad") || d.includes("watched") || d.includes("rewarded ad") || d.includes("ad reward")) {
    return { key: "watch", icon: "📺", label: "Watch & Earn Ad", color: "#38bdf8" };
  }
  return { key: "other", icon: "🪙", label: typeRaw || "Coin Transaction", color: "#94a3b8" };
};

export default function WalletScreen({ route }) {
  const [coins, setCoins] = useState(0);
  const [history, setHistory] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [userCountry, setUserCountry] = useState("India");

  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawCoins, setWithdrawCoins] = useState("");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [upi, setUpi] = useState("");
  const [payoutType, setPayoutType] = useState("UPI");
  const [loading, setLoading] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  const [highlightedPaymentId, setHighlightedPaymentId] = useState(null);
  const isSubmittingRef = useRef(false);
  const withdrawUnsubsRef = useRef([]);
  const hasSyncedInitialPayoutRef = useRef(false);
  const alertedFakeIdsRef = useRef(new Set());
  const historyListRef = useRef(null);
  const highlightTimerRef = useRef(null);

  const notifyFakeRequestDetected = async (fakeIds) => {
    const ids = (Array.isArray(fakeIds) ? fakeIds : [fakeIds]).filter(Boolean);
    if (ids.length === 0) return;
    try {
      const seenRaw = await AsyncStorage.getItem("SEEN_FAKE_REQUEST_ALERT_IDS");
      const seenList = safeJsonParse(seenRaw, []);
      const seenSet = new Set(Array.isArray(seenList) ? seenList : []);
      const unseen = ids.filter((id) => !seenSet.has(id) && !alertedFakeIdsRef.current.has(id));
      if (unseen.length === 0) return;
      unseen.forEach((id) => {
        seenSet.add(id);
        alertedFakeIdsRef.current.add(id);
      });
      await AsyncStorage.setItem("SEEN_FAKE_REQUEST_ALERT_IDS", JSON.stringify(Array.from(seenSet)));
      Alert.alert(
        "🚨 Fake Request Detected",
        unseen.length === 1
          ? "Your payment request was deleted by admin because a fake request was detected."
          : `${unseen.length} payment requests were deleted by admin because fake requests were detected.`
      );
    } catch (_) {}
  };

  const safeJsonParse = (raw, fallback) => {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };

  const getINR = (c) => (c * COIN_RATE).toFixed(2);
  const getUSD = (c) => (c * COIN_RATE * USD_RATE).toFixed(2);

  useEffect(() => {
    fetchWalletData();
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Highlight approved payment when tapped from HomeScreen alert
  const paramHighlightId = route?.params?.highlightPaymentId;
  const paramHighlightTs = route?.params?.highlightTimestamp;
  useEffect(() => {
    if (!paramHighlightId) return;
    setHighlightedPaymentId(paramHighlightId);
    fetchWalletData();
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedPaymentId(null);
    }, 8000);
  }, [paramHighlightId, paramHighlightTs]);

  // Scroll smoothly to highlighted payment once history contains it
  useEffect(() => {
    if (!highlightedPaymentId || !Array.isArray(history) || history.length === 0) return;
    const idx = history.findIndex((h) => h.id === highlightedPaymentId);
    if (idx >= 0) {
      const scrollTimer = setTimeout(() => {
        try {
          historyListRef.current?.scrollToIndex({
            index: idx,
            animated: true,
            viewPosition: 0.25,
          });
        } catch (_) {}
      }, 250);
      return () => clearTimeout(scrollTimer);
    }
  }, [highlightedPaymentId, history]);

  // Show App Open on Focus and clean up live withdrawal listeners on blur
  useFocusEffect(
    useCallback(() => {
      showAppOpenAd();
      fetchWalletData();
      syncWithdrawStatus();
      return () => {
        withdrawUnsubsRef.current.forEach((unsub) => {
          try {
            if (typeof unsub === "function") unsub();
          } catch {}
        });
        withdrawUnsubsRef.current = [];
      };
    }, [])
  );

  const fetchWalletData = async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const user =
        sessionData?.session?.user ||
        (await supabase.auth.getUser().catch(() => ({ data: { user: null } }))).data?.user;
      if (!user) return;

      // 1. Fetch Wallet Balance from Firebase (Primary Source of Truth)
      const { getDatabase, ref, get, query, orderByChild, equalTo } = require("@react-native-firebase/database");
      const db = getDatabase();
      const walletSnap = await get(ref(db, `/wallets/${user.id}`));

      if (walletSnap.exists()) {
        const walletData = walletSnap.val();
        setCoins(parseFloat(walletData.balance) || 0);
      }

      // Fetch Profile for prefill, country, and balance fallback
      let userMobile = "";
      const { data: profile } = await supabase
        .from("profiles")
        .select("wallet_balance, display_name, mobile, phone, upi_id, country")
        .eq("id", user.id)
        .single();

      if (profile) {
        if (!walletSnap.exists()) {
          setCoins(parseFloat(profile.wallet_balance) || 0);
        }
        if (profile.display_name) setName((prev) => prev || profile.display_name);
        if (profile.mobile || profile.phone) {
          userMobile = profile.mobile || profile.phone;
          setMobile((prev) => prev || userMobile);
        }
        if (profile.upi_id) {
          setUpi((prev) => prev || profile.upi_id);
          const savedUpi = profile.upi_id.toLowerCase();
          if (savedUpi.includes("paypal")) {
            setPayoutType("PayPal");
          }
        }
      } else {
        const localProf = await AsyncStorage.getItem("USER_PROFILE");
        const lp = safeJsonParse(localProf, null);
        if (lp && typeof lp === "object") {
          if (lp.name) setName((prev) => prev || lp.name);
          if (lp.mobile) {
            userMobile = lp.mobile;
            setMobile((prev) => prev || lp.mobile);
          }
          if (lp.upi) {
            setUpi((prev) => prev || lp.upi);
            if (lp.upi.toLowerCase().includes("paypal")) setPayoutType("PayPal");
          }
        }
      }

      // Smart country & region auto-detection:
      // Prioritize physical location indicators (carrier, IP, Indian mobile format)
      try {
        const DeviceInfo = require("react-native-device-info").default;
        const carrier = await DeviceInfo.getCarrier().catch(() => "");
        const isIndianCarrier = /jio|airtel|vi|vodafone|idea|bsnl|mtnl/i.test(carrier || "");
        const isIndianMobile = userMobile.startsWith("+91") || (userMobile.length === 10 && /^[6-9]/.test(userMobile));
        const cachedDetectedCountry = await AsyncStorage.getItem("DETECTED_COUNTRY");

        let resolvedCountry = "India";
        if (isIndianCarrier || isIndianMobile) {
          // If carrier (e.g. Jio True5G) or mobile (+91) is clearly Indian, user is in India
          resolvedCountry = "India";
        } else if (cachedDetectedCountry) {
          resolvedCountry = cachedDetectedCountry;
        } else if (profile?.country) {
          resolvedCountry = profile.country;
        } else {
          const devCountry = await DeviceInfo.getCountry().catch(() => "");
          if (devCountry === "IN" || devCountry === "India") {
            resolvedCountry = "India";
          } else if (devCountry) {
            resolvedCountry = devCountry === "US" ? "USA" : devCountry;
          }
        }

        setUserCountry(resolvedCountry);
        if (!hasSyncedInitialPayoutRef.current) {
          hasSyncedInitialPayoutRef.current = true;
          if (resolvedCountry !== "India") {
            setPayoutType("PayPal");
          } else {
            setPayoutType("UPI");
          }
        }
      } catch (_) {}

      // Fetch Transaction History from Supabase
      let transactions = [];
      let transactionsFetchOk = false;
      try {
        const { data, error: tError } = await supabase
          .from("wallet_transactions")
          .select("*")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false });
        if (tError) {
          console.warn("Wallet transactions fetch note:", tError.message);
        } else if (Array.isArray(data)) {
          transactions = data;
          transactionsFetchOk = true;
        }
      } catch (_) {}

      // Fetch current status from Firebase to ensure real-time accuracy for user
      let fbData = {};
      let fbFetchOk = false;
      try {
        const withdrawQuery = query(ref(db, "/withdraw_requests"), orderByChild("userId"), equalTo(user.id));
        const fbSnap = await get(withdrawQuery);
        fbData = fbSnap.val() || {};
        fbFetchOk = true;
      } catch (_) {}

      // Collect all refund transactions by originalId to prevent duplicate rows
      const refundByOriginalId = {};
      transactions.forEach((t) => {
        if (t.transaction_type === "Refund" && t.metadata?.originalId) {
          refundByOriginalId[t.metadata.originalId] = t;
        }
      });

      // Set to track seen withdrawal IDs and prevent duplicate entries
      const seenWithdrawalIds = new Set();
      const formattedHistory = [];

      transactions.forEach((t) => {
        // If this is a separate Refund ledger row whose original withdrawal exists, SKIP IT
        // so the user only sees ONE entry in Withdrawal History for that request
        if (t.transaction_type === "Refund") {
          const origId = t.metadata?.originalId;
          const originalExists = origId && transactions.some((other) => other.id === origId);
          if (originalExists) {
            return; // Skip duplicate refund entry!
          }
        }

        // Prevent duplicate rows with identical IDs
        if (seenWithdrawalIds.has(t.id)) {
          return;
        }
        seenWithdrawalIds.add(t.id);

        const fbMatch = fbData[t.id] || null;
        const resolvedWithdraw = resolveWithdrawalDisplayState({
          fbMatch,
          metadata: t.metadata,
          createdAt: t.created_at,
          fbFetchOk: fbFetchOk && t.transaction_type === "Withdrawal",
        });

        let status = resolvedWithdraw.status;
        let rejectReason = resolvedWithdraw.rejectReason;
        let utrId = resolvedWithdraw.utrId;
        let paidAt = resolvedWithdraw.paidAt;
        let refundedAt = resolvedWithdraw.refundedAt;
        let deletedAt = resolvedWithdraw.deletedAt;
        let updatedAt = resolvedWithdraw.updatedAt;
        let fakeDetected = resolvedWithdraw.fakeDetected;
        let paymentMethod = isPayPalRequest({
          paymentMethod: fbMatch?.paymentMethod || t.metadata?.paymentMethod,
          currency: fbMatch?.currency || t.metadata?.currency,
          upi: fbMatch?.upi || t.metadata?.upi,
        })
          ? "PayPal"
          : "UPI";

        if (!fbMatch && t.transaction_type === "Refund") {
          status = "Refunded";
          rejectReason = t.metadata?.reason || rejectReason;
        }

        // Check if there is a linked refund transaction that marks this withdrawal as refunded
        const linkedRefund = refundByOriginalId[t.id];
        if (linkedRefund) {
          status = "Refunded";
          fakeDetected = false;
          if (!rejectReason) {
            rejectReason = linkedRefund.metadata?.reason || "Details rejected by admin";
          }
          if (linkedRefund.created_at) {
            refundedAt = linkedRefund.created_at;
          }
        }

        const tTimestamp = new Date(t.created_at).getTime();

        // 🌟 Effective Activity Timestamp: prioritize admin approval/update so updated items jump to the VERY TOP
        let effectiveTime = !isNaN(tTimestamp) ? tTimestamp : 0;
        if (paidAt) {
          const p = new Date(paidAt).getTime();
          if (!isNaN(p) && p > effectiveTime) effectiveTime = p;
        }
        if (refundedAt) {
          const r = new Date(refundedAt).getTime();
          if (!isNaN(r) && r > effectiveTime) effectiveTime = r;
        }
        if (deletedAt) {
          const d = new Date(deletedAt).getTime();
          if (!isNaN(d) && d > effectiveTime) effectiveTime = d;
        }
        if (updatedAt) {
          const u = typeof updatedAt === "number" ? updatedAt : new Date(updatedAt).getTime();
          if (!isNaN(u) && u > effectiveTime) effectiveTime = u;
        }

        const coinsVal = parseFloat(t.amount);
        const sourceInfo = classifyCoinSource(t.transaction_type, t.description, coinsVal);
        const isWithdrawalRow = sourceInfo.key === "withdraw" || sourceInfo.key === "refund";
        const displayStatus = isWithdrawalRow
          ? status
          : ((coinsVal >= 0 && sourceInfo.key !== "quiz_penalty") ? "Credited" : "Deducted");

        formattedHistory.push({
          id: t.id,
          type: t.transaction_type,
          description: t.description || null,
          sourceKey: sourceInfo.key,
          sourceIcon: sourceInfo.icon,
          sourceLabel: sourceInfo.label,
          sourceColor: sourceInfo.color,
          isWithdrawal: isWithdrawalRow,
          coins: coinsVal,
          balanceAfter: t.balance_after !== undefined && t.balance_after !== null ? parseFloat(t.balance_after) : null,
          status: displayStatus,
          fakeDetected: isWithdrawalRow ? fakeDetected : false,
          rejectReason: rejectReason,
          utrId: utrId,
          paidAt: paidAt,
          refundedAt: refundedAt,
          deletedAt: deletedAt,
          paymentMethod: paymentMethod,
          date: new Date(t.created_at).toLocaleString(),
          timestamp: effectiveTime,
        });
      });

      // Merge any withdraw requests from Firebase not yet in Supabase ledger
      Object.keys(fbData).forEach((key) => {
        if (!seenWithdrawalIds.has(key)) {
          seenWithdrawalIds.add(key);
          const req = fbData[key];
          const isFakeReq = isFakeRequestRecord(req);
          let reqTime = req.timestamp || 0;
          if (req.paidAt) {
            const p = new Date(req.paidAt).getTime();
            if (!isNaN(p) && p > reqTime) reqTime = p;
          }
          if (req.refundedAt) {
            const r = new Date(req.refundedAt).getTime();
            if (!isNaN(r) && r > reqTime) reqTime = r;
          }
          if (req.deletedAt) {
            const d = new Date(req.deletedAt).getTime();
            if (!isNaN(d) && d > reqTime) reqTime = d;
          }
          if (req.lastUpdated && typeof req.lastUpdated === "number" && req.lastUpdated > reqTime) {
            reqTime = req.lastUpdated;
          }
          if (req.updatedAt) {
            const u = new Date(req.updatedAt).getTime();
            if (!isNaN(u) && u > reqTime) reqTime = u;
          }
          if (!reqTime && req.date) {
            const parts = String(req.date).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
            if (parts) reqTime = new Date(`${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}`).getTime();
            else reqTime = new Date(req.date).getTime();
          }

          formattedHistory.push({
            id: key,
            type: "Withdrawal",
            description: req.upi ? `Payout to ${req.upi}` : null,
            sourceKey: "withdraw",
            sourceIcon: "💸",
            sourceLabel: "Withdrawal",
            sourceColor: "#f87171",
            isWithdrawal: true,
            coins: -Math.abs(parseFloat(req.coins || 0)),
            balanceAfter: null,
            status: isFakeReq ? FAKE_REQUEST_STATUS : (req.status || "Pending"),
            fakeDetected: isFakeReq,
            rejectReason: isFakeReq ? (req.rejectReason || FAKE_REQUEST_REASON) : (req.rejectReason || null),
            utrId: req.utrId || null,
            paidAt: req.paidAt || null,
            refundedAt: req.refundedAt || null,
            deletedAt: req.deletedAt || null,
            paymentMethod: isPayPalRequest(req) ? "PayPal" : "UPI",
            date: req.date || (req.timestamp ? new Date(req.timestamp).toLocaleString() : new Date().toLocaleString()),
            timestamp: typeof reqTime === "number" && !isNaN(reqTime) ? reqTime : 0,
          });
        }
      });

      // If Supabase transaction query failed temporarily, preserve cached non-withdrawal coin rows
      if (!transactionsFetchOk) {
        const cachedRaw = await AsyncStorage.getItem("COIN_HISTORY").catch(() => null);
        const cachedList = safeJsonParse(cachedRaw, []);
        if (Array.isArray(cachedList)) {
          cachedList.forEach((cachedItem) => {
            if (cachedItem && !cachedItem.isWithdrawal && !seenWithdrawalIds.has(cachedItem.id)) {
              seenWithdrawalIds.add(cachedItem.id);
              formattedHistory.push(cachedItem);
            }
          });
        }
      }

      // Sort with latest activity on top (when admin updates/approves, it immediately jumps to top)
      formattedHistory.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

      setHistory(formattedHistory);
      // Persist for offline view
      await AsyncStorage.setItem("COIN_HISTORY", JSON.stringify(formattedHistory));

      // Alert user once when admin deleted a payment request as fake
      const fakeReqIds = formattedHistory.filter((h) => isFakeRequestRecord(h)).map((h) => h.id);
      if (fakeReqIds.length > 0) {
        notifyFakeRequestDetected(fakeReqIds);
      }
    } catch (e) {
      console.log("Supabase Wallet Fetch Error:", e);
    }
  };

  // Pull-down refresh
  const onRefresh = async () => {
    setRefreshing(true);
    await fetchWalletData();
    setRefreshing(false);
  };

  // 🔥 Sync withdraw status + auto delete if admin removes
  const syncWithdrawStatus = async () => {
    withdrawUnsubsRef.current.forEach((unsub) => {
      try {
        if (typeof unsub === "function") unsub();
      } catch {}
    });
    withdrawUnsubsRef.current = [];

    const { getDatabase, ref: fbRef, onValue } = require("@react-native-firebase/database");
    const db = getDatabase();
    const local = await AsyncStorage.getItem("COIN_HISTORY");
    if (!local) return;

    let list = safeJsonParse(local, []);
    if (!Array.isArray(list) || list.length === 0) return;

    list.forEach((item) => {
      // Listen for updates on any withdrawal category
      if (item?.id && (item.type === "Withdrawal" || item.type === "Withdraw")) {
        const itemRef = fbRef(db, `/withdraw_requests/${item.id}`);

        const unsub = onValue(itemRef, async (snap) => {
          if (snap.exists()) {
            const data = snap.val();
            const isFakeReq = isFakeRequestRecord(data);
            const nextStatus = isFakeReq ? FAKE_REQUEST_STATUS : data.status;
            const nextReason = isFakeReq
              ? (data.rejectReason || FAKE_REQUEST_REASON)
              : (data.rejectReason || null);

            let updated = false;
            const newList = list.map((h) => {
              if (
                h.id === item.id &&
                (h.status !== nextStatus ||
                  h.rejectReason !== (nextReason || h.rejectReason) ||
                  Boolean(h.fakeDetected) !== isFakeReq)
              ) {
                updated = true;
                return {
                  ...h,
                  status: nextStatus,
                  fakeDetected: isFakeReq,
                  rejectReason: nextReason || h.rejectReason,
                  deletedAt: data.deletedAt || h.deletedAt,
                  type: "Withdrawal"
                };
              }
              return h;
            });

            if (updated) {
              list = newList;
              setHistory([...list]);
              await AsyncStorage.setItem("COIN_HISTORY", JSON.stringify(list));
            }
            if (isFakeReq) {
              notifyFakeRequestDetected([item.id]);
            }
          } else {
            // Admin deleted → mark as Fake Request Detected instead of silently hiding it
            let updated = false;
            const newList = list.map((h) => {
              if (h.id === item.id && !isFakeRequestRecord(h)) {
                updated = true;
                return {
                  ...h,
                  status: FAKE_REQUEST_STATUS,
                  fakeDetected: true,
                  rejectReason: h.rejectReason || FAKE_REQUEST_REASON,
                  type: "Withdrawal"
                };
              }
              return h;
            });
            if (updated) {
              list = newList;
              setHistory([...list]);
              await AsyncStorage.setItem("COIN_HISTORY", JSON.stringify(list));
              notifyFakeRequestDetected([item.id]);
            }
          }
        });
        if (typeof unsub === "function") {
          withdrawUnsubsRef.current.push(unsub);
        }
      }
    });
  };

  // Withdraw Logic
  const withdraw = async () => {
    const amount = parseInt(withdrawCoins);

    if (!amount) {
      alert("Enter coins");
      return;
    }

    const isPayPal = payoutType === "PayPal";
    const minAmount = isPayPal ? MIN_WITHDRAW_USD : MIN_WITHDRAW_UPI;
    const minDisplay = isPayPal ? "4,500 coins ($0.48 USD)" : "500 coins (₹5 INR)";

    if (amount < minAmount) {
      alert(`Minimum withdraw for ${isPayPal ? "PayPal (USD)" : "UPI (INR)"} is ${minDisplay}`);
      return;
    }

    if (amount > MAX_WITHDRAW) {
      alert(`Maximum withdraw is ${MAX_WITHDRAW} coins (${isPayPal ? "$1.07 USD" : "₹100 INR"})`);
      return;
    }

    if (amount % 500 !== 0) {
      alert("Withdraw only in multiples of 500 (500, 1000, 1500... or 4500, 5000...)");
      return;
    }

    if (amount > coins) {
      alert("Not enough balance");
      return;
    }

    if (!name || !mobile || !upi) {
      alert(`Please enter Name, Mobile & ${isPayPal ? "PayPal ID" : "UPI ID"}`);
      return;
    }

    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setLoading(true);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("No user session");

      const paymentMethod = isPayPal ? "PayPal" : "UPI";
      const inrAmount = getINR(amount);
      const usdAmount = getUSD(amount);
      const currency = isPayPal ? "USD" : "INR";
      const displayAmount = isPayPal ? `$${usdAmount} USD` : `₹${inrAmount}`;
      const description = `Withdrawal via ${paymentMethod}: ${displayAmount} (${upi})`;
      const metadata = {
        name,
        mobile,
        upi,
        paymentMethod,
        status: "Pending",
        currency,
        rupees: inrAmount,
        usdAmount: usdAmount,
        displayAmount,
        country: userCountry
      };

      // 🛡️ Atomic Server-Side Withdrawal Execution (F-06 Race Condition Prevention)
      const { atomicProcessWithdrawal } = require("../services/supabaseService");
      const withdrawalResult = await atomicProcessWithdrawal(amount, description, metadata);

      if (!withdrawalResult.success) {
        throw new Error(withdrawalResult.error || "Withdrawal failed verification.");
      }

      const transId = withdrawalResult.transactionId || `req_${Date.now()}`;
      const newBalance = withdrawalResult.newBalance;

      // 3. Sync to Firebase for Admin Panel Visibility with Atomic Transaction
      try {
        const { getDatabase, ref: fbRef, set, update } = require("@react-native-firebase/database");
        const db = getDatabase();
        await set(fbRef(db, `/withdraw_requests/${transId}`), {
          id: transId,
          userId: user.id,
          name: name,
          mobile: mobile,
          upi: upi,
          paymentMethod: paymentMethod,
          coins: amount,
          rupees: inrAmount,
          usdAmount: usdAmount,
          currency: currency,
          displayAmount: displayAmount,
          country: userCountry,
          status: "Pending",
          date: new Date().toLocaleString(),
          timestamp: Date.now()
        });

        // Atomic balance update in Firebase
        const fbWalletRef = fbRef(db, `/wallets/${user.id}/balance`);
        await fbWalletRef.transaction((current) => {
          if (current === null || current === undefined) return newBalance;
          return Math.max(0, current - amount);
        });

        // Sync user UPI & mobile to Firebase user record for Admin Panel
        await update(fbRef(db, `/users/${user.id}`), {
          upi: upi,
          mobile: mobile,
          name: name
        });
        // Also persist UPI into Supabase profile
        await supabase.from("profiles").update({
          upi_id: upi,
          mobile: mobile,
          display_name: name
        }).eq("id", user.id);
      } catch (fbError) {
        console.warn("Firebase Sync Error:", fbError.message);
      }

      // Update UI
      setCoins(newBalance);
      setWithdrawCoins("");
      setShowWithdraw(false);
      alert(`Withdrawal request for ${displayAmount} submitted successfully!`);
      await fetchWalletData();
    } catch (e) {
      console.log("Withdrawal Error:", e);
      alert("Withdrawal failed: " + e.message);
    } finally {
      isSubmittingRef.current = false;
      setLoading(false);
    }
  };

  const renderItem = ({ item }) => {
    const isHighlighted = Boolean(highlightedPaymentId && item.id === highlightedPaymentId);
    const isFakeReq = isFakeRequestRecord(item);
    const isRefunded = !isFakeReq && item.status === "Refunded";
    const isPaid = !isFakeReq && item.status === "Paid";
    const isCredited = !isFakeReq && item.status === "Credited";
    const isDeducted = !isFakeReq && item.status === "Deducted";
    const statusColor = isPaid || isCredited
      ? "#22c55e"
      : isRefunded
        ? "#38bdf8"
        : (isFakeReq || item.status === "Rejected" || isDeducted ? "#ef4444" : "#facc15");

    return (
      <TouchableOpacity 
        style={[
          styles.historyItem,
          isFakeReq && styles.historyItemFake,
          isHighlighted && styles.historyItemHighlighted,
        ]} 
        onPress={() => {
          if (isHighlighted) setHighlightedPaymentId(null);
          setSelectedTransaction(item);
        }}
      >
        <View style={{ flex: 1, marginRight: 8 }}>
          {isHighlighted ? (
            <View style={styles.highlightBadge}>
              <Text style={styles.highlightBadgeText}>✨ APPROVED PAYMENT</Text>
            </View>
          ) : null}
          <View style={styles.historyHeaderRow}>
            <Text style={styles.historyType}>
              {item.sourceIcon || "🪙"}{" "}
              {isFakeReq
                ? `Withdrawal (${FAKE_REQUEST_STATUS})`
                : (isRefunded ? "Withdrawal (Refunded)" : (item.sourceLabel || item.type))}
            </Text>
          </View>
          {item.description ? (
            <Text style={styles.historyDesc} numberOfLines={2}>{item.description}</Text>
          ) : null}
          <Text style={styles.historyDate}>{item.date}</Text>
          
          {/* Prominent status / source status */}
          <View style={{ marginTop: 4, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <Text
              style={{
                color: statusColor,
                fontSize: 11,
                fontWeight: "900",
                textTransform: "uppercase",
              }}
            >
              • {item.status}
            </Text>
            {item.balanceAfter !== null && item.balanceAfter !== undefined ? (
              <Text style={styles.historyBalanceAfter}>Bal: {item.balanceAfter} 🪙</Text>
            ) : null}
          </View>
          <View style={{ marginTop: 2 }}>

            {/* Admin Paid Information on card */}
            {isPaid && (
              <View style={{ marginTop: 3 }}>
                {item.utrId ? (
                  <Text style={{ color: "#38bdf8", fontSize: 11, fontWeight: "700" }}>
                    {(item.paymentMethod === "PayPal" ? "PayPal Trans ID: " : "UTR / Ref: ") + item.utrId}
                  </Text>
                ) : null}
                {item.paidAt ? (
                  <Text style={{ color: "#22c55e", fontSize: 10, fontWeight: "600", marginTop: 1 }}>
                    ✓ Approved on: {new Date(item.paidAt).toLocaleString()}
                  </Text>
                ) : null}
              </View>
            )}

            {isRefunded && item.refundedAt ? (
              <Text style={{ color: "#38bdf8", fontSize: 10, fontWeight: "500", marginTop: 1 }}>
                Refunded on: {new Date(item.refundedAt).toLocaleString()}
              </Text>
            ) : null}

            {isFakeReq ? (
              <View style={styles.fakeAlertBadge}>
                <Text style={styles.fakeAlertBadgeText}>
                  🚨 Fake request detected — Removed by admin
                </Text>
              </View>
            ) : item.rejectReason ? (
              <Text style={{ color: "#ef4444", fontSize: 11, fontWeight: "700", marginTop: 2 }}>
                ⚠️ {item.rejectReason}
              </Text>
            ) : null}
            {isRefunded && (
              <Text style={{ color: "#38bdf8", fontSize: 11, fontWeight: "600", marginTop: 2 }}>
                ↩ Coins restored to wallet
              </Text>
            )}
          </View>
        </View>
        <View style={{ alignItems: "flex-end", justifyContent: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text
              style={[
                styles.historyCoins,
                { color: isRefunded ? "#38bdf8" : (item.coins > 0 ? "#22c55e" : "#ef4444") },
              ]}
            >
              {isRefunded ? `+${Math.abs(item.coins)}` : (item.coins > 0 ? "+" : "") + item.coins}
            </Text>
            <Text style={[styles.historyCoinsUnit, { color: isRefunded ? "#38bdf8" : (item.coins > 0 ? "#22c55e" : "#ef4444") }]}>
              {" "}Coins
            </Text>
            <MaterialCommunityIcons 
              name={isRefunded ? "cash-refund" : (item.coins > 0 ? "database-arrow-up" : "database-arrow-down")} 
              size={16} 
              color={isRefunded ? "#38bdf8" : (item.coins > 0 ? "#22c55e" : "#ef4444")} 
              style={{ marginLeft: 4 }} 
            />
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      {/* Balance */}
      <View style={styles.balanceCard}>
        <TouchableOpacity
          style={styles.countryPillRow}
          onPress={() => {
            const nextCountry = userCountry === "India" ? "USA" : "India";
            setUserCountry(nextCountry);
            setPayoutType(nextCountry === "India" ? "UPI" : "PayPal");
          }}
          activeOpacity={0.7}
        >
          <Text style={styles.countryPill}>
            {userCountry === "India" ? "🇮🇳 India Region (Tap to Switch)" : `🌐 ${userCountry || "USA"} Region (Tap to Switch)`}
          </Text>
        </TouchableOpacity>

        <Text style={[styles.balanceTitle, { color: "#9ca3af" }]}>Wallet Balance</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[styles.balance, { color: "#22c55e" }]}>{coins}</Text>
          <MaterialCommunityIcons name="database" size={30} color="#22c55e" style={{ marginLeft: 8 }} />
        </View>

        {userCountry === "India" ? (
          <View style={styles.currencyRow}>
            <Text style={styles.rupees}>₹ {getINR(coins)}</Text>
            <Text style={styles.usdSubText}>≈ ${getUSD(coins)} USD</Text>
          </View>
        ) : (
          <View style={styles.currencyRow}>
            <Text style={styles.rupees}>${getUSD(coins)} USD</Text>
            <Text style={styles.usdSubText}>≈ ₹ {getINR(coins)}</Text>
          </View>
        )}
      </View>

      {/* Withdraw Button */}
      <TouchableOpacity
        style={styles.withdrawMainBtn}
        onPress={() => setShowWithdraw(true)}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <MaterialCommunityIcons name="cash-fast" size={20} color="#fff" style={{ marginRight: 8 }} />
          <Text style={styles.withdrawMainText}>Withdraw Coins ({coins} Available)</Text>
        </View>
      </TouchableOpacity>

      {/* History */}
      <Text style={styles.historyTitle}>Coin & Withdrawal History</Text>
      {(() => {
        const fakeCount = history.filter((h) => isFakeRequestRecord(h)).length;
        if (fakeCount === 0) return null;
        return (
          <View style={styles.fakeRequestsBanner}>
            <MaterialCommunityIcons name="alert-decagram" size={20} color="#fecaca" style={{ marginRight: 8 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.fakeRequestsBannerTitle}>
                Fake Requests Detected ({fakeCount})
              </Text>
              <Text style={styles.fakeRequestsBannerSub}>
                Admin deleted {fakeCount === 1 ? "a flagged payment request" : `${fakeCount} flagged payment requests`}. Fake requests are rejected.
              </Text>
            </View>
          </View>
        );
      })()}
      <FlatList
        ref={historyListRef}
        data={history}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          historyListRef.current?.scrollToOffset({
            offset: Math.max(0, averageItemLength * index),
            animated: true,
          });
        }}
        contentContainerStyle={{ paddingBottom: 110 }}
      />

      {/* Withdraw Modal */}
      <Modal transparent animationType="slide" visible={showWithdraw}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>Withdraw Coins</Text>

            {/* Available Coins Card inside Modal */}
            <View style={styles.modalBalanceBox}>
              <Text style={styles.modalBalanceLabel}>Available Coins Balance</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                <Text style={styles.modalBalanceNumber}>{coins}</Text>
                <Text style={styles.modalBalanceUnit}> Coins</Text>
                <MaterialCommunityIcons name="database" size={20} color="#22c55e" style={{ marginLeft: 6 }} />
              </View>
              <Text style={styles.modalBalanceEquivalent}>
                ≈ {userCountry === "India" ? `₹${getINR(coins)} INR ($${getUSD(coins)} USD)` : `$${getUSD(coins)} USD (₹${getINR(coins)})`}
              </Text>
            </View>

            {/* Quick Coin Chips */}
            <View style={styles.quickChipsRow}>
              {(payoutType === "PayPal" ? [4500, 5000, 10000] : [500, 1000, 2000]).map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.quickChip, withdrawCoins === String(c) && styles.quickChipActive]}
                  onPress={() => setWithdrawCoins(String(c))}
                >
                  <Text style={[styles.quickChipText, withdrawCoins === String(c) && styles.quickChipTextActive]}>
                    {c}
                  </Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[styles.quickChip, withdrawCoins === String(coins) && styles.quickChipActive]}
                onPress={() => setWithdrawCoins(String(Math.min(coins, MAX_WITHDRAW)))}
              >
                <Text style={[styles.quickChipText, withdrawCoins === String(coins) && styles.quickChipTextActive]}>
                  All ({coins})
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <TextInput
                placeholder={
                  payoutType === "PayPal"
                    ? "Coins (Min 4500 = $0.48 USD)"
                    : "Coins (Min 500 = ₹5 INR)"
                }
                placeholderTextColor="#777"
                keyboardType="number-pad"
                value={withdrawCoins}
                onChangeText={setWithdrawCoins}
                style={styles.input}
              />

              {/* Live Auto-Conversion Display */}
              {withdrawCoins && !isNaN(parseInt(withdrawCoins)) && parseInt(withdrawCoins) > 0 ? (
                <View style={styles.conversionBox}>
                  <MaterialCommunityIcons
                    name="currency-usd"
                    size={16}
                    color="#38bdf8"
                    style={{ marginRight: 6 }}
                  />
                  <Text style={styles.conversionText}>
                    {payoutType === "PayPal" ? (
                      <>
                        Auto-Converts to: <Text style={styles.conversionValue}>${getUSD(parseInt(withdrawCoins))} USD</Text> (≈ ₹{getINR(parseInt(withdrawCoins))})
                      </>
                    ) : (
                      <>
                        Auto-Converts to: <Text style={styles.conversionValue}>₹{getINR(parseInt(withdrawCoins))} INR</Text> (≈ ${getUSD(parseInt(withdrawCoins))} USD)
                      </>
                    )}
                  </Text>
                </View>
              ) : null}

              <TextInput
                placeholder="Full Name"
                placeholderTextColor="#777"
                value={name}
                onChangeText={setName}
                style={styles.input}
              />
              <TextInput
                placeholder="Mobile Number"
                placeholderTextColor="#777"
                keyboardType="number-pad"
                value={mobile}
                onChangeText={setMobile}
                style={styles.input}
              />
              {/* Payout Method Selector */}
              <View style={styles.payoutSelector}>
                <Text style={styles.payoutLabel}>Payment Method:</Text>
                <View style={styles.payoutToggleRow}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    style={[styles.payoutToggleBtn, payoutType === "UPI" && styles.payoutToggleActive]}
                    onPress={() => setPayoutType("UPI")}
                  >
                    <MaterialCommunityIcons
                      name="bank-transfer"
                      size={18}
                      color={payoutType === "UPI" ? "#000" : "#94a3b8"}
                      style={{ marginRight: 6 }}
                    />
                    <Text style={[styles.payoutToggleText, payoutType === "UPI" && styles.payoutToggleActiveText]}>
                      UPI ID (INR)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.8}
                    style={[styles.payoutToggleBtn, payoutType === "PayPal" && styles.payoutToggleActive]}
                    onPress={() => setPayoutType("PayPal")}
                  >
                    <MaterialCommunityIcons
                      name="credit-card-outline"
                      size={18}
                      color={payoutType === "PayPal" ? "#000" : "#94a3b8"}
                      style={{ marginRight: 6 }}
                    />
                    <Text style={[styles.payoutToggleText, payoutType === "PayPal" && styles.payoutToggleActiveText]}>
                      PayPal (USD)
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Min Withdraw Notice */}
                <View style={styles.minNoticeBanner}>
                  <Text style={styles.minNoticeText}>
                    {payoutType === "PayPal"
                      ? "🌐 PayPal (USD): Minimum withdrawal is 4,500 coins ($0.48 USD)"
                      : "🇮🇳 UPI (INR): Minimum withdrawal is 500 coins (₹5.00)"}
                  </Text>
                </View>
              </View>

              <TextInput
                placeholder={payoutType === "UPI" ? "Enter UPI ID (e.g. user@okhdfc)" : "Enter PayPal Email (e.g. user@paypal.com)"}
                placeholderTextColor="#777"
                value={upi}
                onChangeText={setUpi}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={payoutType === "PayPal" ? "email-address" : "default"}
                style={styles.input}
              />

              <Text style={styles.inputHelpText}>
                {payoutType === "UPI"
                  ? "💡 Examples: 9876543210@upi, name@okhdfc, name@paytm"
                  : "💡 Examples: user@paypal.com (Your PayPal registered email)"}
              </Text>

              <TouchableOpacity 
                style={[styles.withdrawBtn, loading && { opacity: 0.7 }]} 
                onPress={withdraw}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color="#000" />
                ) : (
                  <Text style={styles.withdrawText}>Submit Withdraw</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowWithdraw(false)}
              >
                <Text style={{ color: "#fff" }}>Cancel</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Withdrawal Detail Modal */}
      <Modal transparent animationType="fade" visible={!!selectedTransaction}>
        <View style={styles.modalOverlay}>
          <View style={styles.detailBox}>
            <Text style={styles.detailTitle}>
              {selectedTransaction?.isWithdrawal ? "Withdrawal Details" : "Coin Transaction Details"}
            </Text>
            
            {selectedTransaction && (
              <View style={{ marginVertical: 15 }}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Source:</Text>
                  <Text style={[styles.detailValue, { color: selectedTransaction.sourceColor || "#38bdf8", fontWeight: "700" }]}>
                    {selectedTransaction.sourceIcon || "🪙"} {selectedTransaction.sourceLabel || selectedTransaction.type}
                  </Text>
                </View>
                {selectedTransaction.description ? (
                  <View style={styles.detailRowVertical}>
                    <Text style={styles.detailLabel}>Details:</Text>
                    <Text style={[styles.detailValue, { marginTop: 3 }]}>{selectedTransaction.description}</Text>
                  </View>
                ) : null}
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Status:</Text>
                  <Text style={[styles.detailValue, { 
                    color: 
                      selectedTransaction.status === "Paid" || selectedTransaction.status === "Credited" ? "#22c55e" : 
                      selectedTransaction.status === "Refunded" ? "#38bdf8" : 
                      (isFakeRequestRecord(selectedTransaction) || selectedTransaction.status === "Rejected" || selectedTransaction.status === "Deducted" ? "#ef4444" : "#facc15")
                  }]}>
                    {isFakeRequestRecord(selectedTransaction) ? FAKE_REQUEST_STATUS : selectedTransaction.status}
                  </Text>
                </View>

                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Coins:</Text>
                  <Text style={[styles.detailValue, { color: selectedTransaction.coins >= 0 ? "#22c55e" : "#ef4444", fontWeight: "bold" }]}>
                    {selectedTransaction.coins > 0 ? `+${selectedTransaction.coins}` : selectedTransaction.coins} 🪙
                  </Text>
                </View>
                {selectedTransaction.balanceAfter !== null && selectedTransaction.balanceAfter !== undefined ? (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Balance After:</Text>
                    <Text style={[styles.detailValue, { color: "#38bdf8", fontWeight: "700" }]}>
                      {selectedTransaction.balanceAfter} 🪙
                    </Text>
                  </View>
                ) : null}

                {selectedTransaction.status === "Paid" && (
                  <>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Payment Method:</Text>
                      <Text style={[styles.detailValue, { color: selectedTransaction.paymentMethod === "PayPal" ? "#38bdf8" : "#22c55e", fontWeight: "bold" }]}>
                        {selectedTransaction.paymentMethod === "PayPal" ? "🌐 PayPal" : "🇮🇳 UPI"}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Paid At:</Text>
                      <Text style={styles.detailValue}>
                        {selectedTransaction.paidAt ? new Date(selectedTransaction.paidAt).toLocaleString() : (selectedTransaction.date || "Completed")}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>
                        {selectedTransaction.paymentMethod === "PayPal" ? "PayPal Trans ID:" : "UTR ID:"}
                      </Text>
                      <Text style={[styles.detailValue, { color: "#38bdf8", fontWeight: "bold" }]}>
                        {selectedTransaction.utrId || "Confirmed"}
                      </Text>
                    </View>
                  </>
                )}

                {(isFakeRequestRecord(selectedTransaction) || selectedTransaction.status === "Rejected" || selectedTransaction.status === "Refunded") && (
                  <View style={styles.detailRowVertical}>
                    <Text style={styles.detailLabel}>Reason:</Text>
                    <Text style={[styles.rejectText, selectedTransaction.status === "Refunded" && !isFakeRequestRecord(selectedTransaction) && { color: "#38bdf8", borderColor: "#1e3a8a" }]}>
                      {isFakeRequestRecord(selectedTransaction)
                        ? (selectedTransaction.rejectReason || "Fake request detected — deleted by admin")
                        : (selectedTransaction.rejectReason || "Invalid payment details")}
                    </Text>
                  </View>
                )}

                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Net Value:</Text>
                  <Text style={[styles.detailValue, { color: "#38bdf8", fontWeight: "bold" }]}>
                    {selectedTransaction.paymentMethod === "PayPal"
                      ? `$${getUSD(Math.abs(selectedTransaction.coins))} USD (≈ ₹${getINR(Math.abs(selectedTransaction.coins))})`
                      : `₹${getINR(Math.abs(selectedTransaction.coins))} (≈ $${getUSD(Math.abs(selectedTransaction.coins))} USD)`}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Date:</Text>
                  <Text style={styles.detailValue}>{selectedTransaction.date}</Text>
                </View>
              </View>
            )}

            <TouchableOpacity
              style={styles.closeBtn}
              onPress={() => setSelectedTransaction(null)}
            >
              <Text style={{ color: "#fff", fontWeight: "700" }}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Bottom Banner */}
      <View style={{ alignItems: "center", marginTop: 5, paddingBottom: 85 }}>
        <AdmobBannerCard asCard={false} />
      </View>
    </SafeAreaView>
  );
}


/* ================== STYLES ================== */

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0a0f1f", padding: 12 },

  balanceCard: {
    backgroundColor: "#111827",
    padding: 18,
    borderRadius: 12,
    alignItems: "center",
    marginBottom: 10,
  },
  balanceTitle: {
    color: "#9ca3af",
    fontSize: 14,
    fontWeight: "600",
    marginTop: 2,
  },
  balance: {
    fontSize: 32,
    fontWeight: "800",
    color: "#22c55e",
  },
  countryPillRow: {
    marginBottom: 6,
  },
  countryPill: {
    backgroundColor: "#1e293b",
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
  },
  currencyRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    gap: 8,
    marginTop: 4,
  },
  rupees: { color: "#facc15", fontSize: 20, fontWeight: "800" },
  usdSubText: { color: "#38bdf8", fontSize: 14, fontWeight: "700" },
  rateText: { color: "#94a3b8", fontSize: 12, marginTop: 6, textAlign: "center" },

  conversionBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#082f49",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginTop: 6,
    borderWidth: 1,
    borderColor: "#0284c7",
  },
  conversionText: {
    color: "#bae6fd",
    fontSize: 12,
    flex: 1,
  },
  conversionValue: {
    color: "#38bdf8",
    fontWeight: "900",
    fontSize: 13,
  },

  minNoticeBanner: {
    backgroundColor: "#0f172a",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 6,
    marginTop: 8,
    borderLeftWidth: 3,
    borderLeftColor: "#38bdf8",
  },
  minNoticeText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
  },

  withdrawMainBtn: {
    backgroundColor: "#2563eb",
    padding: 12,
    borderRadius: 10,
    alignItems: "center",
    marginBottom: 10,
  },
  withdrawMainText: { color: "#fff", fontWeight: "700" },

  historyTitle: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
    marginVertical: 6,
  },

  historyItem: {
    backgroundColor: "#111827",
    padding: 12,
    borderRadius: 10,
    marginBottom: 8,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  historyType: { color: "#fff", fontWeight: "700", fontSize: 14 },
  historyHeaderRow: { flexDirection: "row", alignItems: "center", marginBottom: 2 },
  historyDesc: { color: "#cbd5e1", fontSize: 12, marginBottom: 2 },
  historyBalanceAfter: { color: "#94a3b8", fontSize: 11, fontWeight: "600" },
  historyDate: { color: "#9ca3af", fontSize: 11 },
  historyCoins: { fontSize: 16, fontWeight: "700" },
  historyCoinsUnit: {
    fontSize: 13,
    fontWeight: "700",
  },

  modalBalanceBox: {
    backgroundColor: "#020617",
    padding: 10,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 8,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  modalBalanceLabel: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "600",
  },
  modalBalanceNumber: {
    color: "#22c55e",
    fontSize: 22,
    fontWeight: "800",
  },
  modalBalanceUnit: {
    color: "#22c55e",
    fontSize: 15,
    fontWeight: "700",
  },
  modalBalanceEquivalent: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 2,
  },
  quickChipsRow: {
    flexDirection: "row",
    gap: 6,
    marginBottom: 6,
  },
  quickChip: {
    flex: 1,
    backgroundColor: "#1e293b",
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#334155",
  },
  quickChipActive: {
    backgroundColor: "#22c55e",
    borderColor: "#22c55e",
  },
  quickChipText: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "700",
  },
  quickChipTextActive: {
    color: "#000",
    fontWeight: "800",
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    alignItems: "center",
  },
  modalBox: {
    backgroundColor: "#111827",
    padding: 16,
    borderRadius: 12,
    width: "90%",
  },
  modalTitle: {
    color: "#22c55e",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },

  input: {
    backgroundColor: "#020617",
    color: "#fff",
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
  },

  payoutSelector: {
    marginTop: 12,
    marginBottom: 4,
  },
  payoutLabel: {
    color: "#9ca3af",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 6,
  },
  payoutToggleRow: {
    flexDirection: "row",
    gap: 8,
  },
  payoutToggleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1e293b",
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#334155",
  },
  payoutToggleActive: {
    backgroundColor: "#22c55e",
    borderColor: "#22c55e",
  },
  payoutToggleText: {
    color: "#94a3b8",
    fontSize: 13,
    fontWeight: "700",
  },
  payoutToggleActiveText: {
    color: "#000",
    fontWeight: "800",
  },
  inputHelpText: {
    color: "#94a3b8",
    fontSize: 11,
    marginTop: 4,
    marginBottom: 6,
    lineHeight: 15,
  },

  withdrawBtn: {
    backgroundColor: "#22c55e",
    padding: 12,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 12,
  },
  withdrawText: { color: "#000", fontWeight: "700" },

  cancelBtn: {
    backgroundColor: "#ef4444",
    padding: 10,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 10,
  },

  detailBox: {
    backgroundColor: "#111827",
    padding: 20,
    borderRadius: 15,
    width: "85%",
    borderWidth: 1,
    borderColor: "#1f2937",
  },
  detailTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 5,
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginVertical: 6,
  },
  detailRowVertical: {
    marginVertical: 8,
  },
  detailLabel: {
    color: "#9ca3af",
    fontSize: 14,
  },
  detailValue: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
  },
  rejectText: {
    color: "#ef4444",
    fontSize: 14,
    fontWeight: "600",
    marginTop: 4,
    backgroundColor: "#1a1523",
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#451a1a",
  },
  closeBtn: {
    backgroundColor: "#374151",
    padding: 12,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 10,
  },
  historyItemFake: {
    borderWidth: 1,
    borderColor: "#991b1b",
    backgroundColor: "#1f1215",
  },
  fakeAlertBadge: {
    marginTop: 4,
    backgroundColor: "rgba(239,68,68,0.16)",
    borderColor: "rgba(239,68,68,0.45)",
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  fakeAlertBadgeText: {
    color: "#fca5a5",
    fontSize: 11,
    fontWeight: "700",
  },
  fakeRequestsBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(185,28,28,0.22)",
    borderColor: "#ef4444",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  fakeRequestsBannerTitle: {
    color: "#fecaca",
    fontSize: 13,
    fontWeight: "800",
  },
  fakeRequestsBannerSub: {
    color: "#fca5a5",
    fontSize: 11,
    marginTop: 2,
  },
  historyItemHighlighted: {
    borderWidth: 2,
    borderColor: "#22c55e",
    backgroundColor: "rgba(34, 197, 94, 0.16)",
    shadowColor: "#22c55e",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 8,
    elevation: 8,
  },
  highlightBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#16a34a",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 4,
  },
  highlightBadgeText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.4,
  },
});
