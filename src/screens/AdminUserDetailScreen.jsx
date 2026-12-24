import React, { useEffect, useState } from "react";
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    Image,
    Alert,
    Linking,
    Modal,
    TextInput,
    ActivityIndicator,
    BackHandler,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import database from "@react-native-firebase/database";
import Clipboard from "@react-native-clipboard/clipboard";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import { supabase } from "../config/supabase";
import { formatScreenTime } from "../services/screenTimeService";
import {
    FAKE_REQUEST_STATUS,
    isFakeRequestRecord,
    isPayPalRequest,
} from "../utils/paymentRequestHelpers";
import {
    classifyAdminTxSource,
    formatActivityDisplay,
    formatReadableDateTime,
    getStatusColor,
    getUserNameColor,
    isUuidString,
    summarizeCoinSources,
} from "../utils/adminUserHelpers";

export default function AdminUserDetailScreen({ route, navigation }) {
    const initialUser = route?.params?.user || {};
    const [user, setUser] = useState(initialUser);
    const [auditVisible, setAuditVisible] = useState(false);
    const [auditTab, setAuditTab] = useState("coins");
    const [coinFilter, setCoinFilter] = useState("all");
    const [liveUserTransactions, setLiveUserTransactions] = useState([]);
    const [loadingTx, setLoadingTx] = useState(false);

    // Action Modals (Edit Coins / Mark Paid / Reject Withdrawal)
    const [modalVisible, setModalVisible] = useState(false);
    const [modalType, setModalType] = useState("");
    const [modalTitle, setModalTitle] = useState("");
    const [modalValue, setModalValue] = useState("");
    const [currentWithdrawalItem, setCurrentWithdrawalItem] = useState(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (route?.params?.user) {
            setUser(route.params.user);
        }
    }, [route?.params?.user]);

    useEffect(() => {
        if (auditVisible && user?.id) {
            setAuditTab("coins");
            setCoinFilter("all");
            fetchFreshUserTransactions(user);
        } else if (!auditVisible) {
            setLiveUserTransactions([]);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [auditVisible, user?.id]);

    useEffect(() => {
        const sub = BackHandler.addEventListener("hardwareBackPress", () => {
            if (modalVisible) {
                setModalVisible(false);
                return true;
            }
            if (auditVisible) {
                setAuditVisible(false);
                return true;
            }
            return false;
        });
        return () => sub.remove();
    }, [modalVisible, auditVisible]);

    const fetchFreshUserTransactions = async (targetUser) => {
        if (!targetUser?.id) return;
        setLoadingTx(true);
        try {
            const { data } = await supabase
                .from("wallet_transactions")
                .select("*")
                .eq("user_id", targetUser.id)
                .order("created_at", { ascending: false });
            if (data && data.length > 0) {
                setLiveUserTransactions(data);
            } else {
                setLiveUserTransactions(targetUser.transactions || []);
            }
        } catch (_) {
            setLiveUserTransactions(targetUser.transactions || []);
        } finally {
            setLoadingTx(false);
        }
    };

    const copyToClipboard = (text, label) => {
        if (!text || text === "N/A") return;
        Clipboard.setString(String(text));
        Alert.alert("Copied", `${label} copied to clipboard!`);
    };

    const handleChatWithUser = () => {
        const targetUserName = user.full_name || user.name || user.mobile || user.email || "User";
        navigation.navigate("AdminChat", {
            userId: user.id,
            userName: targetUserName,
        });
    };

    const handleOpenEditCoins = () => {
        setModalType("coins");
        setModalTitle("Edit Coins");
        setModalValue(String(user.walletBalance || 0));
        setCurrentWithdrawalItem(null);
        setModalVisible(true);
    };

    const handleMarkAsPaid = (wItem) => {
        const isPayPal = isPayPalRequest(wItem);
        setModalType("utr");
        setModalTitle(isPayPal ? "Enter PayPal Transaction ID" : "Enter UPI UTR ID");
        setModalValue("");
        setCurrentWithdrawalItem(wItem);
        setModalVisible(true);
    };

    const handleMarkWrongDetails = (wItem) => {
        setModalType("reject");
        setModalTitle("Rejection Reason");
        setModalValue("Invalid Details");
        setCurrentWithdrawalItem(wItem);
        setModalVisible(true);
    };

    const handleModalSubmit = async () => {
        if (!modalValue.trim()) {
            Alert.alert("Error", "Value cannot be empty");
            return;
        }
        setSaving(true);
        try {
            if (modalType === "coins") {
                const newCoins = parseInt(modalValue, 10);
                if (isNaN(newCoins)) {
                    Alert.alert("Error", "Please enter a valid number");
                    setSaving(false);
                    return;
                }
                const walletRef = database().ref(`/wallets/${user.id}`);
                const walletSnap = await walletRef.once("value");
                const existingWallet = walletSnap.exists() ? walletSnap.val() : {};
                const oldCoins = existingWallet.balance !== undefined
                    ? (parseInt(existingWallet.balance, 10) || 0)
                    : (parseInt(user?.walletBalance || 0, 10) || 0);
                const existingAdminAdded = parseInt(existingWallet.adminAddedCoins || 0, 10) || 0;
                const delta = newCoins - oldCoins;
                const nextAdminAdded = delta !== 0 ? Math.max(0, existingAdminAdded + delta) : existingAdminAdded;
                const nowIso = new Date().toISOString();

                await walletRef.update({
                    balance: newCoins,
                    adminAddedCoins: nextAdminAdded,
                    ...(delta !== 0 ? { lastAdminDelta: delta, lastAdminEditAt: nowIso } : {}),
                    lastUpdated: Date.now(),
                });

                if (isUuidString(user.id)) {
                    const { atomicAdminAdjustCoins } = require("../services/supabaseService");
                    const reasonText = delta > 0
                        ? `Admin added +${delta} coins`
                        : (delta < 0 ? `Admin adjusted ${delta} coins` : "Admin coin verification");
                    const supRes = await atomicAdminAdjustCoins(user.id, newCoins, reasonText);
                    if (!supRes.success) {
                        console.error("Supabase Coin Sync Error:", supRes.error);
                    } else if (!supRes.txLogged && delta !== 0) {
                        try {
                            await supabase.from("wallet_transactions").insert([{
                                user_id: user.id,
                                transaction_type: delta > 0 ? "Admin Added" : "Admin Adjusted",
                                amount: delta,
                                balance_after: newCoins,
                                description: reasonText,
                            }]);
                        } catch {}
                    }
                }

                setUser((prev) => ({
                    ...prev,
                    walletBalance: newCoins,
                    coinStats: {
                        ...(prev.coinStats || {}),
                        adminCoins: nextAdminAdded,
                        lastAdminEditAt: delta !== 0 ? nowIso : prev.coinStats?.lastAdminEditAt,
                    },
                }));
                Alert.alert("Success", "Coins updated");
            } else if (modalType === "utr" && currentWithdrawalItem) {
                const isPayPal = isPayPalRequest(currentWithdrawalItem);
                const nowIso = new Date().toISOString();
                const nowTimestamp = Date.now();
                await database().ref(`/withdraw_requests/${currentWithdrawalItem.id}`).update({
                    status: "Paid",
                    utrId: modalValue,
                    paidAt: nowIso,
                    lastUpdated: nowTimestamp,
                    updatedAt: nowIso,
                });

                if (isUuidString(currentWithdrawalItem.id)) {
                    await supabase
                        .from("wallet_transactions")
                        .update({
                            metadata: {
                                ...currentWithdrawalItem,
                                userCurrentBalance: undefined,
                                status: "Paid",
                                utrId: modalValue,
                                paidAt: nowIso,
                                lastUpdated: nowTimestamp,
                                updatedAt: nowIso,
                            },
                        })
                        .eq("id", currentWithdrawalItem.id);
                }

                if (currentWithdrawalItem?.userId) {
                    const { sendChatPushNotification } = require("../services/pushNotificationService");
                    const amountLabel = isPayPal
                        ? `$${currentWithdrawalItem.usdAmount || (currentWithdrawalItem.rupees * (0.48 / 45)).toFixed(2)} USD`
                        : `₹${currentWithdrawalItem.rupees}`;
                    sendChatPushNotification({
                        target: "user",
                        userId: currentWithdrawalItem.userId,
                        userName: currentWithdrawalItem.name || "User",
                        title: "✅ Payment Approved!",
                        body: `Your ${amountLabel} withdrawal was paid! ${isPayPal ? "PayPal ID" : "UTR"}: ${modalValue}`,
                        type: "withdrawal_approved",
                        screen: "Wallet",
                        utrId: modalValue,
                        withdrawId: currentWithdrawalItem.id,
                    }).catch(() => {});
                }

                setUser((prev) => ({
                    ...prev,
                    withdrawals: (prev.withdrawals || []).map((w) =>
                        w.id === currentWithdrawalItem.id
                            ? { ...w, status: "Paid", utrId: modalValue, paidAt: nowIso }
                            : w
                    ),
                }));
                Alert.alert("Success", "Payment marked as Paid");
            } else if (modalType === "reject" && currentWithdrawalItem) {
                const coinsToRefund = parseInt(currentWithdrawalItem.coins || 0, 10) || 0;
                const nowIso = new Date().toISOString();
                const nowTimestamp = Date.now();
                await database().ref(`/withdraw_requests/${currentWithdrawalItem.id}`).update({
                    status: "Wrong Details",
                    rejectReason: modalValue,
                    lastUpdated: nowTimestamp,
                    updatedAt: nowIso,
                });

                if (coinsToRefund > 0 && user.id) {
                    const walletRef = database().ref(`/wallets/${user.id}`);
                    const snap = await walletRef.once("value");
                    const currentBalance = parseInt(snap.val()?.balance || 0, 10) || 0;
                    const newBalance = currentBalance + coinsToRefund;
                    await walletRef.update({ balance: newBalance, lastUpdated: nowTimestamp });

                    if (isUuidString(user.id)) {
                        const { atomicAdminAdjustCoins } = require("../services/supabaseService");
                        await atomicAdminAdjustCoins(
                            user.id,
                            newBalance,
                            `Withdrawal refund (+${coinsToRefund} coins): ${modalValue}`
                        ).catch(() => {});
                    }
                    setUser((prev) => ({ ...prev, walletBalance: newBalance }));
                }

                setUser((prev) => ({
                    ...prev,
                    withdrawals: (prev.withdrawals || []).map((w) =>
                        w.id === currentWithdrawalItem.id
                            ? { ...w, status: "Wrong Details", rejectReason: modalValue }
                            : w
                    ),
                }));
                Alert.alert("Success", "Request rejected and coins refunded");
            }
            setModalVisible(false);
        } catch (e) {
            Alert.alert("Error", "Operation failed: " + e.message);
        } finally {
            setSaving(false);
        }
    };

    const handleUnblockDevice = async () => {
        try {
            const targetIds = [user.id, user.deviceInfo?.deviceId, user.deviceId].filter(Boolean);
            for (const targetId of Array.from(new Set(targetIds))) {
                await database().ref(`/users/${targetId}`).update({
                    phoneLoginBlocked: false,
                    phoneLoginBlockedUntil: 0,
                    phoneMultipleTryCount: 0,
                    lastBlockedReason: null,
                });
            }
            setUser((prev) => ({
                ...prev,
                isDeviceBlocked: false,
                phoneMultipleTryCount: 0,
                lastBlockedReason: null,
                blockedUntilMs: 0,
            }));
            Alert.alert("Unblocked", "User/device login block has been cleared.");
        } catch (e) {
            Alert.alert("Error", "Failed to unblock: " + e.message);
        }
    };

    const handleDeleteUser = () => {
        Alert.alert("Ban/Delete User", `Delete ${user.name || "this user"} permanently?`, [
            { text: "Cancel", style: "cancel" },
            {
                text: "Delete permanently",
                style: "destructive",
                onPress: async () => {
                    try {
                        setSaving(true);
                        if (isUuidString(user.id)) {
                            await database().ref(`/users/${user.id}`).set({
                                uid: user.id,
                                deleted: true,
                                deletedAt: new Date().toISOString(),
                            });
                        } else {
                            await database().ref(`/users/${user.id}`).remove();
                        }
                        await database().ref(`/wallets/${user.id}`).remove().catch(() => {});

                        const { error: pErr } = await supabase.from("profiles").delete().eq("id", user.id);
                        const { error: aErr } = await supabase.from("admin_user_data").delete().eq("user_id", user.id);

                        if (pErr || aErr) {
                            console.warn("Supabase data cleanup error:", pErr?.message || aErr?.message);
                        }

                        Alert.alert("Success", "User data removed from dashboard.");
                        navigation.goBack();
                    } catch (e) {
                        Alert.alert("Error", "Delete failed: " + e.message);
                    } finally {
                        setSaving(false);
                    }
                },
            },
        ]);
    };

    const rawLat = user.deviceInfo?.latitude ?? user.latitude;
    const rawLng = user.deviceInfo?.longitude ?? user.longitude;
    const hasCoords = rawLat !== undefined && rawLng !== undefined && (Number(rawLat) !== 0 || Number(rawLng) !== 0);
    const coordString = hasCoords ? `${rawLat}, ${rawLng}` : "N/A";
    const statusDotColor = user.isDuplicate ? "#f97316" : getStatusColor(user.lastActive || user.lastLogin);
    const activityColor = user.activityColor || getStatusColor(user.lastActive || user.lastLogin);

    return (
        <SafeAreaView style={styles.container}>
            {/* Top Bar */}
            <View style={styles.header}>
                <TouchableOpacity
                    style={styles.backBtn}
                    onPress={() => navigation.goBack()}
                    activeOpacity={0.7}
                >
                    <MaterialCommunityIcons name="arrow-left" size={22} color="#fff" />
                </TouchableOpacity>
                <View style={{ flex: 1, marginHorizontal: 12 }}>
                    <Text style={styles.headerTitle} numberOfLines={1}>
                        {user.full_name || user.name || "User Details"}
                    </Text>
                    <Text style={styles.headerSub} numberOfLines={1}>
                        {user.mobile || user.email || user.id || "User Profile"}
                    </Text>
                </View>
                <TouchableOpacity
                    style={styles.headerActionBtn}
                    onPress={handleChatWithUser}
                    activeOpacity={0.75}
                >
                    <MaterialCommunityIcons name="chat-processing-outline" size={20} color="#fff" />
                </TouchableOpacity>
            </View>

            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
                {/* 1. Identity & Core Fields Card */}
                <View style={styles.card}>
                    <View style={styles.cardRow}>
                        <View style={styles.userInfoMinimal}>
                            <View style={styles.avatarContainer}>
                                {user.image ? (
                                    <Image source={{ uri: user.image }} style={styles.avatar} />
                                ) : (
                                    <View style={[styles.avatar, styles.avatarPlaceholder]}>
                                        <Text style={styles.avatarInitials}>
                                            {((user.full_name || user.name || user.email || "U")[0] || "U").toUpperCase()}
                                        </Text>
                                    </View>
                                )}
                                <View style={[styles.statusDot, { backgroundColor: statusDotColor }]} />
                            </View>
                            <View style={styles.userTextInfo}>
                                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                    <Text style={[styles.name, { flexShrink: 1, color: getUserNameColor(user) }]} numberOfLines={1}>
                                        {user.full_name || user.name || "No Name"}
                                    </Text>
                                    {user.isDeviceBlocked && (
                                        <View style={styles.blockedNamePill}>
                                            <Text style={styles.blockedNamePillText}>BLOCKED</Text>
                                        </View>
                                    )}
                                    {user.isDuplicate && (
                                        <View style={styles.duplicateBadge}>
                                            <Text style={styles.duplicateBadgeText}>DUPLICATE</Text>
                                        </View>
                                    )}
                                </View>
                                <Text style={styles.subDetail} numberOfLines={1}>{user.email || "No Email"}</Text>
                            </View>
                        </View>

                        <TouchableOpacity style={styles.balanceTag} onPress={handleOpenEditCoins}>
                            <Text style={styles.balanceTagText}>{user.walletBalance || 0} 🪙</Text>
                        </TouchableOpacity>
                    </View>

                    <View style={styles.divider} />

                    <View style={styles.infoLine}>
                        <Text style={styles.detail}>📱 Mobile: {user.mobile || "N/A"}</Text>
                        {user.mobile && (
                            <TouchableOpacity onPress={() => copyToClipboard(user.mobile, "Mobile Number")}>
                                <Text style={styles.copyLabel}>Copy</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                    <View style={styles.infoLine}>
                        <Text style={styles.detail}>💰 UPI / PayPal: {user.upi || "N/A"}</Text>
                        {user.upi && (
                            <TouchableOpacity onPress={() => copyToClipboard(user.upi, "UPI / PayPal ID")}>
                                <Text style={styles.copyLabel}>Copy</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                    <View style={styles.infoLine}>
                        <Text style={[styles.detail, { flex: 1, marginRight: 8 }]} numberOfLines={1}>🆔 ID: {user.id}</Text>
                        <TouchableOpacity onPress={() => copyToClipboard(user.id, "User ID")}>
                            <Text style={styles.copyLabel}>Copy</Text>
                        </TouchableOpacity>
                    </View>

                    <View style={styles.divider} />

                    <View style={styles.userCardActionRow}>
                        <TouchableOpacity style={styles.chatUserBtn} onPress={handleChatWithUser} activeOpacity={0.8}>
                            <MaterialCommunityIcons name="chat-processing-outline" size={17} color="#fff" style={{ marginRight: 6 }} />
                            <Text style={styles.chatUserBtnText}>Direct Message</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.editCoinsBtn} onPress={handleOpenEditCoins} activeOpacity={0.8}>
                            <Text style={styles.editCoinsBtnText}>🪙 Edit</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.deleteUserBtn} onPress={handleDeleteUser} activeOpacity={0.8}>
                            <MaterialCommunityIcons name="trash-can-outline" size={16} color="#ef4444" style={{ marginRight: 4 }} />
                            <Text style={styles.deleteUserBtnText}>Del</Text>
                        </TouchableOpacity>
                    </View>
                </View>

                {/* 2. Device Info */}
                <View style={styles.card}>
                    <Text style={styles.sectionLabel}>Device Info:</Text>
                    {user.deviceInfo ? (
                        <View style={styles.deviceBox}>
                            <Text style={styles.deviceText}>IP: {user.deviceInfo.ipAddress || user.deviceInfo.ip || "N/A"}</Text>
                            <Text style={styles.deviceText}>
                                Location: {user.deviceInfo.city || "N/A"}
                                {user.deviceInfo.region ? `, ${user.deviceInfo.region}` : ""}
                                {user.deviceInfo.country ? `, ${user.deviceInfo.country}` : ""}
                                {user.deviceInfo.postal ? ` (${user.deviceInfo.postal})` : ""}
                                {user.deviceInfo.networkType === "cellular"
                                    ? " • Mobile Tower"
                                    : user.deviceInfo.networkType === "wifi"
                                    ? " • Wi-Fi"
                                    : " • Network"}
                            </Text>
                            <Text style={styles.deviceText}>
                                ISP / Tower: {user.deviceInfo.isp || user.deviceInfo.towerOperator || user.deviceInfo.carrier || "N/A"}
                            </Text>
                            {user.deviceInfo.towerOperator || user.deviceInfo.mccMnc ? (
                                <Text style={styles.deviceText}>
                                    Tower Operator: {user.deviceInfo.towerOperator || user.deviceInfo.carrier || "N/A"}
                                    {user.deviceInfo.mccMnc ? ` (MCC-MNC: ${user.deviceInfo.mccMnc})` : ""}
                                </Text>
                            ) : null}
                            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginVertical: 2 }}>
                                <Text style={[styles.deviceText, { flex: 1, marginRight: 8 }]}>
                                    Lat / Lng: {coordString}
                                </Text>
                                {hasCoords ? (
                                    <View style={{ flexDirection: "row", gap: 8 }}>
                                        <TouchableOpacity onPress={() => copyToClipboard(coordString, "Coordinates")}>
                                            <Text style={styles.copyLabel}>Copy</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            onPress={() =>
                                                Linking.openURL(
                                                    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                                                        `${rawLat},${rawLng}`
                                                    )}`
                                                ).catch(() => {})
                                            }
                                        >
                                            <Text style={[styles.copyLabel, { color: "#4ade80" }]}>Map</Text>
                                        </TouchableOpacity>
                                    </View>
                                ) : null}
                            </View>
                            <Text style={styles.deviceText}>Model: {user.deviceInfo.model || user.deviceInfo.deviceName || "N/A"}</Text>
                            <Text style={styles.deviceText}>Brand: {user.deviceInfo.brand || "N/A"}</Text>
                            <Text style={styles.deviceText}>OS: {user.deviceInfo.systemVersion || user.deviceInfo.osVersion || "N/A"}</Text>
                            <Text style={styles.deviceText}>Carrier: {user.deviceInfo.carrier || "N/A"}</Text>
                        </View>
                    ) : (
                        <View style={styles.deviceBox}>
                            <Text style={styles.deviceText}>No detailed info (Update Required)</Text>
                        </View>
                    )}
                </View>

                {/* 3. Activity, Account Created & Login/Logout Info */}
                <View style={styles.card}>
                    <Text style={styles.sectionLabel}>Activity Info:</Text>
                    <View style={styles.sessionInfoBox}>
                        <View style={styles.sessionHeaderRow}>
                            <View style={[styles.activityBadge, { borderColor: activityColor }]}>
                                <View style={[styles.activityBadgeDot, { backgroundColor: activityColor }]} />
                                <Text style={[styles.activityBadgeText, { color: activityColor }]}>
                                    {user.activityLabel || "Inactive"}
                                </Text>
                            </View>
                            <View style={[styles.authStateBadge, user.isLoggedIn ? styles.authStateIn : styles.authStateOut]}>
                                <Text style={[styles.authStateText, { color: user.isLoggedIn ? "#22c55e" : "#f87171" }]}>
                                    {user.isLoggedIn ? "Logged In" : "Logged Out"}
                                </Text>
                            </View>
                        </View>

                        <Text style={styles.sessionInfoText}>
                            🕒 Last Active: <Text style={styles.sessionInfoValue}>{formatActivityDisplay(user.lastActive || user.lastLogin)}</Text>
                        </Text>
                        <Text style={styles.sessionInfoText}>
                            📅 Account Created: <Text style={styles.sessionInfoValue}>{formatReadableDateTime(user.createdAt)}</Text>
                        </Text>
                        <Text style={styles.sessionInfoText}>
                            🔑 Last Login: <Text style={styles.sessionInfoValue}>{formatActivityDisplay(user.lastLogin || user.lastActive)}</Text>
                        </Text>
                        <Text style={styles.sessionInfoText}>
                            🚪 Last Logout: <Text style={styles.sessionInfoValue}>
                                {user.lastLogout
                                    ? formatActivityDisplay(user.lastLogout)
                                    : (user.isLoggedIn ? "Active Session" : "N/A")}
                            </Text>
                        </Text>
                        <View style={styles.sessionCountsRow}>
                            <View style={styles.sessionCountPill}>
                                <Text style={styles.sessionCountLabel}>🔑 Login Count:</Text>
                                <Text style={[styles.sessionCountValue, { color: "#38bdf8" }]}>{user.loginCount || 0}</Text>
                            </View>
                            <View style={styles.sessionCountPill}>
                                <Text style={styles.sessionCountLabel}>🚪 Logout Count:</Text>
                                <Text style={[styles.sessionCountValue, { color: "#f87171" }]}>{user.logoutCount || 0}</Text>
                            </View>
                        </View>

                        <View style={styles.sessionCountsRow}>
                            <View style={styles.sessionCountPill}>
                                <Text style={styles.sessionCountLabel}>⏱️ Screen Time:</Text>
                                <Text style={[styles.sessionCountValue, { color: "#34d399" }]}>{formatScreenTime(user.screenTimeSeconds)}</Text>
                            </View>
                            <View style={styles.sessionCountPill}>
                                <Text style={styles.sessionCountLabel}>📅 Today Time:</Text>
                                <Text style={[styles.sessionCountValue, { color: "#a78bfa" }]}>{formatScreenTime(user.todayScreenTimeSeconds)}</Text>
                            </View>
                        </View>
                        {(user.lastSessionSeconds > 0 || user.currentScreen) && (
                            <Text style={[styles.sessionInfoText, { marginTop: 4 }]}>
                                📱 Screen:{" "}
                                <Text style={styles.sessionInfoValue}>{user.currentScreen || "N/A"}</Text>
                                {user.lastSessionSeconds > 0 ? (
                                    <Text style={styles.sessionInfoText}>
                                        {"  •  Last Session: "}
                                        <Text style={styles.sessionInfoValue}>{formatScreenTime(user.lastSessionSeconds)}</Text>
                                    </Text>
                                ) : null}
                            </Text>
                        )}

                        {(user.isDeviceBlocked || user.phoneMultipleTryCount > 0) && (
                            <View style={styles.blockedAlertBox}>
                                <View style={styles.blockedAlertRow}>
                                    <Text style={styles.blockedAlertText}>
                                        {user.isDeviceBlocked
                                            ? `🚫 Blocked (${user.phoneMultipleTryCount} tries)`
                                            : `⚠️ Multi-number tries: ${user.phoneMultipleTryCount}/3`}
                                    </Text>
                                    <TouchableOpacity style={styles.unblockMiniBtn} onPress={handleUnblockDevice}>
                                        <Text style={styles.unblockMiniText}>🔓 Unblock</Text>
                                    </TouchableOpacity>
                                </View>
                                {user.lastBlockedReason ? (
                                    <Text style={styles.blockedMetaText}>Reason: {user.lastBlockedReason}</Text>
                                ) : null}
                                {user.lastAttemptMobile ? (
                                    <Text style={styles.blockedMetaText}>Last Attempted Number: {user.lastAttemptMobile}</Text>
                                ) : null}
                                {user.blockedUntilMs > Date.now() ? (
                                    <Text style={styles.blockedMetaText}>
                                        Blocked Until: {formatReadableDateTime(user.blockedUntilMs)}
                                    </Text>
                                ) : null}
                            </View>
                        )}
                        {user.isDuplicate && (
                            <View>
                                <Text style={styles.duplicateReasonText}>
                                    🔁 {user.duplicateReason || "Duplicate account"}
                                </Text>
                                {user.duplicateOf ? (
                                    <Text style={styles.duplicatePrimaryRef}>
                                        Main Account ID: {user.duplicateOf}
                                    </Text>
                                ) : null}
                            </View>
                        )}
                    </View>

                    <TouchableOpacity
                        style={styles.viewHistoryBtn}
                        onPress={() => navigation.navigate("AdminUserActivity", { user })}
                        activeOpacity={0.8}
                    >
                        <MaterialCommunityIcons name="timeline-clock-outline" size={16} color="#38bdf8" style={{ marginRight: 6 }} />
                        <Text style={styles.viewHistoryBtnText}>
                            View Full Activity (App Open → Close)
                        </Text>
                    </TouchableOpacity>
                </View>

                {/* 4. Fraud Check & Withdrawals + Coin Breakdown */}
                <View style={styles.card}>
                    <View style={styles.fraudSummaryBox}>
                        <View style={styles.fraudHeaderRow}>
                            <View style={{ flexDirection: "row", alignItems: "center" }}>
                                <MaterialCommunityIcons name="shield-search" size={17} color="#38bdf8" style={{ marginRight: 6 }} />
                                <Text style={styles.fraudTitle}>Fraud Check & Withdrawals</Text>
                            </View>
                            {user.withdrawStats?.pending > 0 && (
                                <View style={styles.pendingBadge}>
                                    <Text style={styles.pendingBadgeText}>{user.withdrawStats.pending} PENDING</Text>
                                </View>
                            )}
                        </View>

                        <View style={styles.fraudGrid}>
                            <View style={styles.fraudGridItem}>
                                <Text style={styles.fraudGridLabel}>Total Req</Text>
                                <Text style={styles.fraudGridValue}>{user.withdrawStats?.total || 0}</Text>
                            </View>
                            <View style={styles.fraudGridItem}>
                                <Text style={styles.fraudGridLabel}>Paid</Text>
                                <Text style={[styles.fraudGridValue, { color: "#10b981" }]}>{user.withdrawStats?.paid || 0}</Text>
                            </View>
                            <View style={styles.fraudGridItem}>
                                <Text style={styles.fraudGridLabel}>Pending</Text>
                                <Text style={[styles.fraudGridValue, { color: user.withdrawStats?.pending > 0 ? "#f59e0b" : "#94a3b8" }]}>
                                    {user.withdrawStats?.pending || 0}
                                </Text>
                            </View>
                            <View style={styles.fraudGridItem}>
                                <Text style={styles.fraudGridLabel}>Coins Paid</Text>
                                <Text style={[styles.fraudGridValue, { color: "#38bdf8" }]}>{user.withdrawStats?.totalPaidCoins || 0}</Text>
                            </View>
                        </View>

                        {user.withdrawStats?.multiUpiCount > 1 && (
                            <View style={styles.fraudAlertBadge}>
                                <MaterialCommunityIcons name="alert-decagram" size={15} color="#ef4444" style={{ marginRight: 6 }} />
                                <Text style={styles.fraudAlertText}>
                                    High Risk: User used {user.withdrawStats.multiUpiCount} different UPI/Payout accounts!
                                </Text>
                            </View>
                        )}

                        <View style={styles.coinEarningsSummaryBox}>
                            <View style={styles.coinEarningsHeader}>
                                <View style={{ flexDirection: "row", alignItems: "center" }}>
                                    <Text style={{ fontSize: 13, marginRight: 5 }}>💰</Text>
                                    <Text style={styles.coinEarningsTitle}>How He Got Coins</Text>
                                </View>
                                <Text style={styles.totalEarnedLabel}>
                                    Total Earned: <Text style={{ color: "#10b981", fontWeight: "bold" }}>🪙 {user.coinStats?.totalEarnedCoins || 0}</Text>
                                </Text>
                            </View>

                            <View style={styles.coinGrid}>
                                <View style={[styles.coinGridItem, { borderColor: "rgba(56, 189, 248, 0.45)", backgroundColor: "rgba(14, 165, 233, 0.08)" }]}>
                                    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                        <Text style={{ fontSize: 12, marginRight: 3 }}>📺</Text>
                                        <Text style={[styles.coinGridLabel, { color: "#38bdf8", fontWeight: "bold" }]}>Watch Ads</Text>
                                    </View>
                                    <Text style={[styles.coinGridValue, { color: "#38bdf8" }]}>
                                        {user.coinStats?.watchCoins || 0}
                                    </Text>
                                    <Text style={styles.coinGridSub}>
                                        {user.coinStats?.watchCount || 0} ads
                                    </Text>
                                </View>

                                <View style={styles.coinGridItem}>
                                    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                        <Text style={{ fontSize: 12, marginRight: 3 }}>🎁</Text>
                                        <Text style={styles.coinGridLabel}>Daily Spin</Text>
                                    </View>
                                    <Text style={[styles.coinGridValue, { color: "#f59e0b" }]}>
                                        {user.coinStats?.dailyBonusCoins || 0}
                                    </Text>
                                    <Text style={styles.coinGridSub}>
                                        {user.coinStats?.dailyBonusCount || 0} spins
                                    </Text>
                                </View>

                                <View style={styles.coinGridItem}>
                                    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                        <Text style={{ fontSize: 12, marginRight: 3 }}>🧠</Text>
                                        <Text style={styles.coinGridLabel}>Quiz Net</Text>
                                    </View>
                                    <Text style={[styles.coinGridValue, { color: (user.coinStats?.quizCoins || 0) < 0 ? "#ef4444" : "#a855f7" }]}>
                                        {user.coinStats?.quizCoins || 0}
                                    </Text>
                                    <Text style={styles.coinGridSub}>
                                        +{user.coinStats?.quizRewardCoins || 0} ({user.coinStats?.quizRewardCount || 0}) / -{user.coinStats?.quizPenaltyCoins || 0} ({user.coinStats?.quizPenaltyCount || 0})
                                    </Text>
                                </View>

                                <View style={styles.coinGridItem}>
                                    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                        <Text style={{ fontSize: 12, marginRight: 3 }}>💼</Text>
                                        <Text style={styles.coinGridLabel}>Balance</Text>
                                    </View>
                                    <Text style={[styles.coinGridValue, { color: "#22c55e" }]}>
                                        {user.walletBalance || 0}
                                    </Text>
                                    <Text style={styles.coinGridSub}>
                                        in wallet
                                    </Text>
                                </View>
                            </View>

                            {user.coinStats?.gameCoins > 0 && (
                                <View style={[styles.adminAddedBanner, { borderColor: "rgba(236, 72, 153, 0.35)", backgroundColor: "rgba(236, 72, 153, 0.1)" }]}>
                                    <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                                        <Text style={{ fontSize: 13, marginRight: 5 }}>🎮</Text>
                                        <Text style={[styles.adminAddedTitle, { color: "#f472b6" }]}>
                                            Play Games ({user.coinStats.gameCount || 0} completed)
                                        </Text>
                                    </View>
                                    <Text style={[styles.adminAddedValue, { color: "#f472b6" }]}>+{user.coinStats.gameCoins} 🪙</Text>
                                </View>
                            )}

                            {user.coinStats?.adminCoins > 0 && (
                                <View style={styles.adminAddedBanner}>
                                    <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                                        <Text style={{ fontSize: 13, marginRight: 5 }}>👑</Text>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.adminAddedTitle}>Admin Added Coins</Text>
                                            {user.coinStats?.lastAdminEditAt ? (
                                                <Text style={styles.adminAddedSub}>
                                                    Last added: {formatActivityDisplay(user.coinStats.lastAdminEditAt)}
                                                </Text>
                                            ) : null}
                                        </View>
                                    </View>
                                    <Text style={styles.adminAddedValue}>+{user.coinStats.adminCoins} 🪙</Text>
                                </View>
                            )}
                        </View>

                        <TouchableOpacity
                            style={styles.viewHistoryBtn}
                            onPress={() => setAuditVisible(true)}
                            activeOpacity={0.8}
                        >
                            <MaterialCommunityIcons name="shield-search" size={16} color="#38bdf8" style={{ marginRight: 6 }} />
                            <Text style={styles.viewHistoryBtnText}>
                                View Full Audit (Watch Coins & Withdrawals)
                            </Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </ScrollView>

            {/* Input Modal (Edit Coins / UTR / Rejection Reason) */}
            <Modal
                visible={modalVisible}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setModalVisible(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>{modalTitle}</Text>
                        <TextInput
                            style={styles.modalInput}
                            value={modalValue}
                            onChangeText={setModalValue}
                            placeholder={
                                modalType === "coins"
                                    ? "Enter coin amount"
                                    : (modalType === "utr" ? "Enter UTR / Transaction ID" : "Enter reason")
                            }
                            placeholderTextColor="#64748b"
                            keyboardType={modalType === "coins" ? "numeric" : "default"}
                        />
                        <View style={styles.modalButtons}>
                            <TouchableOpacity style={styles.cancelBtn} onPress={() => setModalVisible(false)} disabled={saving}>
                                <Text style={styles.btnText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.saveBtn} onPress={handleModalSubmit} disabled={saving}>
                                <Text style={styles.btnText}>{saving ? "Saving..." : "Save"}</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Full Fraud Audit Modal */}
            <Modal
                visible={auditVisible}
                transparent={true}
                animationType="slide"
                onRequestClose={() => setAuditVisible(false)}
            >
                <View style={styles.fraudModalOverlay}>
                    <View style={styles.fraudModalContent}>
                        <View style={styles.fraudModalHeader}>
                            <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={styles.fraudModalTitle}>🛡️ User Audit & Coin History</Text>
                                <Text style={styles.fraudModalSub} numberOfLines={1}>
                                    {user.full_name || user.name || "User"} • {user.mobile || user.email || "N/A"}
                                </Text>
                            </View>
                            <TouchableOpacity
                                style={styles.fraudCloseBtn}
                                onPress={() => setAuditVisible(false)}
                                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                            >
                                <MaterialCommunityIcons name="close" size={22} color="#fff" />
                            </TouchableOpacity>
                        </View>

                        <View style={styles.modalTabBar}>
                            <TouchableOpacity
                                style={[styles.modalTabBtn, auditTab === "coins" && styles.modalTabBtnActive]}
                                onPress={() => setAuditTab("coins")}
                            >
                                <Text style={[styles.modalTabBtnText, auditTab === "coins" && styles.modalTabBtnTextActive]}>
                                    🪙 Coins & Watch History
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.modalTabBtn, auditTab === "withdrawals" && styles.modalTabBtnActive]}
                                onPress={() => setAuditTab("withdrawals")}
                            >
                                <Text style={[styles.modalTabBtnText, auditTab === "withdrawals" && styles.modalTabBtnTextActive]}>
                                    💸 Withdrawals ({user.withdrawals?.length || 0})
                                </Text>
                            </TouchableOpacity>
                        </View>

                        {auditTab === "coins" ? (
                            (() => {
                                const activeTx = liveUserTransactions.length > 0 ? liveUserTransactions : (user.transactions || []);
                                const currentBal = user.walletBalance || 0;
                                const totalPaid = user.withdrawStats?.totalPaidCoins || 0;
                                const totalPending = user.withdrawStats?.totalPendingCoins || 0;
                                const totalWithdrawn = totalPaid + totalPending;

                                const {
                                    watchCoins,
                                    watchCount,
                                    dailyBonusCoins,
                                    dailyBonusCount,
                                    gameCoins,
                                    gameCount,
                                    quizCoins,
                                    quizCount,
                                    quizRewardCoins,
                                    quizRewardCount,
                                    quizPenaltyCoins,
                                    quizPenaltyCount,
                                    adminCoins,
                                    adminCount,
                                    otherCoins,
                                    totalEarnedCoins: totalEarned,
                                } = summarizeCoinSources(
                                    activeTx,
                                    user.coinStats?.adminCoins || 0,
                                    currentBal,
                                    totalWithdrawn
                                );

                                const filteredTx = activeTx.filter((t) => {
                                    if (coinFilter === "all") return true;
                                    const key = classifyAdminTxSource(t).key;
                                    if (coinFilter === "watch") return key === "watch";
                                    if (coinFilter === "daily") return key === "daily";
                                    if (coinFilter === "game") return key === "game";
                                    if (coinFilter === "quiz") return key === "quiz_reward" || key === "quiz_penalty";
                                    if (coinFilter === "admin") return key === "admin";
                                    return true;
                                });

                                return (
                                    <ScrollView style={styles.fraudScroll} showsVerticalScrollIndicator={true} contentContainerStyle={{ paddingBottom: 25 }}>
                                        <View style={styles.cleanReconcileCard}>
                                            <View style={styles.cleanReconcileCol}>
                                                <Text style={styles.cleanReconcileLabel}>💼 Balance</Text>
                                                <Text style={[styles.cleanReconcileVal, { color: "#22c55e" }]}>🪙 {currentBal}</Text>
                                                <Text style={styles.cleanReconcileSub}>available</Text>
                                            </View>
                                            <Text style={styles.cleanReconcileSign}>+</Text>
                                            <View style={styles.cleanReconcileCol}>
                                                <Text style={styles.cleanReconcileLabel}>💸 Withdrawn</Text>
                                                <Text style={[styles.cleanReconcileVal, { color: "#38bdf8" }]}>🪙 {totalWithdrawn}</Text>
                                                <Text style={styles.cleanReconcileSub}>{totalPaid} paid{totalPending > 0 ? `, ${totalPending} pend` : ""}</Text>
                                            </View>
                                            <Text style={styles.cleanReconcileSign}>=</Text>
                                            <View style={styles.cleanReconcileCol}>
                                                <Text style={styles.cleanReconcileLabel}>📥 Total Earned</Text>
                                                <Text style={[styles.cleanReconcileVal, { color: "#10b981" }]}>🪙 {totalEarned}</Text>
                                                <Text style={styles.cleanReconcileSub}>lifetime</Text>
                                            </View>
                                        </View>

                                        <View style={styles.watchHeroCard}>
                                            <View style={styles.watchHeroLeft}>
                                                <Text style={{ fontSize: 26, marginRight: 10 }}>📺</Text>
                                                <View>
                                                    <Text style={styles.watchHeroTitle}>Watch Ads & Videos</Text>
                                                    <Text style={styles.watchHeroSub}>{watchCount} Rewarded Video Ads Watched (10 coins / ad)</Text>
                                                </View>
                                            </View>
                                            <Text style={styles.watchHeroCoins}>+{watchCoins} Coins</Text>
                                        </View>

                                        <View style={styles.coinSourcesGrid}>
                                            <View style={styles.coinSourceCard}>
                                                <Text style={styles.coinSourceCardLabel}>🎁 Daily Spin</Text>
                                                <Text style={[styles.coinSourceCardVal, { color: "#f59e0b" }]}>{dailyBonusCoins} Coins</Text>
                                                <Text style={styles.coinSourceCardSub}>{dailyBonusCount} spins claimed</Text>
                                            </View>
                                            <View style={styles.coinSourceCard}>
                                                <Text style={styles.coinSourceCardLabel}>🧠 Quiz Net (+2 / -1)</Text>
                                                <Text style={[styles.coinSourceCardVal, { color: quizCoins < 0 ? "#ef4444" : "#a855f7" }]}>{quizCoins} Coins</Text>
                                                <Text style={styles.coinSourceCardSub}>
                                                    +{quizRewardCoins} ({quizRewardCount} win) • -{quizPenaltyCoins} ({quizPenaltyCount} wrong)
                                                </Text>
                                            </View>
                                            <View style={styles.coinSourceCard}>
                                                <Text style={styles.coinSourceCardLabel}>🎮 Play Games</Text>
                                                <Text style={[styles.coinSourceCardVal, { color: "#f472b6" }]}>{gameCoins} Coins</Text>
                                                <Text style={styles.coinSourceCardSub}>{gameCount} games completed</Text>
                                            </View>
                                            <View style={styles.coinSourceCard}>
                                                <Text style={styles.coinSourceCardLabel}>👑 Admin Added</Text>
                                                <Text style={[styles.coinSourceCardVal, { color: "#facc15" }]}>{adminCoins} Coins</Text>
                                                <Text style={styles.coinSourceCardSub}>
                                                    {otherCoins > 0 ? `+${otherCoins} other credits` : "added by admin"}
                                                </Text>
                                            </View>
                                            <View style={styles.coinSourceCard}>
                                                <Text style={styles.coinSourceCardLabel}>📥 Total Earned</Text>
                                                <Text style={[styles.coinSourceCardVal, { color: "#10b981" }]}>{totalEarned} Coins</Text>
                                                <Text style={styles.coinSourceCardSub}>all tasks combined</Text>
                                            </View>
                                        </View>

                                        <View style={styles.filterRow}>
                                            <TouchableOpacity style={[styles.filterChip, coinFilter === "all" && styles.filterChipActive]} onPress={() => setCoinFilter("all")}>
                                                <Text style={[styles.filterChipText, coinFilter === "all" && styles.filterChipTextActive]}>All ({activeTx.length})</Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity style={[styles.filterChip, coinFilter === "watch" && styles.filterChipActive]} onPress={() => setCoinFilter("watch")}>
                                                <Text style={[styles.filterChipText, coinFilter === "watch" && styles.filterChipTextActive]}>📺 Watch Ads ({watchCount})</Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity style={[styles.filterChip, coinFilter === "daily" && styles.filterChipActive]} onPress={() => setCoinFilter("daily")}>
                                                <Text style={[styles.filterChipText, coinFilter === "daily" && styles.filterChipTextActive]}>🎁 Daily Spin ({dailyBonusCount})</Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity style={[styles.filterChip, coinFilter === "quiz" && styles.filterChipActive]} onPress={() => setCoinFilter("quiz")}>
                                                <Text style={[styles.filterChipText, coinFilter === "quiz" && styles.filterChipTextActive]}>🧠 Quiz ({quizCount})</Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity style={[styles.filterChip, coinFilter === "game" && styles.filterChipActive]} onPress={() => setCoinFilter("game")}>
                                                <Text style={[styles.filterChipText, coinFilter === "game" && styles.filterChipTextActive]}>🎮 Games ({gameCount})</Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity style={[styles.filterChip, coinFilter === "admin" && styles.filterChipActive]} onPress={() => setCoinFilter("admin")}>
                                                <Text style={[styles.filterChipText, coinFilter === "admin" && styles.filterChipTextActive]}>👑 Admin ({adminCount})</Text>
                                            </TouchableOpacity>
                                        </View>

                                        <Text style={styles.fraudListHeader}>Coin Transactions Ledger ({filteredTx.length})</Text>

                                        {loadingTx ? (
                                            <ActivityIndicator size="small" color="#38bdf8" style={{ marginVertical: 20 }} />
                                        ) : filteredTx.length === 0 ? (
                                            <View style={styles.emptyFraudBox}>
                                                <MaterialCommunityIcons name="information-outline" size={36} color="#64748b" />
                                                <Text style={styles.emptyFraudText}>No coin transactions found for this filter.</Text>
                                            </View>
                                        ) : (
                                            filteredTx.map((t, idx) => {
                                                const srcInfo = classifyAdminTxSource(t);
                                                const amt = parseInt(t.amount, 10) || 0;
                                                const isPositive = amt >= 0;

                                                return (
                                                    <View key={t.id || idx} style={styles.txCard}>
                                                        <View style={styles.txCardHeader}>
                                                            <View style={{ flexDirection: "row", alignItems: "center", flex: 1, marginRight: 8 }}>
                                                                <Text style={{ fontSize: 16, marginRight: 8 }}>{srcInfo.icon}</Text>
                                                                <View style={{ flex: 1 }}>
                                                                    <Text style={[styles.txCardTitle, { color: srcInfo.color }]} numberOfLines={1}>
                                                                        {srcInfo.label}
                                                                    </Text>
                                                                    <Text style={styles.txCardDate} numberOfLines={1}>
                                                                        {t.description || t.transaction_type || "Coin Transaction"}
                                                                    </Text>
                                                                    <Text style={styles.txCardDate}>
                                                                        {t.created_at ? new Date(t.created_at).toLocaleString() : "N/A"}
                                                                    </Text>
                                                                </View>
                                                            </View>
                                                            <View style={{ alignItems: "flex-end" }}>
                                                                <Text style={[styles.txCardAmount, { color: isPositive ? "#10b981" : "#ef4444" }]}>
                                                                    {isPositive ? `+${amt}` : amt}
                                                                </Text>
                                                                {t.balance_after !== undefined && (
                                                                    <Text style={styles.txCardBalance}>Bal: {t.balance_after}</Text>
                                                                )}
                                                            </View>
                                                        </View>
                                                    </View>
                                                );
                                            })
                                        )}
                                    </ScrollView>
                                );
                            })()
                        ) : (
                            <ScrollView style={styles.fraudScroll} showsVerticalScrollIndicator={true} contentContainerStyle={{ paddingBottom: 25 }}>
                                <View style={styles.fraudOverviewBox}>
                                    <View style={styles.fraudOverviewRow}>
                                        <Text style={styles.fraudOverviewLabel}>Current Wallet:</Text>
                                        <Text style={styles.fraudOverviewVal}>🪙 {user.walletBalance || 0} Coins</Text>
                                    </View>
                                    <View style={styles.fraudOverviewRow}>
                                        <Text style={styles.fraudOverviewLabel}>Total Paid Coins:</Text>
                                        <Text style={[styles.fraudOverviewVal, { color: "#10b981" }]}>
                                            🪙 {user.withdrawStats?.totalPaidCoins || 0} Coins
                                        </Text>
                                    </View>
                                    <View style={styles.fraudOverviewRow}>
                                        <Text style={styles.fraudOverviewLabel}>Primary UPI / PayPal:</Text>
                                        <Text style={styles.fraudOverviewVal} numberOfLines={1}>{user.upi || "N/A"}</Text>
                                    </View>
                                    {user.withdrawStats?.multiUpiCount > 1 && (
                                        <View style={[styles.fraudAlertBadge, { marginTop: 6 }]}>
                                            <MaterialCommunityIcons name="alert" size={14} color="#ef4444" style={{ marginRight: 4 }} />
                                            <Text style={styles.fraudAlertText}>
                                                Multi-Account Warning: Requested payouts to {user.withdrawStats.multiUpiCount} different UPI/PayPal accounts!
                                            </Text>
                                        </View>
                                    )}
                                </View>

                                <Text style={styles.fraudListHeader}>
                                    All Withdrawal Requests ({user.withdrawals?.length || 0})
                                </Text>

                                {(!user.withdrawals || user.withdrawals.length === 0) ? (
                                    <View style={styles.emptyFraudBox}>
                                        <MaterialCommunityIcons name="check-circle-outline" size={40} color="#64748b" />
                                        <Text style={styles.emptyFraudText}>No withdrawal requests on record for this user.</Text>
                                    </View>
                                ) : (
                                    user.withdrawals.map((w, index) => {
                                        const isPaid = w.status === "Paid";
                                        const isFakeReq = isFakeRequestRecord(w);
                                        const isPending = !isFakeReq && w.status === "Pending";
                                        const statusColor = isPaid ? "#10b981" : (isPending ? "#f59e0b" : "#ef4444");
                                        const wPayPal = isPayPalRequest(w);

                                        return (
                                            <View key={w.id || index} style={styles.fraudHistoryCard}>
                                                <View style={styles.fraudHistoryCardHeader}>
                                                    <View style={{ flexDirection: "row", alignItems: "center" }}>
                                                        <Text style={styles.fraudCoinsText}>🪙 {w.coins} Coins</Text>
                                                        {w.rupees && (
                                                            <Text style={styles.fraudRupeesText}>(₹{w.rupees})</Text>
                                                        )}
                                                    </View>
                                                    <View style={[styles.fraudStatusBadge, { backgroundColor: `${statusColor}22`, borderColor: statusColor }]}>
                                                        <Text style={[styles.fraudStatusText, { color: statusColor }]}>
                                                            {isFakeReq ? FAKE_REQUEST_STATUS : (w.status || "Pending")}
                                                        </Text>
                                                    </View>
                                                </View>

                                                <View style={styles.divider} />

                                                <View style={styles.infoLine}>
                                                    <Text style={styles.detail}>{wPayPal ? "PayPal ID:" : "UPI ID:"}</Text>
                                                    <Text style={[styles.detail, { color: "#fff", fontWeight: "bold", flex: 1, textAlign: "right" }]}>
                                                        {w.upi || "N/A"}
                                                    </Text>
                                                </View>

                                                <View style={styles.infoLine}>
                                                    <Text style={styles.detail}>Date:</Text>
                                                    <Text style={[styles.detail, { color: "#94a3b8" }]}>
                                                        {w.date || (w.timestamp ? new Date(w.timestamp).toLocaleString() : "N/A")}
                                                    </Text>
                                                </View>

                                                {w.utrId ? (
                                                    <View style={styles.infoLine}>
                                                        <Text style={[styles.detail, { color: "#38bdf8", fontWeight: "600" }]}>
                                                            UTR / Ref ID: {w.utrId}
                                                        </Text>
                                                        <TouchableOpacity onPress={() => copyToClipboard(w.utrId, "UTR ID")}>
                                                            <Text style={styles.copyLabel}>Copy</Text>
                                                        </TouchableOpacity>
                                                    </View>
                                                ) : null}

                                                {w.paidAt ? (
                                                    <Text style={[styles.detail, { color: "#22c55e", fontSize: 11, marginTop: 2 }]}>
                                                        Paid Timestamp: {new Date(w.paidAt).toLocaleString()}
                                                    </Text>
                                                ) : null}

                                                {w.rejectReason ? (
                                                    <Text style={[styles.detail, { color: "#ef4444", fontSize: 11, marginTop: 2 }]}>
                                                        Reason: {w.rejectReason}
                                                    </Text>
                                                ) : null}

                                                {isPending && (
                                                    <View style={[styles.actionRow, { marginTop: 10 }]}>
                                                        <TouchableOpacity
                                                            style={styles.paidBtn}
                                                            onPress={() => {
                                                                setAuditVisible(false);
                                                                handleMarkAsPaid(w);
                                                            }}
                                                        >
                                                            <Text style={styles.btnText}>Mark Paid</Text>
                                                        </TouchableOpacity>
                                                        <TouchableOpacity
                                                            style={styles.rejectBtn}
                                                            onPress={() => {
                                                                setAuditVisible(false);
                                                                handleMarkWrongDetails(w);
                                                            }}
                                                        >
                                                            <Text style={styles.btnText}>Wrong Details</Text>
                                                        </TouchableOpacity>
                                                    </View>
                                                )}
                                            </View>
                                        );
                                    })
                                )}
                            </ScrollView>
                        )}
                    </View>
                </View>
            </Modal>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: "#0a0f1f" },
    header: {
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 16,
        paddingVertical: 14,
        backgroundColor: "#111827",
        borderBottomWidth: 1,
        borderBottomColor: "#1f2937",
    },
    backBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: "#1e293b",
        alignItems: "center",
        justifyContent: "center",
    },
    headerTitle: { color: "#fff", fontSize: 17, fontWeight: "bold" },
    headerSub: { color: "#94a3b8", fontSize: 12, marginTop: 2 },
    headerActionBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: "#2563eb",
        alignItems: "center",
        justifyContent: "center",
    },
    scroll: { flex: 1 },
    scrollContent: { padding: 15, paddingBottom: 36 },
    card: {
        backgroundColor: "#161e2e",
        padding: 15,
        borderRadius: 14,
        marginBottom: 14,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    cardRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    userInfoMinimal: { flexDirection: "row", alignItems: "center", flex: 1, marginRight: 10 },
    avatarContainer: { position: "relative" },
    avatar: { width: 46, height: 46, borderRadius: 23, borderWidth: 1.5, borderColor: "#38bdf8" },
    avatarPlaceholder: { backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center" },
    avatarInitials: { color: "#fff", fontWeight: "bold", fontSize: 18 },
    statusDot: {
        width: 12,
        height: 12,
        borderRadius: 6,
        position: "absolute",
        bottom: 0,
        right: 0,
        borderWidth: 2,
        borderColor: "#161e2e",
    },
    userTextInfo: { marginLeft: 12, flex: 1 },
    name: { color: "#fff", fontSize: 16, fontWeight: "bold" },
    subDetail: { color: "#94a3b8", fontSize: 12, marginTop: 2 },
    balanceTag: {
        backgroundColor: "rgba(34, 197, 94, 0.15)",
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: "rgba(34, 197, 94, 0.4)",
    },
    balanceTagText: { color: "#22c55e", fontWeight: "bold", fontSize: 13 },
    blockedNamePill: {
        backgroundColor: "rgba(239, 68, 68, 0.18)",
        borderWidth: 1,
        borderColor: "rgba(239, 68, 68, 0.55)",
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
    },
    blockedNamePillText: { color: "#f87171", fontSize: 9, fontWeight: "800" },
    duplicateBadge: {
        backgroundColor: "rgba(249, 115, 22, 0.18)",
        borderWidth: 1,
        borderColor: "#f97316",
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
    },
    duplicateBadgeText: { color: "#fb923c", fontSize: 9, fontWeight: "800" },
    divider: { height: 1, backgroundColor: "#1e293b", marginVertical: 10 },
    infoLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginVertical: 3 },
    detail: { color: "#cbd5e1", fontSize: 13 },
    copyLabel: { color: "#38bdf8", fontSize: 12, fontWeight: "bold", paddingHorizontal: 8, paddingVertical: 2 },
    sectionLabel: { color: "#94a3b8", fontSize: 12, fontWeight: "bold", marginBottom: 6, textTransform: "uppercase" },
    deviceBox: { backgroundColor: "#0f172a", padding: 10, borderRadius: 8 },
    deviceText: { color: "#94a3b8", fontSize: 11, fontFamily: "monospace", marginVertical: 1 },
    userCardActionRow: { flexDirection: "row", gap: 8, marginTop: 4 },
    chatUserBtn: {
        flex: 2,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#2563eb",
        paddingVertical: 10,
        borderRadius: 8,
    },
    chatUserBtnText: { color: "#fff", fontWeight: "bold", fontSize: 13 },
    editCoinsBtn: {
        flex: 1.2,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#0f172a",
        borderWidth: 1,
        borderColor: "#f59e0b",
        paddingVertical: 10,
        borderRadius: 8,
    },
    editCoinsBtnText: { color: "#f59e0b", fontWeight: "bold", fontSize: 13 },
    deleteUserBtn: {
        flex: 0.9,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#450a0a",
        borderWidth: 1,
        borderColor: "#ef4444",
        paddingVertical: 10,
        borderRadius: 8,
    },
    deleteUserBtnText: { color: "#ef4444", fontWeight: "bold", fontSize: 13 },

    // Session Info
    sessionInfoBox: {
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 10,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    sessionHeaderRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 8,
    },
    activityBadge: {
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 12,
        borderWidth: 1,
        backgroundColor: "#0b1220",
    },
    activityBadgeDot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
    activityBadgeText: { fontSize: 11, fontWeight: "700" },
    authStateBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
    authStateIn: { backgroundColor: "rgba(34, 197, 94, 0.12)", borderColor: "rgba(34, 197, 94, 0.35)" },
    authStateOut: { backgroundColor: "rgba(248, 113, 113, 0.12)", borderColor: "rgba(248, 113, 113, 0.35)" },
    authStateText: { fontSize: 11, fontWeight: "700" },
    sessionInfoText: { color: "#94a3b8", fontSize: 12, marginVertical: 2 },
    sessionInfoValue: { color: "#e2e8f0", fontWeight: "600" },
    sessionCountsRow: { flexDirection: "row", gap: 8, marginTop: 8 },
    sessionCountPill: {
        flex: 1,
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        backgroundColor: "#161e2e",
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    sessionCountLabel: { color: "#94a3b8", fontSize: 11, fontWeight: "600" },
    sessionCountValue: { fontSize: 13, fontWeight: "800" },
    blockedAlertBox: {
        marginTop: 8,
        padding: 8,
        borderRadius: 8,
        backgroundColor: "rgba(239, 68, 68, 0.12)",
        borderWidth: 1,
        borderColor: "rgba(239, 68, 68, 0.35)",
    },
    blockedAlertRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    blockedAlertText: { color: "#fca5a5", fontSize: 11, fontWeight: "700", flex: 1, marginRight: 8 },
    unblockMiniBtn: {
        backgroundColor: "#16a34a",
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
    },
    unblockMiniText: { color: "#fff", fontSize: 11, fontWeight: "700" },
    blockedMetaText: { color: "#fecaca", fontSize: 11, marginTop: 3 },
    duplicateReasonText: { color: "#fb923c", fontSize: 11, fontWeight: "700", marginTop: 8 },
    duplicatePrimaryRef: { color: "#94a3b8", fontSize: 11, marginTop: 2 },

    // Fraud Summary & Coin Sources
    fraudSummaryBox: {
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 12,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    fraudHeaderRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 10,
    },
    fraudTitle: { color: "#38bdf8", fontSize: 13, fontWeight: "bold" },
    pendingBadge: {
        backgroundColor: "rgba(245, 158, 11, 0.15)",
        borderColor: "#f59e0b",
        borderWidth: 1,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 6,
    },
    pendingBadgeText: { color: "#f59e0b", fontSize: 10, fontWeight: "bold" },
    fraudGrid: { flexDirection: "row", justifyContent: "space-between", gap: 6 },
    fraudGridItem: {
        flex: 1,
        backgroundColor: "#161e2e",
        padding: 8,
        borderRadius: 8,
        alignItems: "center",
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    fraudGridLabel: { color: "#64748b", fontSize: 10, marginBottom: 2 },
    fraudGridValue: { color: "#fff", fontSize: 13, fontWeight: "bold" },
    fraudAlertBadge: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: "rgba(239, 68, 68, 0.15)",
        padding: 8,
        borderRadius: 8,
        marginTop: 10,
        borderWidth: 1,
        borderColor: "rgba(239, 68, 68, 0.4)",
    },
    fraudAlertText: { color: "#f87171", fontSize: 11, fontWeight: "600", flex: 1 },
    coinEarningsSummaryBox: {
        marginTop: 12,
        padding: 10,
        backgroundColor: "#111827",
        borderRadius: 10,
        borderWidth: 1,
        borderColor: "#1f2937",
    },
    coinEarningsHeader: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 8,
    },
    coinEarningsTitle: { color: "#e2e8f0", fontSize: 12, fontWeight: "700" },
    totalEarnedLabel: { color: "#94a3b8", fontSize: 11 },
    coinGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    coinGridItem: {
        width: "48%",
        backgroundColor: "#161e2e",
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    coinGridLabel: { color: "#94a3b8", fontSize: 11 },
    coinGridValue: { color: "#fff", fontSize: 15, fontWeight: "bold" },
    coinGridSub: { color: "#64748b", fontSize: 10, marginTop: 1 },
    adminAddedBanner: {
        marginTop: 8,
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: "rgba(250, 204, 21, 0.35)",
        backgroundColor: "rgba(250, 204, 21, 0.08)",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    adminAddedTitle: { color: "#facc15", fontSize: 12, fontWeight: "700" },
    adminAddedSub: { color: "#fde047", fontSize: 10, opacity: 0.85 },
    adminAddedValue: { color: "#facc15", fontSize: 13, fontWeight: "bold" },
    viewHistoryBtn: {
        marginTop: 12,
        backgroundColor: "#1e293b",
        borderRadius: 8,
        paddingVertical: 10,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: "#334155",
    },
    viewHistoryBtnText: { color: "#38bdf8", fontSize: 12, fontWeight: "700" },

    // Action Modals
    modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "center", padding: 20 },
    modalContent: { backgroundColor: "#1e293b", padding: 20, borderRadius: 15, borderWidth: 1, borderColor: "#334155" },
    modalTitle: { color: "#fff", fontSize: 18, fontWeight: "bold", marginBottom: 15 },
    modalInput: { backgroundColor: "#0f172a", color: "#fff", padding: 12, borderRadius: 10, marginBottom: 15, borderWidth: 1, borderColor: "#334155" },
    modalButtons: { flexDirection: "row", gap: 10 },
    cancelBtn: { flex: 1, backgroundColor: "#475569", padding: 12, borderRadius: 10, alignItems: "center" },
    saveBtn: { flex: 1, backgroundColor: "#3b82f6", padding: 12, borderRadius: 10, alignItems: "center" },
    actionRow: { flexDirection: "row", gap: 10, alignItems: "center" },
    paidBtn: { flex: 1, backgroundColor: "#22c55e", padding: 10, borderRadius: 8, alignItems: "center" },
    rejectBtn: { flex: 1, backgroundColor: "#f97316", padding: 10, borderRadius: 8, alignItems: "center" },
    btnText: { color: "#fff", fontWeight: "bold" },

    // Fraud Modal
    fraudModalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.8)", justifyContent: "flex-end" },
    fraudModalContent: {
        backgroundColor: "#0f172a",
        borderTopLeftRadius: 22,
        borderTopRightRadius: 22,
        paddingHorizontal: 16,
        paddingTop: 18,
        height: "88%",
        borderTopWidth: 1,
        borderColor: "#1e293b",
    },
    fraudModalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
    fraudModalTitle: { color: "#fff", fontSize: 17, fontWeight: "bold" },
    fraudModalSub: { color: "#94a3b8", fontSize: 12, marginTop: 2 },
    fraudCloseBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: "#1e293b",
        alignItems: "center",
        justifyContent: "center",
    },
    modalTabBar: {
        flexDirection: "row",
        backgroundColor: "#161e2e",
        padding: 4,
        borderRadius: 10,
        marginBottom: 12,
    },
    modalTabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center" },
    modalTabBtnActive: { backgroundColor: "#2563eb" },
    modalTabBtnText: { color: "#94a3b8", fontSize: 12, fontWeight: "600" },
    modalTabBtnTextActive: { color: "#fff", fontWeight: "700" },
    fraudScroll: { flex: 1 },
    cleanReconcileCard: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: "#161e2e",
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: "#1e293b",
        marginBottom: 12,
    },
    cleanReconcileCol: { flex: 1, alignItems: "center" },
    cleanReconcileLabel: { color: "#94a3b8", fontSize: 11 },
    cleanReconcileVal: { fontSize: 15, fontWeight: "bold", marginTop: 2 },
    cleanReconcileSub: { color: "#64748b", fontSize: 10, marginTop: 1 },
    cleanReconcileSign: { color: "#64748b", fontSize: 16, fontWeight: "bold", marginHorizontal: 4 },
    watchHeroCard: {
        backgroundColor: "rgba(14, 165, 233, 0.12)",
        borderColor: "rgba(56, 189, 248, 0.45)",
        borderWidth: 1,
        borderRadius: 12,
        padding: 12,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        marginBottom: 12,
    },
    watchHeroLeft: { flexDirection: "row", alignItems: "center", flex: 1, marginRight: 8 },
    watchHeroTitle: { color: "#fff", fontSize: 13, fontWeight: "bold" },
    watchHeroSub: { color: "#94a3b8", fontSize: 11, marginTop: 2 },
    watchHeroCoins: { color: "#38bdf8", fontSize: 14, fontWeight: "bold" },
    coinSourcesGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
    coinSourceCard: {
        width: "48%",
        backgroundColor: "#161e2e",
        padding: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    coinSourceCardLabel: { color: "#94a3b8", fontSize: 11 },
    coinSourceCardVal: { fontSize: 15, fontWeight: "bold", marginTop: 2 },
    coinSourceCardSub: { color: "#64748b", fontSize: 10, marginTop: 2 },
    filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 },
    filterChip: {
        backgroundColor: "#161e2e",
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    filterChipActive: { backgroundColor: "#2563eb", borderColor: "#3b82f6" },
    filterChipText: { color: "#94a3b8", fontSize: 11, fontWeight: "600" },
    filterChipTextActive: { color: "#fff" },
    fraudListHeader: { color: "#e2e8f0", fontSize: 13, fontWeight: "700", marginBottom: 8 },
    emptyFraudBox: {
        backgroundColor: "#161e2e",
        borderRadius: 12,
        padding: 24,
        alignItems: "center",
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    emptyFraudText: { color: "#94a3b8", fontSize: 12, marginTop: 8, textAlign: "center" },
    txCard: {
        backgroundColor: "#161e2e",
        borderRadius: 10,
        padding: 10,
        marginBottom: 8,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    txCardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    txCardTitle: { fontSize: 12, fontWeight: "bold" },
    txCardDate: { color: "#94a3b8", fontSize: 11, marginTop: 1 },
    txCardAmount: { fontSize: 14, fontWeight: "bold" },
    txCardBalance: { color: "#64748b", fontSize: 10, marginTop: 2 },
    fraudOverviewBox: {
        backgroundColor: "#161e2e",
        borderRadius: 12,
        padding: 12,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    fraudOverviewRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginVertical: 3 },
    fraudOverviewLabel: { color: "#94a3b8", fontSize: 12 },
    fraudOverviewVal: { color: "#fff", fontSize: 13, fontWeight: "bold", maxWidth: "60%" },
    fraudHistoryCard: {
        backgroundColor: "#161e2e",
        borderRadius: 12,
        padding: 12,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    fraudHistoryCardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    fraudCoinsText: { color: "#fff", fontSize: 14, fontWeight: "bold" },
    fraudRupeesText: { color: "#10b981", fontSize: 13, fontWeight: "bold", marginLeft: 6 },
    fraudStatusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1 },
    fraudStatusText: { fontSize: 11, fontWeight: "bold" },
});
