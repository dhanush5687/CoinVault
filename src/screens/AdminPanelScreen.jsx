import React, { useEffect, useState } from "react";
import {
    View,
    Text,
    StyleSheet,
    FlatList,
    TouchableOpacity,
    RefreshControl,
    ActivityIndicator,
    Alert,
    Image,
    Linking,
    Platform,
    TextInput,
    Switch,
    Modal,
    ScrollView,
    BackHandler,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import database from "@react-native-firebase/database";
import Clipboard from "@react-native-clipboard/clipboard";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import { supabase } from "../config/supabase";
import { signOut } from "../services/supabaseService";
import { getQuizConfig, saveQuizConfig, fetchQuestionsFromApi } from "../services/quizService";
import {
    GAME_DEFINITIONS,
    DEFAULT_GAMES_CONFIG,
    getGamesConfig,
    saveGamesConfig,
} from "../services/gameService";
import { formatScreenTime, getLocalDateKey } from "../services/screenTimeService";
import {
    FAKE_REQUEST_REASON,
    FAKE_REQUEST_STATUS,
    isFakeRequestRecord,
    isPayPalRequest,
} from "../utils/paymentRequestHelpers";
import {
    clearAdminSession,
    subscribeAdminSessionDisplacement,
} from "../services/adminSessionService";
import { registerAdminPushToken } from "../services/pushNotificationService";
import {
    DEFAULT_FUTURE_CONFIG,
    extractPackageNameFromUrl,
    fetchPlayStoreAppMeta,
    getFutureConfig,
    getInstallTrackingLogs,
    saveFutureConfig,
} from "../services/futureService";
import {
    getInstalledVersionInfo,
    getAppVersionConfig,
    saveAppVersionConfig,
    fetchPlayStoreVersion,
    openPlayStore,
    compareVersions,
} from "../services/appUpdateService";

const classifyAdminTxSource = (t) => {
    const type = String(t?.transaction_type || "").toLowerCase();
    const desc = String(t?.description || "").toLowerCase();
    const amt = parseInt(t?.amount, 10) || 0;

    if (type.includes("refund") || desc.includes("refund")) {
        return { key: "refund", icon: "↩️", label: "Withdrawal Refund", color: "#38bdf8" };
    }
    if (type.includes("withdraw")) {
        return { key: "withdraw", icon: "💸", label: "Withdrawal", color: "#f87171" };
    }
    if (type.includes("quiz") || desc.includes("quiz")) {
        if (amt < 0 || type.includes("penalty") || desc.includes("wrong") || desc.includes("penalty")) {
            return { key: "quiz_penalty", icon: "⚠️", label: "Quiz Penalty (-)", color: "#ef4444" };
        }
        return { key: "quiz_reward", icon: "🧠", label: "Quiz Reward (+)", color: "#22c55e" };
    }
    if (type.includes("admin") || type.includes("manual") || desc.includes("admin") || desc.includes("edit")) {
        return { key: "admin", icon: "👑", label: "Admin Added", color: "#facc15" };
    }
    if (type.includes("game") || desc.includes("game complete") || desc.includes("completed ")) {
        return { key: "game", icon: "🎮", label: "Play Games Reward", color: "#ec4899" };
    }
    if (type.includes("install") || desc.includes("app install task")) {
        return { key: "install_app", icon: "📲", label: "Install App Task", color: "#22c55e" };
    }
    if (type.includes("daily") || desc.includes("daily") || desc.includes("spin") || desc.includes("bonus")) {
        return { key: "daily", icon: "🎁", label: "Daily Spin Bonus", color: "#f59e0b" };
    }
    if (type.includes("ad reward") || type.includes("rewarded ad") || desc.includes("watched") || desc.includes("rewarded ad") || desc.includes("ad reward")) {
        return { key: "watch", icon: "📺", label: "Watch & Earn Ad", color: "#38bdf8" };
    }
    return { key: "other", icon: "🪙", label: t?.transaction_type || "Other Credit", color: "#94a3b8" };
};

const summarizeCoinSources = (txList, fbAdminCoins, currentBalance, totalWithdrawnCoins) => {
    let watchCoins = 0;
    let watchCount = 0;
    let dailyBonusCoins = 0;
    let dailyBonusCount = 0;
    let quizRewardCoins = 0;
    let quizRewardCount = 0;
    let quizPenaltyCoins = 0;
    let quizPenaltyCount = 0;
    let loggedAdminCoins = 0;
    let loggedAdminCount = 0;
    let gameCoins = 0;
    let gameCount = 0;
    let refundCoins = 0;
    let otherCoins = 0;

    (txList || []).forEach((t) => {
        const amt = parseInt(t.amount, 10) || 0;
        const src = classifyAdminTxSource(t);
        if (src.key === "watch") {
            watchCoins += amt;
            watchCount += 1;
        } else if (src.key === "daily") {
            dailyBonusCoins += amt;
            dailyBonusCount += 1;
        } else if (src.key === "game") {
            gameCoins += amt;
            gameCount += 1;
        } else if (src.key === "quiz_reward") {
            quizRewardCoins += Math.max(0, amt);
            quizRewardCount += 1;
        } else if (src.key === "quiz_penalty") {
            quizPenaltyCoins += Math.abs(amt);
            quizPenaltyCount += 1;
        } else if (src.key === "admin") {
            loggedAdminCoins += amt;
            loggedAdminCount += 1;
        } else if (src.key === "refund") {
            refundCoins += amt;
        } else if (amt > 0) {
            otherCoins += amt;
        }
    });

    const quizCoins = quizRewardCoins - quizPenaltyCoins;
    const quizCount = quizRewardCount + quizPenaltyCount;
    const adminCoins = Math.max(loggedAdminCoins, parseInt(fbAdminCoins || 0, 10) || 0);
    const adminCount = Math.max(loggedAdminCount, adminCoins > 0 ? 1 : 0);
    const loggedTasksTotal = watchCoins + dailyBonusCoins + gameCoins + quizCoins + adminCoins + otherCoins;
    const totalEarnedCoins = Math.max(loggedTasksTotal, (parseFloat(currentBalance) || 0) + (parseFloat(totalWithdrawnCoins) || 0));

    if (totalEarnedCoins > loggedTasksTotal) {
        const diff = totalEarnedCoins - loggedTasksTotal;
        if (watchCoins === 0 && diff > 0) {
            watchCoins = diff;
            watchCount = Math.floor(diff / 10);
        } else {
            otherCoins += diff;
        }
    }

    return {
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
        refundCoins,
        otherCoins,
        totalEarnedCoins,
    };
};

const isVisibleAdminUserRecord = (val, usersMap, nowMs = Date.now()) => {
    if (!val || typeof val !== "object" || val.deleted === true) return false;
    const hasIdentity = Boolean(
        (val.email && val.email !== "N/A") ||
        (val.name && val.name !== "No Name") ||
        (val.mobile && val.mobile !== "N/A")
    );
    // Hide legacy empty device-mirror nodes (e.g. linkedUuid with no name/email/mobile)
    if (val.linkedUuid && !hasIdentity && !val.isDeviceGuard) {
        return false;
    }
    if (val.isDeviceGuard === true) {
        if (val.linkedUuid && usersMap?.[val.linkedUuid] && usersMap[val.linkedUuid]?.deleted !== true) {
            return false;
        }
        if (!val.email && !val.name) {
            const until = parseInt(val.phoneLoginBlockedUntil || 0, 10) || 0;
            return Boolean(val.phoneLoginBlocked === true || until > nowMs);
        }
    }
    return true;
};

export default function AdminPanelScreen({ navigation }) {
    const [activeTab, setActiveTab] = useState("Pending");
    const [data, setData] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [userCounts, setUserCounts] = useState({ total: 0, active: 0, recent: 0, inactive: 0, blocked: 0, duplicates: 0, totalLogins: 0, totalLogouts: 0, totalScreenTimeSeconds: 0 });
    const [userFilter, setUserFilter] = useState("all"); // "all" | "active" | "inactive" | "duplicates" | "blocked"
    const [selectedDuplicateIds, setSelectedDuplicateIds] = useState([]);

    // Modal States
    const [modalVisible, setModalVisible] = useState(false);
    const [modalTitle, setModalTitle] = useState("");
    const [modalValue, setModalValue] = useState("");
    const [currentEditItem, setCurrentEditItem] = useState(null);
    const [modalType, setModalType] = useState(""); // "coins" or "message" or "addMessage"
    const [selectedChatUser, setSelectedChatUser] = useState(null);
    const [selectedUserForFraud, setSelectedUserForFraud] = useState(null);
    const [fraudModalTab, setFraudModalTab] = useState("coins"); // "coins" or "withdrawals"
    const [coinFilter, setCoinFilter] = useState("all"); // "all", "watch", "daily", "quiz"
    const [liveUserTransactions, setLiveUserTransactions] = useState([]);
    const [loadingTx, setLoadingTx] = useState(false);

    // Fetch fresh transactions when inspecting a user for full coin & fraud audit
    useEffect(() => {
        if (selectedUserForFraud) {
            setFraudModalTab("coins");
            setCoinFilter("all");
            fetchFreshUserTransactions(selectedUserForFraud);
        } else {
            setLiveUserTransactions([]);
        }
    }, [selectedUserForFraud]);

    const fetchFreshUserTransactions = async (user) => {
        if (!user || !user.id) return;
        setLoadingTx(true);
        try {
            const { data } = await supabase
                .from("wallet_transactions")
                .select("*")
                .eq("user_id", user.id)
                .order("created_at", { ascending: false });
            if (data && data.length > 0) {
                setLiveUserTransactions(data);
            } else {
                setLiveUserTransactions(user.transactions || []);
            }
        } catch (_) {
            setLiveUserTransactions(user.transactions || []);
        } finally {
            setLoadingTx(false);
        }
    };

    // Quiz Controller States (Admin)
    const [quizApiUrl, setQuizApiUrl] = useState("");
    const [quizUseApi, setQuizUseApi] = useState(false);
    const [quizRewardPoints, setQuizRewardPoints] = useState("1");
    const [quizPenaltyPoints, setQuizPenaltyPoints] = useState("1");
    const [quizTesting, setQuizTesting] = useState(false);
    const [quizSaving, setQuizSaving] = useState(false);

    // App Version & Force Update States (Admin)
    const [installedAppInfo] = useState(getInstalledVersionInfo());
    const [latestVersionInput, setLatestVersionInput] = useState("1.8");
    const [latestVersionCodeInput, setLatestVersionCodeInput] = useState("3");
    const [minRequiredVersionInput, setMinRequiredVersionInput] = useState("1.7");
    const [minRequiredVersionCodeInput, setMinRequiredVersionCodeInput] = useState("3");
    const [forceUpdateInput, setForceUpdateInput] = useState(false);
    const [updateTitleInput, setUpdateTitleInput] = useState("Update Available 🚀");
    const [updateMessageInput, setUpdateMessageInput] = useState("A new version of CoinVault is available on Google Play Store. Please update the app to continue.");
    const [releaseNotesInput, setReleaseNotesInput] = useState("• Real ads playback & continuous ad marathon\n• Performance enhancements & bug fixes\n• Security & wallet improvements");
    const [playStoreUrlInput, setPlayStoreUrlInput] = useState(`market://details?id=${installedAppInfo.bundleId}`);
    const [versionSaving, setVersionSaving] = useState(false);
    const [checkingPlayStore, setCheckingPlayStore] = useState(false);
    const [playStoreLiveVer, setPlayStoreLiveVer] = useState(null);

    // Games Control State
    const [gamesEnabledInput, setGamesEnabledInput] = useState(true);
    const [gamesRewardInput, setGamesRewardInput] = useState(String(DEFAULT_GAMES_CONFIG.rewardCoins));
    const [gamesDailyMaxInput, setGamesDailyMaxInput] = useState(String(DEFAULT_GAMES_CONFIG.dailyMaxRewards));
    const [gamesToggleMap, setGamesToggleMap] = useState({ ...DEFAULT_GAMES_CONFIG.games });
    const [gamesSaving, setGamesSaving] = useState(false);

    // Get Your Future & Install Apps Control State
    const [futureEnabledInput, setFutureEnabledInput] = useState(DEFAULT_FUTURE_CONFIG.enabled);
    const [futureButtonsInput, setFutureButtonsInput] = useState(DEFAULT_FUTURE_CONFIG.buttons);
    const [installTasksInput, setInstallTasksInput] = useState(DEFAULT_FUTURE_CONFIG.installTasks);
    const [installTrackingLogs, setInstallTrackingLogs] = useState([]);
    const [futureSaving, setFutureSaving] = useState(false);
    const [newBtnTitle, setNewBtnTitle] = useState("");
    const [newBtnSubtitle, setNewBtnSubtitle] = useState("");
    const [newBtnUrl, setNewBtnUrl] = useState("");
    const [newBtnBadge, setNewBtnBadge] = useState("");
    const [newTaskName, setNewTaskName] = useState("");
    const [newTaskUrl, setNewTaskUrl] = useState("");
    const [newTaskPkg, setNewTaskPkg] = useState("");
    const [newTaskCoins, setNewTaskCoins] = useState("50");
    const [newTaskKeepDays, setNewTaskKeepDays] = useState("7");
    const [newTaskDesc, setNewTaskDesc] = useState("");

    // 🛡️ Enforce Server-Side Admin Authorization (F-12)
    useEffect(() => {
        let isMounted = true;
        const verifyAdmin = async () => {
            const { isCurrentUserAdmin } = require("../services/supabaseService");
            const isAdmin = await isCurrentUserAdmin().catch(() => false);
            if (!isAdmin && isMounted) {
                Alert.alert(
                    "Unauthorized",
                    "You do not have administrative privileges to access this area.",
                    [{
                        text: "OK",
                        onPress: () => navigation.reset({
                            index: 0,
                            routes: [{ name: "MainTabs" }]
                        })
                    }]
                );
            }
        };
        verifyAdmin();
        registerAdminPushToken().catch(() => {});

        let forcedOut = false;
        const unsubscribeAdminDisplacement = subscribeAdminSessionDisplacement(async () => {
            if (!isMounted || forcedOut) return;
            forcedOut = true;
            await clearAdminSession({ clearRemote: false });
            await signOut().catch(() => {});
            Alert.alert(
                "Logged Out",
                "Another device just signed in to Admin. Only one Admin device can stay logged in at a time.",
                [
                    {
                        text: "OK",
                        onPress: () =>
                            navigation.reset({
                                index: 0,
                                routes: [{ name: "Login" }],
                            }),
                    },
                ],
                { cancelable: false }
            );
        });
        database().ref("/users").once("value").then((snap) => {
            if (!isMounted || !snap.exists()) return;
            const usersVal = snap.val() || {};
            const nowMs = Date.now();
            const entries = Object.values(usersVal).filter((u) => isVisibleAdminUserRecord(u, usersVal, nowMs));
            const total = entries.length;
            const blocked = entries.filter((u) => {
                const until = parseInt(u?.phoneLoginBlockedUntil || 0, 10) || 0;
                return Boolean(u?.phoneLoginBlocked === true || until > nowMs);
            }).length;
            const totalLogins = entries.reduce((sum, u) => {
                const count = u.loginCount !== undefined && u.loginCount !== null ? parseInt(u.loginCount, 10) || 0 : (u.lastLogin || u.lastActive ? 1 : 0);
                return sum + Math.max(0, count);
            }, 0);
            const totalLogouts = entries.reduce((sum, u) => {
                const count = u.logoutCount !== undefined && u.logoutCount !== null ? parseInt(u.logoutCount, 10) || 0 : (u.lastLogout ? 1 : 0);
                return sum + Math.max(0, count);
            }, 0);
            setUserCounts((prev) => ({
                ...prev,
                total: prev.total || total,
                blocked: prev.total === 0 ? blocked : prev.blocked,
                totalLogins: prev.total === 0 ? totalLogins : prev.totalLogins,
                totalLogouts: prev.total === 0 ? totalLogouts : prev.totalLogouts,
            }));
        }).catch(() => {});
        return () => {
            isMounted = false;
            unsubscribeAdminDisplacement();
        };
    }, []);

    useEffect(() => {
        setSelectedDuplicateIds([]);
        fetchData();
    }, [activeTab]);

    // 🛡️ Hardware Back Button Handler for Admin
    useEffect(() => {
        const onBackPress = () => {
            if (selectedUserForFraud) {
                setSelectedUserForFraud(null);
                return true;
            }
            if (modalVisible) {
                setModalVisible(false);
                return true;
            }
            if (activeTab !== "Pending") {
                setActiveTab("Pending");
                return true;
            }
            Alert.alert(
                "Exit Admin Panel",
                "Do you want to log out or exit the app?",
                [
                    { text: "Cancel", style: "cancel" },
                    {
                        text: "Logout",
                        style: "destructive",
                        onPress: async () => {
                            await clearAdminSession({ clearRemote: true });
                            await signOut().catch(() => {});
                            navigation.reset({
                                index: 0,
                                routes: [{ name: "Login" }],
                            });
                        },
                    },
                    {
                        text: "Exit App",
                        onPress: () => BackHandler.exitApp(),
                    },
                ]
            );
            return true;
        };

        const subscription = BackHandler.addEventListener("hardwareBackPress", onBackPress);
        return () => subscription.remove();
    }, [modalVisible, selectedUserForFraud, activeTab]);

    const handleChatWithUser = (userItem) => {
        const targetUserName = userItem.full_name || userItem.name || userItem.mobile || userItem.email || "User";
        navigation.navigate("AdminChat", {
            userId: userItem.id,
            userName: targetUserName,
        });
    };

    const copyToClipboard = (text, label) => {
        Clipboard.setString(text);
        Alert.alert("Copied", `${label} copied to clipboard!`);
    };

    const fetchData = async () => {
        setLoading(true);
        try {
            if (activeTab === "Quiz") {
                const config = await getQuizConfig();
                setQuizApiUrl(config.apiUrl || "");
                setQuizUseApi(!!config.useApi);
                setQuizRewardPoints(String(typeof config.rewardPoints === "number" ? config.rewardPoints : 2));
                setQuizPenaltyPoints(String(typeof config.penaltyPoints === "number" ? config.penaltyPoints : 1));
                setLoading(false);
                setRefreshing(false);
                return;
            }

            if (activeTab === "Games") {
                const gCfg = await getGamesConfig();
                setGamesEnabledInput(gCfg.enabled !== false);
                setGamesRewardInput(String(gCfg.rewardCoins ?? 10));
                setGamesDailyMaxInput(String(gCfg.dailyMaxRewards ?? 0));
                setGamesToggleMap({ ...DEFAULT_GAMES_CONFIG.games, ...(gCfg.games || {}) });
                setLoading(false);
                setRefreshing(false);
                return;
            }

            if (activeTab === "Future") {
                const [fCfg, logs] = await Promise.all([
                    getFutureConfig(),
                    getInstallTrackingLogs(),
                ]);
                setFutureEnabledInput(fCfg.enabled === true);
                setFutureButtonsInput(fCfg.buttons || DEFAULT_FUTURE_CONFIG.buttons);
                setInstallTasksInput(fCfg.installTasks || DEFAULT_FUTURE_CONFIG.installTasks);
                setInstallTrackingLogs(logs || []);
                setLoading(false);
                setRefreshing(false);
                return;
            }

            if (activeTab === "Version") {
                await fetchVersionConfig();
                setLoading(false);
                setRefreshing(false);
                return;
            }

            if (activeTab === "Users" || activeTab === "Blocked" || activeTab === "Duplicates") {
                const usersSnap = await database().ref("/users").once("value");
                const walletsSnap = await database().ref("/wallets").once("value");
                const withdrawSnap = await database().ref("/withdraw_requests").once("value");

                if (usersSnap.exists()) {
                    const usersObj = usersSnap.val();
                    const walletsObj = walletsSnap.exists() ? walletsSnap.val() : {};
                    const withdrawObj = withdrawSnap.exists() ? withdrawSnap.val() : {};

                    // Also fetch Supabase profiles to enrich any missing fields (name, mobile, upi, country, timestamps)
                    let supabaseProfiles = {};
                    try {
                        const { data: profiles } = await supabase
                            .from("profiles")
                            .select("*");
                        if (profiles) {
                            profiles.forEach(p => {
                                supabaseProfiles[p.id] = p;
                            });
                        }
                    } catch (_) {}

                    // Build user -> latest UPI map from withdraw_requests
                    const userToUpi = {};
                    Object.values(withdrawObj).forEach(req => {
                        if (req.upi && req.upi !== "N/A") {
                            if (req.userId) userToUpi[req.userId] = req.upi;
                            if (req.deviceId) userToUpi[req.deviceId] = req.upi;
                            if (req.mobile) userToUpi[req.mobile] = req.upi;
                        }
                    });

                    // Build list of all withdrawal requests for fraud analysis
                    const allWithdrawals = Object.keys(withdrawObj).map(key => ({
                        id: key,
                        ...withdrawObj[key]
                    }));

                    // Fetch wallet transactions from Supabase to compute full watch coins and coin sources
                    let allWalletTransactions = [];
                    try {
                        const { data: txData } = await supabase
                            .from("wallet_transactions")
                            .select("id, user_id, transaction_type, amount, balance_after, description, created_at")
                            .order("created_at", { ascending: false });
                        if (txData) allWalletTransactions = txData;
                    } catch (_) {}

                    const nowMs = Date.now();
                    const usersList = Object.keys(usersObj).filter((key) => {
                        return isVisibleAdminUserRecord(usersObj[key], usersObj, nowMs);
                    }).map((key) => {
                        const val = usersObj[key];
                        const devKey = val.deviceInfo?.deviceId || val.deviceId || val.guardDeviceId;
                        const linkedGuard = (devKey && usersObj[devKey]?.isDeviceGuard)
                            ? usersObj[devKey]
                            : null;
                        const walletData = walletsObj[key] || {};
                        const sp = supabaseProfiles[key] || {};
                        const upiCandidate = val.upi || sp.upi_id || val.upi_id || userToUpi[key] || (val.mobile && userToUpi[val.mobile]) || "N/A";

                        // Collect and match all withdrawals for this user across ID, mobile, email, device
                        const userMobile = val.mobile || sp.mobile || sp.phone;
                        const userEmail = val.email || sp.email;
                        const userDeviceId = val.deviceInfo?.uniqueId || val.deviceId;

                        const userWithdrawals = allWithdrawals.filter(req => {
                            if (req.userId && (req.userId === key || req.userId === sp.id)) return true;
                            if (userDeviceId && req.deviceId && req.deviceId === userDeviceId) return true;
                            if (userMobile && req.mobile && req.mobile === userMobile) return true;
                            if (userEmail && req.email && req.email.toLowerCase() === userEmail.toLowerCase()) return true;
                            return false;
                        });

                        // Sort user withdrawals: newest first
                        userWithdrawals.sort((a, b) => {
                            const timeA = a.paidAt ? new Date(a.paidAt).getTime() : (a.timestamp || 0);
                            const timeB = b.paidAt ? new Date(b.paidAt).getTime() : (b.timestamp || 0);
                            return timeB - timeA;
                        });

                        // 1. Calculate withdrawals stats
                        const paidList = userWithdrawals.filter(w => w.status === "Paid");
                        const pendingList = userWithdrawals.filter(w => w.status === "Pending");
                        const refundedList = userWithdrawals.filter(w => w.status === "Refunded" || w.status === "Rejected");
                        const totalPaidCoins = paidList.reduce((acc, curr) => acc + (parseInt(curr.coins) || 0), 0);
                        const totalPendingCoins = pendingList.reduce((acc, curr) => acc + (parseInt(curr.coins) || 0), 0);
                        const totalRequestedCoins = userWithdrawals.reduce((acc, curr) => acc + (parseInt(curr.coins) || 0), 0);

                        // Distinct payout accounts used
                        const upiSet = new Set();
                        userWithdrawals.forEach(w => {
                            if (w.upi && w.upi !== "N/A") upiSet.add(w.upi.trim().toLowerCase());
                        });

                        // 2. Resolve single source of truth for current wallet balance
                        const currentBalance = (walletData.balance !== undefined && walletData.balance !== null)
                            ? (parseFloat(walletData.balance) || 0)
                            : ((sp.wallet_balance !== undefined && sp.wallet_balance !== null)
                                ? (parseFloat(sp.wallet_balance) || 0)
                                : (parseFloat(val.wallet_balance || val.balance || 0)));

                        // 3. Filter transactions for this user
                        const userTransactions = allWalletTransactions.filter(t => {
                            if (t.user_id && (t.user_id === key || t.user_id === sp.id)) return true;
                            return false;
                        });

                        // 4. Breakdown of coin sources from logged transactions (including Quiz +2 vs -1 penalty)
                        const totalWithdrawnCoins = totalPaidCoins + totalPendingCoins;
                        const summary = summarizeCoinSources(
                            userTransactions,
                            walletData.adminAddedCoins || 0,
                            currentBalance,
                            totalWithdrawnCoins
                        );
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
                            adminCoins: resolvedAdminCoins,
                            adminCount: resolvedAdminCount,
                            refundCoins: loggedRefundCoins,
                            otherCoins,
                            totalEarnedCoins,
                        } = summary;

                        const resolvedCreatedAt = val.createdAt || val.created_at || sp.created_at || val.timestamp || null;
                        const resolvedLastLogin = val.lastLogin || sp.last_login || val.lastActive || null;
                        const resolvedLastActive = val.lastActive || sp.last_active_at || val.lastLogin || sp.last_login || resolvedCreatedAt || null;
                        const resolvedLastLogout = val.lastLogout || sp.last_logout || null;

                        const lastActiveMs = parseTimestampMs(resolvedLastActive);
                        const lastLoginMs = parseTimestampMs(resolvedLastLogin);
                        const lastLogoutMs = parseTimestampMs(resolvedLastLogout);
                        const lastActivityMs = Math.max(lastActiveMs, lastLoginMs, parseTimestampMs(resolvedCreatedAt));

                        let isLoggedIn = Boolean(lastLoginMs || lastActiveMs);
                        if (val.authStatus === "Logged Out" || val.isLoggedIn === false) {
                            isLoggedIn = lastLoginMs > lastLogoutMs && lastActiveMs > lastLogoutMs;
                        } else if (lastLogoutMs > 0 && lastLogoutMs >= Math.max(lastLoginMs, lastActiveMs)) {
                            isLoggedIn = false;
                        } else if (typeof val.isLoggedIn === "boolean") {
                            isLoggedIn = val.isLoggedIn;
                        }

                        const loginCount =
                            val.loginCount !== undefined && val.loginCount !== null
                                ? Math.max(0, parseInt(val.loginCount, 10) || 0)
                                : (lastLoginMs > 0 ? 1 : 0);
                        const logoutCount =
                            val.logoutCount !== undefined && val.logoutCount !== null
                                ? Math.max(0, parseInt(val.logoutCount, 10) || 0)
                                : (lastLogoutMs > 0 ? 1 : 0);

                        const todayKey = getLocalDateKey();
                        const screenTimeSeconds = Math.max(0, parseInt(val.screenTimeSeconds || sp.screen_time_seconds || 0, 10) || 0);
                        const todayScreenTimeSeconds =
                            val.screenTimeDate === todayKey
                                ? Math.max(0, parseInt(val.screenTimeTodaySeconds || 0, 10) || 0)
                                : 0;
                        const lastSessionSeconds = Math.max(0, parseInt(val.lastSessionSeconds || 0, 10) || 0);
                        const currentScreen = val.currentScreen || null;

                        const activityInfo = classifyUserActivity(lastActivityMs, isLoggedIn);
                        const blockedUntilMs = Math.max(
                            parseInt(val.phoneLoginBlockedUntil || 0, 10) || 0,
                            parseInt(linkedGuard?.phoneLoginBlockedUntil || 0, 10) || 0
                        );
                        const isDeviceBlocked = Boolean(
                            val.phoneLoginBlocked === true ||
                            linkedGuard?.phoneLoginBlocked === true ||
                            blockedUntilMs > Date.now()
                        );

                        return {
                            id: key,
                            ... (typeof val === 'object' ? val : { rawData: val }),
                            name: val.name || val.display_name || sp.display_name || "No Name",
                            email: val.email || sp.email || "N/A",
                            mobile: val.mobile || val.boundMobile || sp.mobile || sp.phone || "N/A",
                            isDeviceBlocked,
                            blockedUntilMs,
                            phoneMultipleTryCount: Math.max(
                                parseInt(val.phoneMultipleTryCount || 0, 10) || 0,
                                parseInt(linkedGuard?.phoneMultipleTryCount || 0, 10) || 0
                            ),
                            lastBlockedReason: val.lastBlockedReason || linkedGuard?.lastBlockedReason || null,
                            lastAttemptMobile: val.lastAttemptMobile || linkedGuard?.lastAttemptMobile || null,
                            upi: upiCandidate,
                            country: val.country || sp.country || val.deviceInfo?.country || "India",
                            deviceInfo: val.deviceInfo || sp.device_info || sp.deviceInfo || null,
                            createdAt: resolvedCreatedAt,
                            lastActive: resolvedLastActive,
                            lastLogin: resolvedLastLogin,
                            lastLogout: resolvedLastLogout,
                            loginCount,
                            logoutCount,
                            screenTimeSeconds,
                            todayScreenTimeSeconds,
                            lastSessionSeconds,
                            currentScreen,
                            lastActivityMs,
                            isLoggedIn,
                            activityTier: activityInfo.tier,
                            activityLabel: activityInfo.label,
                            activityColor: activityInfo.color,
                            walletBalance: currentBalance,
                            withdrawals: userWithdrawals,
                            withdrawStats: {
                                total: userWithdrawals.length,
                                paid: paidList.length,
                                pending: pendingList.length,
                                refunded: refundedList.length,
                                totalPaidCoins,
                                totalPendingCoins,
                                totalRequestedCoins,
                                multiUpiCount: upiSet.size,
                                upiAccounts: Array.from(upiSet)
                            },
                            coinStats: {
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
                                adminCoins: resolvedAdminCoins,
                                adminCount: resolvedAdminCount,
                                lastAdminEditAt: walletData.lastAdminEditAt || null,
                                lastAdminDelta: parseInt(walletData.lastAdminDelta || 0, 10) || 0,
                                refundCoins: loggedRefundCoins,
                                otherCoins,
                                totalEarnedCoins,
                                currentBalance,
                                totalPaidCoins,
                                totalPendingCoins
                            },
                            transactions: userTransactions
                        };
                    });

                    // Annotate duplicate accounts (device mirror, mobile, email, IP, username, location, deviceId)
                    const isUuidKey = (valId) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(valId || ""));
                    const scorePrimary = (u) => {
                        let s = 0;
                        if (isUuidKey(u.id)) s += 1e15;
                        s += (parseFloat(u.walletBalance) || 0) * 1e9;
                        s += (parseInt(u.withdrawStats?.total || 0, 10) || 0) * 1e10;
                        s += (u.lastActivityMs || 0);
                        return s;
                    };

                    const usersByIdMap = {};
                    usersList.forEach(u => {
                        u.duplicateReasons = [];
                        usersByIdMap[u.id] = u;
                    });

                    const flagDuplicate = (dupUser, primaryId, reasonText) => {
                        dupUser.isDuplicate = true;
                        if (!dupUser.duplicateOf) {
                            dupUser.duplicateOf = primaryId;
                        }
                        if (reasonText && !dupUser.duplicateReasons.includes(reasonText)) {
                            dupUser.duplicateReasons.push(reasonText);
                        }
                    };

                    // Pass 1: Legacy non-guard mirror entries explicitly pointing to an existing UUID record
                    usersList.forEach(u => {
                        if (!u.isDeviceGuard && u.linkedUuid && usersByIdMap[u.linkedUuid] && u.linkedUuid !== u.id) {
                            flagDuplicate(u, u.linkedUuid, "Device mirror of main account");
                        }
                    });

                    const markGroupDuplicates = (groups, reasonLabel) => {
                        Object.keys(groups).forEach(groupKey => {
                            const list = groups[groupKey];
                            if (!list || list.length <= 1) return;
                            const sorted = [...list].sort((a, b) => scorePrimary(b) - scorePrimary(a));
                            const primary = sorted.find(u => !u.linkedUuid) || sorted[0];
                            for (let i = 0; i < sorted.length; i += 1) {
                                const candidate = sorted[i];
                                if (candidate.id === primary.id) continue;
                                // Do not mark the primary owner of another already-selected primary
                                if (candidate.id === primary.duplicateOf) continue;
                                flagDuplicate(candidate, primary.id, `${reasonLabel} (${groupKey})`);
                            }
                        });
                    };

                    const normIp = (u) => {
                        const raw = String(u.deviceInfo?.ipAddress || u.deviceInfo?.ip || "").trim();
                        const low = raw.toLowerCase();
                        if (!raw || low === "n/a" || low === "unknown" || raw === "0.0.0.0") return "";
                        return raw;
                    };
                    const normName = (u) => {
                        const raw = String(u.full_name || u.name || "").trim().toLowerCase();
                        if (!raw || raw === "no name" || raw === "user" || raw === "n/a") return "";
                        return raw;
                    };
                    const normEmail = (u) => {
                        const raw = String(u.email || "").trim().toLowerCase();
                        if (!raw || raw === "n/a" || !raw.includes("@")) return "";
                        return raw;
                    };
                    const normLocation = (u) => {
                        const city = String(u.deviceInfo?.city || "").trim().toLowerCase();
                        const lat = parseFloat(u.deviceInfo?.latitude || 0) || 0;
                        const lon = parseFloat(u.deviceInfo?.longitude || 0) || 0;
                        if ((!city || city === "n/a") && lat === 0 && lon === 0) return "";
                        const coordKey = (lat !== 0 || lon !== 0) ? `${lat.toFixed(3)},${lon.toFixed(3)}` : "";
                        return [city && city !== "n/a" ? city : "", coordKey].filter(Boolean).join(" @ ");
                    };

                    const realUserRecords = usersList.filter(u => !u.isDeviceGuard);

                    // Pass 2: Same IP + Same User Name + Same Email + Same Location (combined exact signature)
                    const byCombinedIdentity = {};
                    realUserRecords.forEach(u => {
                        const ip = normIp(u);
                        const nm = normName(u);
                        const em = normEmail(u);
                        const loc = normLocation(u);
                        if (ip && nm && em && loc) {
                            const key = `${ip} | ${nm} | ${em} | ${loc}`;
                            if (!byCombinedIdentity[key]) byCombinedIdentity[key] = [];
                            byCombinedIdentity[key].push(u);
                        }
                    });
                    markGroupDuplicates(byCombinedIdentity, "Same IP, Name, Email & Location");

                    // Pass 3: Same normalized 10-digit mobile
                    const byMobile = {};
                    realUserRecords.forEach(u => {
                        const digits = String(u.mobile || "").replace(/\D/g, "");
                        if (digits.length >= 10) {
                            const key10 = digits.slice(-10);
                            if (!byMobile[key10]) byMobile[key10] = [];
                            byMobile[key10].push(u);
                        }
                    });
                    markGroupDuplicates(byMobile, "Duplicate mobile");

                    // Pass 4: Same email address
                    const byEmail = {};
                    realUserRecords.forEach(u => {
                        const em = normEmail(u);
                        if (em) {
                            if (!byEmail[em]) byEmail[em] = [];
                            byEmail[em].push(u);
                        }
                    });
                    markGroupDuplicates(byEmail, "Same email");

                    usersList.forEach(u => {
                        if (u.isDuplicate) {
                            u.duplicateReason = u.duplicateReasons.join(" • ");
                        }
                    });

                    // Sort: Active users at the top (most recently active first), inactive users at the bottom
                    usersList.sort((a, b) => {
                        if (a.activityTier !== b.activityTier) {
                            return a.activityTier - b.activityTier;
                        }
                        return (b.lastActivityMs || 0) - (a.lastActivityMs || 0);
                    });

                    const activeCount = usersList.filter(u => u.activityTier <= 1).length;
                    const recentCount = usersList.filter(u => u.activityTier === 2).length;
                    const inactiveCount = usersList.filter(u => u.activityTier >= 3).length;
                    const blockedUsersList = usersList.filter(u => u.isDeviceBlocked);
                    const duplicateUsersList = usersList.filter(u => u.isDuplicate);
                    const totalLogins = usersList.reduce((sum, u) => sum + (u.loginCount || 0), 0);
                    const totalLogouts = usersList.reduce((sum, u) => sum + (u.logoutCount || 0), 0);
                    const totalScreenTimeSeconds = usersList.reduce((sum, u) => sum + (u.screenTimeSeconds || 0), 0);

                    setUserCounts({
                        total: usersList.length,
                        active: activeCount,
                        recent: recentCount,
                        inactive: inactiveCount,
                        blocked: blockedUsersList.length,
                        duplicates: duplicateUsersList.length,
                        totalLogins,
                        totalLogouts,
                        totalScreenTimeSeconds,
                    });

                    setData(
                        activeTab === "Blocked"
                            ? blockedUsersList
                            : activeTab === "Duplicates"
                                ? duplicateUsersList
                                : usersList
                    );
                } else {
                    setUserCounts({ total: 0, active: 0, recent: 0, inactive: 0, blocked: 0, duplicates: 0, totalLogins: 0, totalLogouts: 0, totalScreenTimeSeconds: 0 });
                    setData([]);
                }
            } else if (activeTab === "Chats") {
                const snapshot = await database().ref("/chats").once("value");
                if (snapshot.exists()) {
                    const chatsObj = snapshot.val();
                    const chatList = Object.keys(chatsObj).map(userId => ({
                        id: userId,
                        ...chatsObj[userId].metadata
                    })).sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0));
                    setData(chatList);
                } else {
                    setData([]);
                }
            } else if (activeTab === "Messages") {
                const snapshot = await database().ref("/marqueeMessages/en").once("value");
                if (snapshot.exists()) {
                    const msgObj = snapshot.val();
                    const msgList = Object.keys(msgObj).map((key) => {
                        const val = msgObj[key];
                        if (typeof val === 'string') {
                            return { id: key, text: val, active: true };
                        }
                        return {
                            id: key,
                            text: val.text || "",
                            active: val.active !== false,
                            ...val
                        };
                    });
                    setData(msgList);
                } else {
                    setData([]);
                }
            } else {
                const snapshot = await database().ref("/withdraw_requests").once("value");
                const walletsSnap = await database().ref("/wallets").once("value");
                const usersSnap = await database().ref("/users").once("value");

                const walletsObj = walletsSnap.exists() ? walletsSnap.val() : {};
                const usersObj = usersSnap.exists() ? usersSnap.val() : {};

                // Create a mobile -> deviceId map for fallback
                const mobileToId = {};
                Object.keys(usersObj).forEach(id => {
                    const u = usersObj[id];
                    if (u.mobile) mobileToId[u.mobile] = id;
                });

                if (snapshot.exists()) {
                    const withdrawObj = snapshot.val();
                    const withdrawList = Object.keys(withdrawObj)
                        .map((key) => {
                            const req = withdrawObj[key];

                            // 1. Try match by deviceId or UUID
                            let balance = 0;
                            let userImage = null;
                            let foundUser = null;

                            if (req.deviceId && usersObj[req.deviceId]) {
                                foundUser = usersObj[req.deviceId];
                            } else if (req.mobile && mobileToId[req.mobile]) {
                                const matchedId = mobileToId[req.mobile];
                                foundUser = usersObj[matchedId];
                            }

                            if (foundUser) {
                                userImage = foundUser.image || foundUser.avatar || null;
                                // Get balance from matched wallet
                                const walletId = req.deviceId || mobileToId[req.mobile];
                                balance = walletsObj[walletId]?.balance || 0;
                            }

                            return {
                                id: key,
                                ...req,
                                userCurrentBalance: balance,
                                userImage: userImage || foundUser?.image || null
                            };
                        })
                        .filter((item) => item.status === activeTab);

                    const getRequestTime = (item) => {
                        let latest = 0;
                        if (item.paidAt) {
                            const t = new Date(item.paidAt).getTime();
                            if (!isNaN(t) && t > latest) latest = t;
                        }
                        if (item.refundedAt) {
                            const t = new Date(item.refundedAt).getTime();
                            if (!isNaN(t) && t > latest) latest = t;
                        }
                        if (item.lastUpdated && typeof item.lastUpdated === "number" && item.lastUpdated > latest) {
                            latest = item.lastUpdated;
                        }
                        if (item.updatedAt) {
                            const t = new Date(item.updatedAt).getTime();
                            if (!isNaN(t) && t > latest) latest = t;
                        }
                        if (typeof item.timestamp === "number" && item.timestamp > latest) {
                            latest = item.timestamp;
                        }
                        if (item.created_at) {
                            const t = new Date(item.created_at).getTime();
                            if (!isNaN(t) && t > latest) latest = t;
                        }
                        if (item.date && latest === 0) {
                            const parts = String(item.date).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
                            if (parts) {
                                const parsed = new Date(`${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}`).getTime();
                                if (!isNaN(parsed)) latest = parsed;
                            } else {
                                const t = new Date(item.date).getTime();
                                if (!isNaN(t)) latest = t;
                            }
                        }
                        return latest;
                    };

                    withdrawList.sort((a, b) => getRequestTime(b) - getRequestTime(a));
                    setData(withdrawList);
                } else {
                    setData([]);
                }
            }
        } catch (error) {
            console.error("❌ Fetch Error:", error);
            Alert.alert("Error", "Failed to fetch data: " + error.message);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    const handleOpenModal = (type, title, initialValue, item = null) => {
        setModalType(type);
        setModalTitle(title);
        setModalValue(initialValue.toString());
        setCurrentEditItem(item);
        setModalVisible(true);
    };

    const handleModalSubmit = async () => {
        if (!modalValue.trim()) {
            Alert.alert("Error", "Value cannot be empty");
            return;
        }

        try {
            if (modalType === "coins") {
                const newCoins = parseInt(modalValue, 10);
                if (isNaN(newCoins)) {
                    Alert.alert("Error", "Please enter a valid number");
                    return;
                }
                const walletRef = database().ref(`/wallets/${currentEditItem.id}`);
                const walletSnap = await walletRef.once("value");
                const existingWallet = walletSnap.exists() ? walletSnap.val() : {};
                const oldCoins = existingWallet.balance !== undefined
                    ? (parseInt(existingWallet.balance, 10) || 0)
                    : (parseInt(currentEditItem?.walletBalance || 0, 10) || 0);
                const existingAdminAdded = parseInt(existingWallet.adminAddedCoins || 0, 10) || 0;
                const delta = newCoins - oldCoins;
                const nextAdminAdded = delta !== 0 ? Math.max(0, existingAdminAdded + delta) : existingAdminAdded;
                const nowIso = new Date().toISOString();

                // 1. Update Firebase (balance + tracked adminAddedCoins)
                await walletRef.update({
                    balance: newCoins,
                    adminAddedCoins: nextAdminAdded,
                    ...(delta !== 0 ? { lastAdminDelta: delta, lastAdminEditAt: nowIso } : {}),
                    lastUpdated: Date.now(),
                });

                // 2. Update Supabase via verified Admin RPC (no direct client wallet_balance updates)
                const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(currentEditItem.id);
                if (isUUID) {
                    const { atomicAdminAdjustCoins } = require("../services/supabaseService");
                    const reasonText = delta > 0
                        ? `Admin added +${delta} coins`
                        : (delta < 0 ? `Admin adjusted ${delta} coins` : "Admin coin verification");
                    const supRes = await atomicAdminAdjustCoins(currentEditItem.id, newCoins, reasonText);
                    if (!supRes.success) {
                        console.error("Supabase Coin Sync Error:", supRes.error);
                    } else if (!supRes.txLogged && delta !== 0) {
                        try {
                            await supabase.from("wallet_transactions").insert([{
                                user_id: currentEditItem.id,
                                transaction_type: delta > 0 ? "Admin Added" : "Admin Adjusted",
                                amount: delta,
                                balance_after: newCoins,
                                description: delta > 0 ? `Admin added +${delta} coins` : `Admin adjusted ${delta} coins`,
                            }]);
                        } catch {}
                    }
                } else {
                    console.log("Skipping Supabase Sync: Not a valid UUID");
                }

                Alert.alert("Success", "Coins updated");
            } else if (modalType === "addMessage") {
                const newMsgRef = database().ref("/marqueeMessages/en").push();
                await newMsgRef.set({
                    text: modalValue,
                    active: true,
                    action: null
                });
                Alert.alert("Success", "Message added");
            } else if (modalType === "editMessage") {
                await database().ref(`/marqueeMessages/en/${currentEditItem.id}`).update({
                    text: modalValue
                });
                Alert.alert("Success", "Message updated");
            } else if (modalType === "utr") {
                const isPayPal = isPayPalRequest(currentEditItem);
                const nowIso = new Date().toISOString();
                const nowTimestamp = Date.now();
                // Mark as Paid with UTR / PayPal Transaction ID and update timestamp for instant top-of-list display
                await database().ref(`/withdraw_requests/${currentEditItem.id}`).update({ 
                    status: "Paid", 
                    utrId: modalValue,
                    paidAt: nowIso,
                    lastUpdated: nowTimestamp,
                    updatedAt: nowIso
                });

                const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(currentEditItem.id);
                if (isUUID) {
                    await supabase
                        .from("wallet_transactions")
                        .update({ 
                            metadata: { 
                                ...currentEditItem, 
                                userCurrentBalance: undefined, 
                                status: "Paid",
                                utrId: modalValue,
                                paidAt: nowIso,
                                lastUpdated: nowTimestamp,
                                updatedAt: nowIso
                            } 
                        })
                        .eq("id", currentEditItem.id);
                }

                if (currentEditItem?.userId) {
                    const { sendChatPushNotification } = require("../services/pushNotificationService");
                    const amountLabel = isPayPal
                        ? `$${currentEditItem.usdAmount || (currentEditItem.rupees * (0.48 / 45)).toFixed(2)} USD`
                        : `₹${currentEditItem.rupees}`;
                    sendChatPushNotification({
                        target: "user",
                        userId: currentEditItem.userId,
                        userName: currentEditItem.name || "User",
                        title: "✅ Payment Approved!",
                        screen: "Wallet",
                        highlightPaymentId: currentEditItem.id,
                        message: `${amountLabel} (${currentEditItem.coins} Coins) paid! Ref: ${modalValue}`,
                    }).catch(() => {});
                }

                Alert.alert("Success", `Request marked as Paid with ${isPayPal ? "PayPal Transaction ID" : "UTR ID"}`);
            } else if (modalType === "reject") {
                if (currentEditItem.status === "Refunded") {
                    Alert.alert("Notice", "This request is already marked as Refunded.");
                    return;
                }
                // Mark as Refunded with Reason (Wrong Details)
                const statusUpdate = "Refunded";
                const reasonDetail = modalValue;
                const targetUserId = currentEditItem.userId;
                const refundAmount = parseInt(currentEditItem.coins || 0);

                if (!targetUserId) {
                    Alert.alert("Error", "User ID not found in request");
                    return;
                }

                const nowIso = new Date().toISOString();
                const nowTimestamp = Date.now();

                // 1. Update Request Status in Firebase with update timestamp
                await database().ref(`/withdraw_requests/${currentEditItem.id}`).update({
                    status: statusUpdate,
                    rejectReason: reasonDetail,
                    refundedAt: nowIso,
                    lastUpdated: nowTimestamp,
                    updatedAt: nowIso
                });

                // 2. Refund Coins in Firebase Wallet
                const walletRef = database().ref(`/wallets/${targetUserId}`);
                const walletSnap = await walletRef.once("value");
                let currentBalance = 0;
                if (walletSnap.exists()) {
                    currentBalance = parseInt(walletSnap.val().balance || 0);
                }
                const newBalance = currentBalance + refundAmount;
                await walletRef.update({
                    balance: newBalance,
                    lastUpdated: Date.now()
                });

                // 3. Sync Refund via verified Admin RPC
                const isUUIDUser = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId);
                if (isUUIDUser) {
                    const { atomicAdminAdjustCoins } = require("../services/supabaseService");
                    const refundRes = await atomicAdminAdjustCoins(
                        targetUserId,
                        newBalance,
                        `Withdrawal Refund: ${reasonDetail}`
                    );
                    if (refundRes.success && !refundRes.txLogged) {
                        try {
                            await supabase.from("wallet_transactions").insert([{
                                user_id: targetUserId,
                                transaction_type: "Withdrawal Refund",
                                amount: refundAmount,
                                balance_after: newBalance,
                                description: `Withdrawal Refund: ${reasonDetail}`,
                            }]);
                        } catch {}
                    }

                    await supabase.from("wallet_transactions")
                        .update({
                            metadata: {
                                ...currentEditItem,
                                userCurrentBalance: undefined,
                                status: statusUpdate,
                                paidAt: undefined,
                                utrId: undefined,
                                rejectReason: reasonDetail
                            }
                        })
                        .eq("id", currentEditItem.id);
                }
                Alert.alert("Success", "Request rejected and coins refunded");
            }

            setModalVisible(false);
            fetchData();
        } catch (e) {
            Alert.alert("Error", "Operation failed: " + e.message);
        }
    };

    const handleMarkAsPaid = (item) => {
        const isPayPal = isPayPalRequest(item);
        const title = isPayPal ? "Enter PayPal Transaction ID" : "Enter UPI UTR ID";
        handleOpenModal("utr", title, "", item);
    };

    const handleMarkWrongDetails = (item) => {
        handleOpenModal("reject", "Rejection Reason", "Invalid Details", item);
    };

    const handleDeleteRequest = (item) => {
        Alert.alert(
            "Delete Payment Request",
            "Delete this payment request? User will see \"Fake Request Detected\" in their wallet.",
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Delete",
                    style: "destructive",
                    onPress: async () => {
                        try {
                            const nowIso = new Date().toISOString();
                            const nowTimestamp = Date.now();
                            const { userCurrentBalance, userImage, ...cleanItemMeta } = item || {};

                            await database().ref(`/withdraw_requests/${item.id}`).update({
                                status: "FakeDetected",
                                deletedByAdmin: true,
                                fakeDetected: true,
                                rejectReason: FAKE_REQUEST_REASON,
                                deletedAt: nowIso,
                                lastUpdated: nowTimestamp,
                                updatedAt: nowIso,
                            });

                            const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.id);
                            if (isUUID) {
                                await supabase
                                    .from("wallet_transactions")
                                    .update({
                                        metadata: {
                                            ...cleanItemMeta,
                                            status: "FakeDetected",
                                            deletedByAdmin: true,
                                            fakeDetected: true,
                                            rejectReason: FAKE_REQUEST_REASON,
                                            deletedAt: nowIso,
                                            lastUpdated: nowTimestamp,
                                            updatedAt: nowIso,
                                        },
                                    })
                                    .eq("id", item.id);
                            }

                            Alert.alert("Deleted", "Payment request removed and flagged to user as Fake Request Detected.");
                            fetchData();
                        } catch (e) {
                            Alert.alert("Error", "Delete failed: " + (e?.message || "Unknown error"));
                        }
                    }
                }
            ]
        );
    };

    const handleUnblockDevice = async (userItem) => {
        try {
            const targetIds = [userItem.id, userItem.deviceInfo?.deviceId, userItem.deviceId].filter(Boolean);
            for (const targetId of Array.from(new Set(targetIds))) {
                await database().ref(`/users/${targetId}`).update({
                    phoneLoginBlocked: false,
                    phoneLoginBlockedUntil: 0,
                    phoneMultipleTryCount: 0,
                    lastBlockedReason: null,
                });
            }
            Alert.alert("Unblocked", "User/device login block has been cleared.");
            fetchData();
        } catch (e) {
            Alert.alert("Error", "Failed to unblock: " + e.message);
        }
    };

    const toggleDuplicateSelection = (id) => {
        setSelectedDuplicateIds((prev) =>
            prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id]
        );
    };

    const toggleSelectAllDuplicates = () => {
        const dupIds = (data || []).filter((u) => u.isDuplicate).map((u) => u.id);
        if (dupIds.length === 0) return;
        const allSelected = dupIds.every((id) => selectedDuplicateIds.includes(id));
        setSelectedDuplicateIds(allSelected ? [] : dupIds);
    };

    const deleteDuplicateTargets = (targetDuplicates, modeLabel) => {
        if (!targetDuplicates || targetDuplicates.length === 0) {
            Alert.alert("No Selection", "Please select at least one duplicate account to delete.");
            return;
        }

        Alert.alert(
            modeLabel,
            `Delete ${targetDuplicates.length} duplicate account(s)?\n\nMain primary accounts will be KEPT, and selected duplicate entries will be permanently deleted.`,
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: `Delete (${targetDuplicates.length})`,
                    style: "destructive",
                    onPress: async () => {
                        try {
                            setLoading(true);
                            const isUuidKey = (valId) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(valId || ""));
                            const deletedIds = new Set();
                            let deleted = 0;

                            for (const dup of targetDuplicates) {
                                if (isUuidKey(dup.id)) {
                                    // Write tombstoned deleted marker (satisfies Firebase rules & blocks syncUserActivity resurrection)
                                    await database().ref(`/users/${dup.id}`).set({
                                        uid: dup.id,
                                        deleted: true,
                                        deletedAt: new Date().toISOString(),
                                    });
                                } else {
                                    await database().ref(`/users/${dup.id}`).remove();
                                }
                                if (!dup.duplicateOf || dup.id !== dup.duplicateOf) {
                                    await database().ref(`/wallets/${dup.id}`).remove().catch(() => {});
                                }
                                if (isUuidKey(dup.id) && dup.id !== dup.duplicateOf) {
                                    try {
                                        await supabase.from("profiles").delete().eq("id", dup.id);
                                    } catch {}
                                    try {
                                        await supabase.from("admin_user_data").delete().eq("user_id", dup.id);
                                    } catch {}
                                }
                                deletedIds.add(dup.id);
                                deleted += 1;
                            }

                            setSelectedDuplicateIds([]);
                            setData((prev) => (prev || []).filter((u) => !deletedIds.has(u.id)));
                            setUserCounts((prev) => ({
                                ...prev,
                                duplicates: Math.max(0, (prev.duplicates || 0) - deleted),
                                total: Math.max(0, (prev.total || 0) - deleted),
                            }));
                            Alert.alert("Success", `Deleted ${deleted} duplicate account(s).`);
                            fetchData();
                        } catch (e) {
                            Alert.alert("Error", "Failed to delete duplicates: " + e.message);
                        } finally {
                            setLoading(false);
                        }
                    },
                },
            ]
        );
    };

    const handleDeleteDuplicateAccounts = () => {
        const duplicates = (data || []).filter((u) => u.isDuplicate);
        if (duplicates.length === 0) {
            Alert.alert("No Duplicates", "No duplicate accounts found.");
            return;
        }
        deleteDuplicateTargets(duplicates, "Delete All Duplicate Accounts");
    };

    const handleDeleteSelectedDuplicates = () => {
        const selected = (data || []).filter(
            (u) => u.isDuplicate && selectedDuplicateIds.includes(u.id)
        );
        deleteDuplicateTargets(selected, "Delete Selected Duplicates");
    };

    const handleDeleteUser = (user) => {
        Alert.alert("Ban/Delete User", `Delete ${user.name || 'this user'} permanently?`, [
            { text: "Cancel", style: "cancel" },
            {
                text: "Delete permanently",
                style: "destructive",
                onPress: async () => {
                    try {
                        setLoading(true);
                        const isUuidKey = (valId) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(valId || ""));
                        // 1. Delete/tombstone in Firebase so deleted UUIDs cannot auto-recreate on next app open
                        if (isUuidKey(user.id)) {
                            await database().ref(`/users/${user.id}`).set({
                                uid: user.id,
                                deleted: true,
                                deletedAt: new Date().toISOString(),
                            });
                        } else {
                            await database().ref(`/users/${user.id}`).remove();
                        }
                        await database().ref(`/wallets/${user.id}`).remove().catch(() => {});

                        // 2. Delete from Supabase tables
                        const { error: pErr } = await supabase.from('profiles').delete().eq('id', user.id);
                        const { error: aErr } = await supabase.from('admin_user_data').delete().eq('user_id', user.id);

                        if (pErr || aErr) console.warn("Supabase data cleanup error:", pErr?.message || aErr?.message);

                        setData((prev) => (prev || []).filter((u) => u.id !== user.id));
                        Alert.alert("Success", "User data removed from dashboard.");
                        fetchData();
                    } catch (e) {
                        Alert.alert("Error", "Delete failed: " + e.message);
                    } finally {
                        setLoading(false);
                    }
                }
            }
        ]);
    };

    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const parseTimestampMs = (val) => {
        if (!val) return 0;
        if (typeof val === "number") return isNaN(val) ? 0 : val;
        if (typeof val === "string" && /^\d+$/.test(val.trim())) {
            const parsedNum = parseInt(val.trim(), 10);
            return isNaN(parsedNum) ? 0 : parsedNum;
        }
        const ms = new Date(val).getTime();
        return isNaN(ms) ? 0 : ms;
    };

    const formatReadableDateTime = (val) => {
        const ms = parseTimestampMs(val);
        if (!ms) return "N/A";
        const d = new Date(ms);
        const day = d.getDate();
        const month = MONTHS[d.getMonth()];
        const year = d.getFullYear();
        let hours = d.getHours();
        const mins = String(d.getMinutes()).padStart(2, "0");
        const ampm = hours >= 12 ? "PM" : "AM";
        hours = hours % 12;
        if (hours === 0) hours = 12;
        return `${day} ${month} ${year}, ${hours}:${mins} ${ampm}`;
    };

    const formatRelativeTime = (val) => {
        const ms = parseTimestampMs(val);
        if (!ms) return "";
        const diff = Date.now() - ms;
        if (diff < 0) return "Just now";
        const mins = Math.floor(diff / 60000);
        if (mins < 1) return "Just now";
        if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
        const days = Math.floor(hrs / 24);
        if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
        return "";
    };

    const formatActivityDisplay = (val) => {
        const formatted = formatReadableDateTime(val);
        if (formatted === "N/A") return "N/A";
        const rel = formatRelativeTime(val);
        return rel ? `${formatted} (${rel})` : formatted;
    };

    const classifyUserActivity = (lastActivityMs, isLoggedIn) => {
        if (!lastActivityMs) {
            return { tier: 3, label: "Inactive", color: "#ef4444" };
        }
        const diff = Date.now() - lastActivityMs;
        if (diff < 24 * 60 * 60 * 1000) {
            return {
                tier: isLoggedIn ? 0 : 1,
                label: "Active",
                color: "#f472b6",
            };
        }
        if (diff < 7 * 24 * 60 * 60 * 1000) {
            return { tier: 2, label: "Inactive", color: "#ef4444" };
        }
        return { tier: 3, label: "Inactive", color: "#ef4444" };
    };

    const getUserNameColor = (item) => {
        if (item?.isDuplicate) return "#f97316"; // Orange = Duplicated user
        if ((item?.activityTier ?? 3) <= 1) return "#f472b6"; // Pink = Active user
        return "#ef4444"; // Red = Inactive user
    };

    const getStatusColor = (lastActive) => {
        const ms = parseTimestampMs(lastActive);
        if (!ms) return "#ef4444"; // Red (Inactive)
        const diff = Date.now() - ms;

        if (diff < 24 * 60 * 60 * 1000) return "#f472b6"; // Pink (<24h Active)
        return "#ef4444"; // Red (>24h Inactive)
    };

    const toggleMessageStatus = async (item) => {
        try {
            await database().ref(`/marqueeMessages/en/${item.id}`).update({ active: !item.active });
            fetchData();
        } catch (e) {
            Alert.alert("Error", "Toggle failed");
        }
    };

    const deleteMessage = (item) => {
        Alert.alert("Delete Message", "Delete this marquee message?", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Delete",
                style: "destructive",
                onPress: async () => {
                    try {
                        await database().ref(`/marqueeMessages/en/${item.id}`).remove();
                        fetchData();
                    } catch (e) {
                        Alert.alert("Error", "Delete failed");
                    }
                }
            }
        ]);
    };

    const onRefresh = () => {
        setRefreshing(true);
        fetchData();
    };

    const handleSaveQuizConfig = async () => {
        setQuizSaving(true);
        const res = await saveQuizConfig({
            apiUrl: quizApiUrl.trim(),
            useApi: quizUseApi,
            rewardPoints: parseInt(quizRewardPoints, 10) || 2,
            penaltyPoints: parseInt(quizPenaltyPoints, 10) || 1,
        });
        setQuizSaving(false);
        if (res.success) {
            Alert.alert("Success 🎉", "Quiz settings and points saved to Firebase! Users will see updates immediately.");
        } else {
            Alert.alert("Error", "Failed to save quiz settings: " + res.error);
        }
    };

    const handleTestQuizApi = async () => {
        if (!quizApiUrl || !quizApiUrl.trim()) {
            Alert.alert("Missing API URL", "Please enter an API URL before testing.");
            return;
        }
        setQuizTesting(true);
        const questions = await fetchQuestionsFromApi(quizApiUrl.trim());
        setQuizTesting(false);
        if (questions && questions.length > 0) {
            Alert.alert(
                "API Test Successful! 🎉",
                `Successfully fetched ${questions.length} questions!\n\nSample Q: "${questions[0].question}"\nOptions: ${questions[0].options.join(", ")}`
            );
        } else {
            Alert.alert(
                "API Test Failed",
                "Could not fetch or parse questions from this URL. Please verify the URL and network connection."
            );
        }
    };

    const handlePreFillOpenTDB = () => {
        setQuizApiUrl("https://opentdb.com/api.php?amount=10&category=17&type=multiple");
        setQuizUseApi(true);
    };

    const handleResetQuizDefaults = () => {
        setQuizApiUrl("");
        setQuizUseApi(false);
        setQuizRewardPoints("1");
        setQuizPenaltyPoints("1");
    };

    // App Version & Force Update Handlers
    const fetchVersionConfig = async () => {
        try {
            const config = await getAppVersionConfig();
            if (config) {
                setLatestVersionInput(String(config.latestVersion || installedAppInfo.version));
                setLatestVersionCodeInput(String(config.latestVersionCode || installedAppInfo.buildNumber));
                setMinRequiredVersionInput(String(config.minRequiredVersion || installedAppInfo.version));
                setMinRequiredVersionCodeInput(String(config.minRequiredVersionCode || installedAppInfo.buildNumber));
                setForceUpdateInput(config.forceUpdate === true);
                setUpdateTitleInput(config.title || "Update Available 🚀");
                setUpdateMessageInput(config.message || "A new version of CoinVault is available on Google Play Store.");
                setReleaseNotesInput(config.releaseNotes || "");
                setPlayStoreUrlInput(config.updateUrl || `market://details?id=${installedAppInfo.bundleId}`);
            }
        } catch (e) {
            console.error("fetchVersionConfig error:", e);
        }
    };

    const handleSaveVersionConfig = async () => {
        setVersionSaving(true);
        const res = await saveAppVersionConfig({
            latestVersion: latestVersionInput.trim(),
            latestVersionCode: parseInt(latestVersionCodeInput, 10) || installedAppInfo.buildNumber,
            minRequiredVersion: minRequiredVersionInput.trim(),
            minRequiredVersionCode: parseInt(minRequiredVersionCodeInput, 10) || installedAppInfo.buildNumber,
            forceUpdate: forceUpdateInput,
            title: updateTitleInput.trim(),
            message: updateMessageInput.trim(),
            releaseNotes: releaseNotesInput.trim(),
            updateUrl: playStoreUrlInput.trim(),
            playStoreUrl: `https://play.google.com/store/apps/details?id=${installedAppInfo.bundleId}`,
        });
        setVersionSaving(false);
        if (res.success) {
            Alert.alert("Success 🎉", "App version & update rules published! All user devices will receive these rules in real time.");
        } else {
            Alert.alert("Error", "Failed to save version rules: " + res.error);
        }
    };

    const handleCheckPlayStoreLive = async () => {
        setCheckingPlayStore(true);
        const liveVer = await fetchPlayStoreVersion(installedAppInfo.bundleId);
        setCheckingPlayStore(false);
        if (liveVer) {
            setPlayStoreLiveVer(liveVer);
            Alert.alert(
                "Play Store Live Version 📲",
                `Found version v${liveVer} on Google Play Store.\n\nInstalled App: v${installedAppInfo.version}\nConfigured Latest: v${latestVersionInput}`,
                [
                    { text: "Keep Existing", style: "cancel" },
                    {
                        text: `Apply v${liveVer}`,
                        onPress: () => {
                            setLatestVersionInput(liveVer);
                            setMinRequiredVersionInput(liveVer);
                        }
                    }
                ]
            );
        } else {
            Alert.alert(
                "Play Store Check",
                `Could not fetch scraped version from Play Store for package "${installedAppInfo.bundleId}". The store listing might be in review or region-restricted.`
            );
        }
    };

    const handleResetVersionDefaults = () => {
        setLatestVersionInput(installedAppInfo.version);
        setLatestVersionCodeInput(String(installedAppInfo.buildNumber));
        setMinRequiredVersionInput(installedAppInfo.version);
        setMinRequiredVersionCodeInput(String(installedAppInfo.buildNumber));
        setForceUpdateInput(false);
        setUpdateTitleInput("Update Available 🚀");
        setUpdateMessageInput("A new version of CoinVault is available on Google Play Store. Please update the app to continue.");
        setReleaseNotesInput("• Real ads playback & continuous ad marathon\n• Performance enhancements & bug fixes\n• Security & wallet improvements");
        setPlayStoreUrlInput(`market://details?id=${installedAppInfo.bundleId}`);
    };

    const renderWithdrawItem = ({ item }) => (
        <View style={styles.card}>
            <View style={styles.cardRow}>
                <View style={styles.userInfoMinimal}>
                    <View style={styles.avatarContainer}>
                        {item.userImage ? (
                            <Image source={{ uri: item.userImage }} style={styles.avatar} />
                        ) : (
                            <View style={[styles.avatar, styles.avatarPlaceholder]}>
                                <Text style={styles.avatarInitials}>
                                    {((item.name || "U")[0] || "U").toUpperCase()}
                                </Text>
                            </View>
                        )}
                    </View>
                    <View style={styles.userTextInfo}>
                        <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                        <View style={styles.balanceTagSmall}>
                            <Text style={styles.remainingText}>Wallet: {item.userCurrentBalance} 🪙</Text>
                        </View>
                    </View>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                    <Text style={styles.amount}>
                        {isPayPalRequest(item)
                            ? `$${item.usdAmount || (item.rupees * (0.48 / 45)).toFixed(2)} USD`
                            : `₹${item.rupees}`}
                    </Text>
                    {isPayPalRequest(item) && (
                        <Text style={{ color: "#94a3b8", fontSize: 11, fontWeight: "600" }}>
                            (₹{item.rupees})
                        </Text>
                    )}
                </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.infoLine}>
                <Text style={styles.detail}>Mobile: {item.mobile}</Text>
                <TouchableOpacity onPress={() => copyToClipboard(item.mobile, "Mobile Number")}>
                    <Text style={styles.copyLabel}>Copy</Text>
                </TouchableOpacity>
            </View>

            {(() => {
                const isPayPal = isPayPalRequest(item);
                return (
                    <View style={styles.infoLine}>
                        <View style={{ flexDirection: "row", alignItems: "center", flex: 1, marginRight: 8 }}>
                            <View style={[styles.methodBadge, { backgroundColor: isPayPal ? "#0284c7" : "#16a34a" }]}>
                                <Text style={styles.methodBadgeText}>{isPayPal ? "🌐 PayPal" : "🇮🇳 UPI"}</Text>
                            </View>
                            <Text style={[styles.detail, { marginLeft: 8, flexShrink: 1 }]}>
                                {isPayPal ? "PayPal ID: " : "UPI ID: "}
                                <Text style={{ color: "#fff", fontWeight: "bold" }}>{item.upi}</Text>
                            </Text>
                        </View>
                        <TouchableOpacity onPress={() => copyToClipboard(item.upi, isPayPal ? "PayPal ID" : "UPI ID")}>
                            <Text style={styles.copyLabel}>Copy</Text>
                        </TouchableOpacity>
                    </View>
                );
            })()}

            <Text style={styles.detail}>Requested: {item.coins} Coins</Text>

            {item.utrId ? (
                <View style={styles.infoLine}>
                    <Text style={[styles.detail, { color: "#38bdf8", fontWeight: "600" }]}>
                        {isPayPalRequest(item) ? "PayPal Trans ID: " : "UTR ID: "}
                        {item.utrId}
                    </Text>
                    <TouchableOpacity onPress={() => copyToClipboard(item.utrId, "Confirmation ID")}>
                        <Text style={styles.copyLabel}>Copy</Text>
                    </TouchableOpacity>
                </View>
            ) : null}

            {item.paidAt ? (
                <Text style={[styles.detail, { color: "#22c55e", fontWeight: "600", marginTop: 2 }]}>
                    Paid At: {new Date(item.paidAt).toLocaleString()}
                </Text>
            ) : null}

            <Text style={styles.date}>{item.date}</Text>

            <View style={styles.actionRow}>
                {item.status === "Pending" && (
                    <>
                        <TouchableOpacity style={styles.paidBtn} onPress={() => handleMarkAsPaid(item)}>
                            <Text style={styles.btnText}>Mark Paid</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.rejectBtn} onPress={() => handleMarkWrongDetails(item)}>
                            <Text style={styles.btnText}>Wrong Details</Text>
                        </TouchableOpacity>
                    </>
                )}
                <TouchableOpacity style={styles.deleteBtn} onPress={() => handleDeleteRequest(item)}>
                    <Text style={styles.btnText}>Delete</Text>
                </TouchableOpacity>
            </View>
        </View>
    );

    const renderUserItem = ({ item }) => {
        const isSelectedDup = activeTab === "Duplicates" && selectedDuplicateIds.includes(item.id);
        return (
        <View style={[styles.card, isSelectedDup && styles.cardSelectedDuplicate]}>
            {/* 1. Header: Optional Duplicate Checkbox + Left Avatar + Name/Email, Right: Clean Balance Badge */}
            <View style={styles.cardRow}>
                {activeTab === "Duplicates" && item.isDuplicate && (
                    <TouchableOpacity
                        style={styles.dupCheckboxBtn}
                        onPress={() => toggleDuplicateSelection(item.id)}
                        activeOpacity={0.7}
                    >
                        <MaterialCommunityIcons
                            name={isSelectedDup ? "checkbox-marked" : "checkbox-blank-outline"}
                            size={24}
                            color={isSelectedDup ? "#f59e0b" : "#94a3b8"}
                        />
                    </TouchableOpacity>
                )}
                <TouchableOpacity
                    style={styles.userInfoMinimal}
                    activeOpacity={0.7}
                    onPress={() => (activeTab === "Duplicates" ? toggleDuplicateSelection(item.id) : handleChatWithUser(item))}
                >
                    <View style={styles.avatarContainer}>
                        {item.image ? (
                            <Image source={{ uri: item.image }} style={styles.avatar} />
                        ) : (
                            <View style={[styles.avatar, styles.avatarPlaceholder]}>
                                <Text style={styles.avatarInitials}>
                                    {((item.full_name || item.name || item.email || "U")[0] || "U").toUpperCase()}
                                </Text>
                            </View>
                        )}
                        <View style={[styles.statusDot, { backgroundColor: item.isDuplicate ? "#f97316" : getStatusColor(item.lastActive || item.lastLogin) }]} />
                    </View>
                    <View style={styles.userTextInfo}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <Text style={[styles.name, { flexShrink: 1, color: getUserNameColor(item) }]} numberOfLines={1}>
                                {item.full_name || item.name || "No Name"}
                            </Text>
                            {item.isDeviceBlocked && (
                                <View style={styles.blockedNamePill}>
                                    <Text style={styles.blockedNamePillText}>BLOCKED</Text>
                                </View>
                            )}
                            {item.isDuplicate && (
                                <View style={styles.duplicateNamePill}>
                                    <Text style={styles.duplicateNamePillText}>DUPLICATE</Text>
                                </View>
                            )}
                        </View>
                        <Text style={styles.detail} numberOfLines={1}>{item.email || "N/A"}</Text>
                    </View>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.balanceTag}
                    activeOpacity={0.8}
                    onPress={() => handleOpenModal("coins", "Edit Coins", item.walletBalance, item)}
                >
                    <Text style={styles.walletBalanceText}>{item.walletBalance || 0} 🪙</Text>
                </TouchableOpacity>
            </View>

            <View style={styles.divider} />

            {/* 2. Info lines with consistent Copy badges */}
            <View style={styles.infoLine}>
                <Text style={styles.detail}>📱 Mobile: {item.mobile || "N/A"}</Text>
                {item.mobile && item.mobile !== "N/A" ? (
                    <TouchableOpacity onPress={() => copyToClipboard(item.mobile, "Mobile Number")}>
                        <Text style={styles.copyLabel}>Copy</Text>
                    </TouchableOpacity>
                ) : null}
            </View>

            <View style={styles.infoLine}>
                <Text style={styles.detail}>💰 UPI / PayPal: {item.upi || "N/A"}</Text>
                {item.upi && item.upi !== "N/A" ? (
                    <TouchableOpacity onPress={() => copyToClipboard(item.upi, "UPI / PayPal ID")}>
                        <Text style={styles.copyLabel}>Copy</Text>
                    </TouchableOpacity>
                ) : null}
            </View>

            <View style={styles.infoLine}>
                <Text style={[styles.detail, { flex: 1, marginRight: 8 }]} numberOfLines={1}>🆔 ID: {item.id}</Text>
                <TouchableOpacity onPress={() => copyToClipboard(item.id, "User ID")}>
                    <Text style={styles.copyLabel}>Copy</Text>
                </TouchableOpacity>
            </View>

            <View style={styles.divider} />
            <Text style={styles.sectionLabel}>Device Info:</Text>
            {item.deviceInfo ? (
                <View style={styles.deviceBox}>
                    <Text style={styles.deviceText}>IP: {item.deviceInfo.ipAddress || item.deviceInfo.ip || "N/A"}</Text>
                    <Text style={styles.deviceText}>
                        Location: {item.deviceInfo.city || "N/A"}
                        {item.deviceInfo.region ? `, ${item.deviceInfo.region}` : ""}
                        {item.deviceInfo.country ? `, ${item.deviceInfo.country}` : ""}
                        {item.deviceInfo.postal ? ` (${item.deviceInfo.postal})` : ""}
                        {item.deviceInfo.networkType === "cellular"
                            ? " • Mobile Tower"
                            : item.deviceInfo.networkType === "wifi"
                            ? " • Wi-Fi"
                            : " • Network"}
                    </Text>
                    {item.deviceInfo.isp ? (
                        <Text style={styles.deviceText} numberOfLines={1}>
                            ISP / Tower: {item.deviceInfo.isp}
                        </Text>
                    ) : null}
                    {(() => {
                        const rawLat = item.deviceInfo.latitude ?? item.latitude;
                        const rawLng = item.deviceInfo.longitude ?? item.longitude;
                        const hasCoords = rawLat !== undefined && rawLng !== undefined && (Number(rawLat) !== 0 || Number(rawLng) !== 0);
                        const coordString = hasCoords ? `${rawLat}, ${rawLng}` : "N/A";
                        return (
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
                        );
                    })()}
                    <Text style={styles.deviceText}>Model: {item.deviceInfo.model || item.deviceInfo.deviceName || "N/A"}</Text>
                    <Text style={styles.deviceText}>Brand: {item.deviceInfo.brand || "N/A"}</Text>
                    <Text style={styles.deviceText}>OS: {item.deviceInfo.systemVersion || item.deviceInfo.osVersion || "N/A"}</Text>
                    <Text style={styles.deviceText}>Carrier: {item.deviceInfo.carrier || "N/A"}</Text>
                </View>
            ) : (
                <View style={styles.deviceBox}>
                    <Text style={styles.deviceText}>No detailed info (Update Required)</Text>
                </View>
            )}

            {/* 📊 Activity, Account Created & Login/Logout Info */}
            <View style={styles.sessionInfoBox}>
                <View style={styles.sessionHeaderRow}>
                    <View style={[styles.activityBadge, { borderColor: item.activityColor || getStatusColor(item.lastActive || item.lastLogin) }]}>
                        <View style={[styles.activityBadgeDot, { backgroundColor: item.activityColor || getStatusColor(item.lastActive || item.lastLogin) }]} />
                        <Text style={[styles.activityBadgeText, { color: item.activityColor || getStatusColor(item.lastActive || item.lastLogin) }]}>
                            {item.activityLabel || "Inactive"}
                        </Text>
                    </View>
                    <View style={[styles.authStateBadge, item.isLoggedIn ? styles.authStateIn : styles.authStateOut]}>
                        <Text style={[styles.authStateText, { color: item.isLoggedIn ? "#22c55e" : "#f87171" }]}>
                            {item.isLoggedIn ? "Logged In" : "Logged Out"}
                        </Text>
                    </View>
                </View>

                <Text style={styles.sessionInfoText}>
                    🕒 Last Active: <Text style={styles.sessionInfoValue}>{formatActivityDisplay(item.lastActive || item.lastLogin)}</Text>
                </Text>
                <Text style={styles.sessionInfoText}>
                    📅 Account Created: <Text style={styles.sessionInfoValue}>{formatReadableDateTime(item.createdAt)}</Text>
                </Text>
                <Text style={styles.sessionInfoText}>
                    🔑 Last Login: <Text style={styles.sessionInfoValue}>{formatActivityDisplay(item.lastLogin || item.lastActive)}</Text>
                </Text>
                <Text style={styles.sessionInfoText}>
                    🚪 Last Logout: <Text style={styles.sessionInfoValue}>
                        {item.lastLogout
                            ? formatActivityDisplay(item.lastLogout)
                            : (item.isLoggedIn ? "Active Session" : "N/A")}
                    </Text>
                </Text>
                <View style={styles.sessionCountsRow}>
                    <View style={styles.sessionCountPill}>
                        <Text style={styles.sessionCountLabel}>🔑 Login Count:</Text>
                        <Text style={[styles.sessionCountValue, { color: "#38bdf8" }]}>{item.loginCount || 0}</Text>
                    </View>
                    <View style={styles.sessionCountPill}>
                        <Text style={styles.sessionCountLabel}>🚪 Logout Count:</Text>
                        <Text style={[styles.sessionCountValue, { color: "#f87171" }]}>{item.logoutCount || 0}</Text>
                    </View>
                </View>

                <View style={styles.sessionCountsRow}>
                    <View style={styles.sessionCountPill}>
                        <Text style={styles.sessionCountLabel}>⏱️ Screen Time:</Text>
                        <Text style={[styles.sessionCountValue, { color: "#34d399" }]}>{formatScreenTime(item.screenTimeSeconds)}</Text>
                    </View>
                    <View style={styles.sessionCountPill}>
                        <Text style={styles.sessionCountLabel}>📅 Today Time:</Text>
                        <Text style={[styles.sessionCountValue, { color: "#a78bfa" }]}>{formatScreenTime(item.todayScreenTimeSeconds)}</Text>
                    </View>
                </View>
                {(item.lastSessionSeconds > 0 || item.currentScreen) && (
                    <Text style={[styles.sessionInfoText, { marginTop: 4 }]}>
                        📱 Screen:{" "}
                        <Text style={styles.sessionInfoValue}>{item.currentScreen || "N/A"}</Text>
                        {item.lastSessionSeconds > 0 ? (
                            <Text style={styles.sessionInfoText}>
                                {"  •  Last Session: "}
                                <Text style={styles.sessionInfoValue}>{formatScreenTime(item.lastSessionSeconds)}</Text>
                            </Text>
                        ) : null}
                    </Text>
                )}

                {(item.isDeviceBlocked || item.phoneMultipleTryCount > 0) && (
                    <View style={styles.blockedAlertBox}>
                        <View style={styles.blockedAlertRow}>
                            <Text style={styles.blockedAlertText}>
                                {item.isDeviceBlocked
                                    ? `🚫 Blocked (${item.phoneMultipleTryCount} tries)`
                                    : `⚠️ Multi-number tries: ${item.phoneMultipleTryCount}/3`}
                            </Text>
                            <TouchableOpacity
                                style={styles.unblockMiniBtn}
                                onPress={() => handleUnblockDevice(item)}
                            >
                                <Text style={styles.unblockMiniText}>🔓 Unblock</Text>
                            </TouchableOpacity>
                        </View>
                        {item.lastBlockedReason ? (
                            <Text style={styles.blockedMetaText}>Reason: {item.lastBlockedReason}</Text>
                        ) : null}
                        {item.lastAttemptMobile ? (
                            <Text style={styles.blockedMetaText}>Last Attempted Number: {item.lastAttemptMobile}</Text>
                        ) : null}
                        {item.blockedUntilMs > Date.now() ? (
                            <Text style={styles.blockedMetaText}>
                                Blocked Until: {formatReadableDateTime(item.blockedUntilMs)}
                            </Text>
                        ) : null}
                    </View>
                )}
                {item.isDuplicate && (
                    <View>
                        <Text style={styles.duplicateReasonText}>
                            🔁 {item.duplicateReason || "Duplicate account"}
                        </Text>
                        {item.duplicateOf ? (
                            <Text style={styles.duplicatePrimaryRef}>
                                Main Account ID: {item.duplicateOf}
                            </Text>
                        ) : null}
                    </View>
                )}
            </View>

            {/* 🛡️ Fraud Check & Withdrawal History Summary Card */}
            <View style={styles.fraudSummaryBox}>
                <View style={styles.fraudHeaderRow}>
                    <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <MaterialCommunityIcons name="shield-search" size={17} color="#38bdf8" style={{ marginRight: 6 }} />
                        <Text style={styles.fraudTitle}>Fraud Check & Withdrawals</Text>
                    </View>
                    {item.withdrawStats?.pending > 0 && (
                        <View style={styles.pendingBadge}>
                            <Text style={styles.pendingBadgeText}>{item.withdrawStats.pending} PENDING</Text>
                        </View>
                    )}
                </View>

                <View style={styles.fraudGrid}>
                    <View style={styles.fraudGridItem}>
                        <Text style={styles.fraudGridLabel}>Total Req</Text>
                        <Text style={styles.fraudGridValue}>{item.withdrawStats?.total || 0}</Text>
                    </View>
                    <View style={styles.fraudGridItem}>
                        <Text style={styles.fraudGridLabel}>Paid</Text>
                        <Text style={[styles.fraudGridValue, { color: "#10b981" }]}>{item.withdrawStats?.paid || 0}</Text>
                    </View>
                    <View style={styles.fraudGridItem}>
                        <Text style={styles.fraudGridLabel}>Pending</Text>
                        <Text style={[styles.fraudGridValue, { color: item.withdrawStats?.pending > 0 ? "#f59e0b" : "#94a3b8" }]}>
                            {item.withdrawStats?.pending || 0}
                        </Text>
                    </View>
                    <View style={styles.fraudGridItem}>
                        <Text style={styles.fraudGridLabel}>Coins Paid</Text>
                        <Text style={[styles.fraudGridValue, { color: "#38bdf8" }]}>{item.withdrawStats?.totalPaidCoins || 0}</Text>
                    </View>
                </View>

                {/* Risk Alerts */}
                {item.withdrawStats?.multiUpiCount > 1 && (
                    <View style={styles.fraudAlertBadge}>
                        <MaterialCommunityIcons name="alert-decagram" size={15} color="#ef4444" style={{ marginRight: 6 }} />
                        <Text style={styles.fraudAlertText}>
                            High Risk: User used {item.withdrawStats.multiUpiCount} different UPI/Payout accounts!
                        </Text>
                    </View>
                )}

                {/* 🪙 Coin Earnings Breakdown (How He Got Coins) */}
                <View style={styles.coinEarningsSummaryBox}>
                    <View style={styles.coinEarningsHeader}>
                        <View style={{ flexDirection: "row", alignItems: "center" }}>
                            <Text style={{ fontSize: 13, marginRight: 5 }}>💰</Text>
                            <Text style={styles.coinEarningsTitle}>How He Got Coins</Text>
                        </View>
                        <Text style={styles.totalEarnedLabel}>
                            Total Earned: <Text style={{ color: "#10b981", fontWeight: "bold" }}>🪙 {item.coinStats?.totalEarnedCoins || 0}</Text>
                        </Text>
                    </View>

                    <View style={styles.coinGrid}>
                        {/* 📺 Full Watch Video Ads */}
                        <View style={[styles.coinGridItem, { borderColor: "rgba(56, 189, 248, 0.45)", backgroundColor: "rgba(14, 165, 233, 0.08)" }]}>
                            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                <Text style={{ fontSize: 12, marginRight: 3 }}>📺</Text>
                                <Text style={[styles.coinGridLabel, { color: "#38bdf8", fontWeight: "bold" }]}>Watch Ads</Text>
                            </View>
                            <Text style={[styles.coinGridValue, { color: "#38bdf8" }]}>
                                {item.coinStats?.watchCoins || 0}
                            </Text>
                            <Text style={styles.coinGridSub}>
                                {item.coinStats?.watchCount || 0} ads
                            </Text>
                        </View>

                        {/* 🎁 Daily Bonus Spin */}
                        <View style={styles.coinGridItem}>
                            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                <Text style={{ fontSize: 12, marginRight: 3 }}>🎁</Text>
                                <Text style={styles.coinGridLabel}>Daily Spin</Text>
                            </View>
                            <Text style={[styles.coinGridValue, { color: "#f59e0b" }]}>
                                {item.coinStats?.dailyBonusCoins || 0}
                            </Text>
                            <Text style={styles.coinGridSub}>
                                {item.coinStats?.dailyBonusCount || 0} spins
                            </Text>
                        </View>

                        {/* 🧠 Quiz Trivia (+2 Reward / -1 Penalty) */}
                        <View style={styles.coinGridItem}>
                            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                <Text style={{ fontSize: 12, marginRight: 3 }}>🧠</Text>
                                <Text style={styles.coinGridLabel}>Quiz Net</Text>
                            </View>
                            <Text style={[styles.coinGridValue, { color: (item.coinStats?.quizCoins || 0) < 0 ? "#ef4444" : "#a855f7" }]}>
                                {item.coinStats?.quizCoins || 0}
                            </Text>
                            <Text style={styles.coinGridSub}>
                                +{item.coinStats?.quizRewardCoins || 0} ({item.coinStats?.quizRewardCount || 0}) / -{item.coinStats?.quizPenaltyCoins || 0} ({item.coinStats?.quizPenaltyCount || 0})
                            </Text>
                        </View>

                        {/* 💼 Current Wallet Balance */}
                        <View style={styles.coinGridItem}>
                            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 2 }}>
                                <Text style={{ fontSize: 12, marginRight: 3 }}>💼</Text>
                                <Text style={styles.coinGridLabel}>Balance</Text>
                            </View>
                            <Text style={[styles.coinGridValue, { color: "#22c55e" }]}>
                                {item.walletBalance || 0}
                            </Text>
                            <Text style={styles.coinGridSub}>
                                in wallet
                            </Text>
                        </View>
                    </View>

                    {item.coinStats?.gameCoins > 0 && (
                        <View style={[styles.adminAddedBanner, { borderColor: "rgba(236, 72, 153, 0.35)", backgroundColor: "rgba(236, 72, 153, 0.1)" }]}>
                            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                                <Text style={{ fontSize: 13, marginRight: 5 }}>🎮</Text>
                                <Text style={[styles.adminAddedTitle, { color: "#f472b6" }]}>
                                    Play Games ({item.coinStats.gameCount || 0} completed)
                                </Text>
                            </View>
                            <Text style={[styles.adminAddedValue, { color: "#f472b6" }]}>+{item.coinStats.gameCoins} 🪙</Text>
                        </View>
                    )}

                    {item.coinStats?.adminCoins > 0 && (
                        <View style={styles.adminAddedBanner}>
                            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                                <Text style={{ fontSize: 13, marginRight: 5 }}>👑</Text>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.adminAddedTitle}>Admin Added Coins</Text>
                                    {item.coinStats?.lastAdminEditAt ? (
                                        <Text style={styles.adminAddedSub}>
                                            Last added: {formatActivityDisplay(item.coinStats.lastAdminEditAt)}
                                        </Text>
                                    ) : null}
                                </View>
                            </View>
                            <Text style={styles.adminAddedValue}>+{item.coinStats.adminCoins} 🪙</Text>
                        </View>
                    )}
                </View>

                <TouchableOpacity
                    style={styles.viewHistoryBtn}
                    onPress={() => setSelectedUserForFraud(item)}
                    activeOpacity={0.8}
                >
                    <MaterialCommunityIcons name="shield-search" size={16} color="#38bdf8" style={{ marginRight: 6 }} />
                    <Text style={styles.viewHistoryBtnText}>
                        View Full Audit (Watch Coins & Withdrawals)
                    </Text>
                </TouchableOpacity>
            </View>

            <View style={styles.divider} />

            {/* 3. Balanced Action Row: Direct Message + Edit Coins + Delete */}
            <View style={styles.userCardActionRow}>
                <TouchableOpacity
                    style={styles.chatUserBtn}
                    onPress={() => handleChatWithUser(item)}
                    activeOpacity={0.8}
                >
                    <MaterialCommunityIcons name="chat-processing-outline" size={17} color="#fff" style={{ marginRight: 6 }} />
                    <Text style={styles.chatUserBtnText}>Direct Message</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.editCoinsBtn}
                    onPress={() => handleOpenModal("coins", "Edit Coins", item.walletBalance, item)}
                    activeOpacity={0.8}
                >
                    <Text style={styles.editCoinsBtnText}>🪙 Edit</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.deleteUserBtn}
                    onPress={() => handleDeleteUser(item)}
                    activeOpacity={0.8}
                >
                    <MaterialCommunityIcons name="trash-can-outline" size={16} color="#ef4444" style={{ marginRight: 4 }} />
                    <Text style={styles.deleteUserBtnText}>Del</Text>
                </TouchableOpacity>
            </View>
        </View>
        );
    };

    const renderMessageItem = ({ item }) => (
        <View style={styles.card}>
            <Text style={styles.name}>{item.text}</Text>
            <View style={styles.divider} />
            <View style={styles.actionRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <Text style={[styles.detail, { marginRight: 10 }]}>Active:</Text>
                    <Switch
                        value={item.active}
                        onValueChange={() => toggleMessageStatus(item)}
                        trackColor={{ false: "#334155", true: "#22c55e" }}
                    />
                </View>
                <TouchableOpacity
                    style={[styles.paidBtn, { flex: 0, paddingHorizontal: 15 }]}
                    onPress={() => handleOpenModal("editMessage", "Edit Message", item.text, item)}
                >
                    <Text style={styles.btnText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.deleteBtn, { flex: 0, paddingHorizontal: 15 }]} onPress={() => deleteMessage(item)}>
                    <Text style={styles.btnText}>Del</Text>
                </TouchableOpacity>
            </View>
        </View>
    );

    const renderChatItem = ({ item }) => (
        <TouchableOpacity
            style={styles.card}
            onPress={() => navigation.navigate("AdminChat", { userId: item.id, userName: item.userName })}
        >
            <View style={styles.cardRow}>
                <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{item.userName || "Unknown User"}</Text>
                    <Text style={[styles.detail, { marginTop: 4 }]} numberOfLines={1}>
                        {item.lastMessage || "No messages yet"}
                    </Text>
                </View>
                {item.unreadByAdmin && (
                    <View style={styles.unreadBadge} />
                )}
            </View>
            <Text style={styles.date}>
                {item.lastTimestamp ? new Date(item.lastTimestamp).toLocaleString() : ""}
            </Text>
        </TouchableOpacity>
    );

    const renderQuizSettings = () => (
        <ScrollView style={styles.quizSettingsContainer} contentContainerStyle={{ padding: 15 }}>
            <View style={styles.quizHeaderCard}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text style={styles.quizHeaderTitle}>Quiz & Points Controller</Text>
                    <View style={[styles.apiStatusBadge, { backgroundColor: quizUseApi ? "#14532d" : "#1e3a8a" }]}>
                        <Text style={[styles.apiStatusText, { color: quizUseApi ? "#4ade80" : "#60a5fa" }]}>
                            {quizUseApi ? "● API Mode Active" : "● Default Mode Active"}
                        </Text>
                    </View>
                </View>
                <Text style={styles.quizHeaderSub}>
                    Control whether questions load dynamically from an API or show default biology questions, and customize points for correct/wrong answers.
                </Text>
            </View>

            {/* API SETTINGS */}
            <View style={styles.quizSectionCard}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <Text style={styles.quizSectionTitle}>1. Questions API Configuration</Text>
                    <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <Text style={{ color: "#94a3b8", fontSize: 13, marginRight: 8 }}>Enable API</Text>
                        <Switch
                            value={quizUseApi}
                            onValueChange={setQuizUseApi}
                            trackColor={{ false: "#334155", true: "#22c55e" }}
                        />
                    </View>
                </View>

                <Text style={styles.inputLabel}>Questions API URL (OpenTDB or Custom JSON)</Text>
                <TextInput
                    style={styles.quizTextInput}
                    placeholder="e.g. https://opentdb.com/api.php?amount=10&category=17&type=multiple"
                    placeholderTextColor="#64748b"
                    value={quizApiUrl}
                    onChangeText={setQuizApiUrl}
                    autoCapitalize="none"
                    autoCorrect={false}
                />

                <View style={styles.apiBtnRow}>
                    <TouchableOpacity style={styles.testApiBtn} onPress={handleTestQuizApi} disabled={quizTesting}>
                        {quizTesting ? (
                            <ActivityIndicator size="small" color="#fff" />
                        ) : (
                            <Text style={styles.btnText}>🧪 Test API Endpoint</Text>
                        )}
                    </TouchableOpacity>

                    <TouchableOpacity style={styles.prefillBtn} onPress={handlePreFillOpenTDB}>
                        <Text style={styles.btnText}>⚡ Load Biology API</Text>
                    </TouchableOpacity>
                </View>

                <Text style={styles.helperText}>
                    💡 If API is disabled or fails to connect, the app seamlessly serves default curated biology questions.
                </Text>
            </View>

            {/* POINTS CONFIGURATION */}
            <View style={styles.quizSectionCard}>
                <Text style={styles.quizSectionTitle}>2. Points & Reward Controls</Text>
                
                <View style={styles.pointsRow}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                        <Text style={styles.inputLabel}>Points on Correct (+)</Text>
                        <TextInput
                            style={styles.quizTextInput}
                            keyboardType="number-pad"
                            value={quizRewardPoints}
                            onChangeText={setQuizRewardPoints}
                            placeholder="1"
                            placeholderTextColor="#64748b"
                        />
                    </View>

                    <View style={{ flex: 1, marginLeft: 10 }}>
                        <Text style={styles.inputLabel}>Penalty on Wrong (-)</Text>
                        <TextInput
                            style={styles.quizTextInput}
                            keyboardType="number-pad"
                            value={quizPenaltyPoints}
                            onChangeText={setQuizPenaltyPoints}
                            placeholder="1"
                            placeholderTextColor="#64748b"
                        />
                    </View>
                </View>
                <Text style={styles.helperText}>
                    💡 Each correct answer adds this amount to the user's wallet. Wrong answers deduct the penalty.
                </Text>
            </View>

            {/* ACTIONS */}
            <TouchableOpacity style={styles.saveQuizBtn} onPress={handleSaveQuizConfig} disabled={quizSaving}>
                {quizSaving ? (
                    <ActivityIndicator size="small" color="#fff" />
                ) : (
                    <Text style={styles.saveQuizBtnText}>💾 Save & Publish Quiz Controls</Text>
                )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.resetQuizBtn} onPress={handleResetQuizDefaults}>
                <Text style={styles.resetQuizBtnText}>↺ Reset to Default Settings</Text>
            </TouchableOpacity>

            <View style={{ height: 40 }} />
        </ScrollView>
    );

    const handleSaveGamesConfig = async () => {
        setGamesSaving(true);
        const res = await saveGamesConfig({
            enabled: gamesEnabledInput,
            rewardCoins: parseInt(gamesRewardInput, 10) || 0,
            dailyMaxRewards: parseInt(gamesDailyMaxInput, 10) || 0,
            games: gamesToggleMap,
        });
        setGamesSaving(false);
        if (res.success) {
            Alert.alert("Saved 🎮", "Play Games settings & reward coins synced to Firebase!");
        } else {
            Alert.alert("Error", "Failed to save games settings: " + res.error);
        }
    };

    const renderGamesSettings = () => (
        <ScrollView style={styles.quizSettingsContainer} contentContainerStyle={{ padding: 15 }}>
            <View style={styles.quizHeaderCard}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text style={styles.quizHeaderTitle}>Play Games Hub Controller</Text>
                    <View style={[styles.apiStatusBadge, { backgroundColor: gamesEnabledInput ? "#14532d" : "#7f1d1d" }]}>
                        <Text style={[styles.apiStatusText, { color: gamesEnabledInput ? "#4ade80" : "#fca5a5" }]}>
                            {gamesEnabledInput ? "● Games Active" : "● Paused"}
                        </Text>
                    </View>
                </View>
                <Text style={styles.quizHeaderSub}>
                    Enable or pause Play Games, control the coins rewarded on game completion (default 10), and toggle individual games.
                </Text>
            </View>

            <View style={styles.quizSectionCard}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                    <Text style={styles.quizSectionTitle}>1. Master & Reward Settings</Text>
                    <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <Text style={{ color: "#94a3b8", fontSize: 13, marginRight: 8 }}>Enable Games</Text>
                        <Switch
                            value={gamesEnabledInput}
                            onValueChange={setGamesEnabledInput}
                            trackColor={{ false: "#334155", true: "#22c55e" }}
                        />
                    </View>
                </View>

                <View style={styles.pointsRow}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                        <Text style={styles.inputLabel}>Coins on Complete (+)</Text>
                        <TextInput
                            style={styles.quizTextInput}
                            keyboardType="number-pad"
                            value={gamesRewardInput}
                            onChangeText={setGamesRewardInput}
                            placeholder="10"
                            placeholderTextColor="#64748b"
                        />
                    </View>
                    <View style={{ flex: 1, marginLeft: 10 }}>
                        <Text style={styles.inputLabel}>Daily Limit (0 = Unlimited)</Text>
                        <TextInput
                            style={styles.quizTextInput}
                            keyboardType="number-pad"
                            value={gamesDailyMaxInput}
                            onChangeText={setGamesDailyMaxInput}
                            placeholder="0"
                            placeholderTextColor="#64748b"
                        />
                    </View>
                </View>
            </View>

            <View style={styles.quizSectionCard}>
                <Text style={styles.quizSectionTitle}>2. Individual Game Toggles</Text>
                {GAME_DEFINITIONS.map((g) => {
                    const isOn = gamesToggleMap?.[g.id] !== false;
                    return (
                        <View
                            key={g.id}
                            style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                paddingVertical: 10,
                                borderBottomWidth: 1,
                                borderBottomColor: "#1e293b",
                            }}
                        >
                            <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={{ color: "#fff", fontWeight: "700", fontSize: 14 }}>{g.title}</Text>
                                <Text style={{ color: "#94a3b8", fontSize: 11 }}>{g.subtitle}</Text>
                            </View>
                            <Switch
                                value={isOn}
                                onValueChange={(nextVal) =>
                                    setGamesToggleMap((prev) => ({ ...prev, [g.id]: nextVal }))
                                }
                                trackColor={{ false: "#334155", true: "#22c55e" }}
                            />
                        </View>
                    );
                })}
            </View>

            <TouchableOpacity style={styles.saveQuizBtn} onPress={handleSaveGamesConfig} disabled={gamesSaving}>
                {gamesSaving ? (
                    <ActivityIndicator size="small" color="#fff" />
                ) : (
                    <Text style={styles.saveQuizBtnText}>💾 Save & Publish Game Controls</Text>
                )}
            </TouchableOpacity>
            <View style={{ height: 40 }} />
        </ScrollView>
    );

    const handleSaveFutureConfig = async () => {
        setFutureSaving(true);
        const res = await saveFutureConfig({
            enabled: futureEnabledInput,
            buttons: futureButtonsInput,
            installTasks: installTasksInput,
        });
        setFutureSaving(false);
        if (res.success) {
            setFutureButtonsInput(res.config.buttons);
            setInstallTasksInput(res.config.installTasks);
            Alert.alert("Saved 🔮", "Get Your Future buttons & Install App tasks published!");
        } else {
            Alert.alert("Error", "Failed to save Future settings: " + res.error);
        }
    };

    const handleAddFutureButton = () => {
        const cleanTitle = newBtnTitle.trim();
        if (!cleanTitle) {
            Alert.alert("Missing Title", "Please enter a button title.");
            return;
        }
        const newBtn = {
            id: `custom_${Date.now()}`,
            title: cleanTitle,
            subtitle: newBtnSubtitle.trim() || "Tap to open",
            icon: "star-four-points",
            color: "#38bdf8",
            badge: newBtnBadge.trim() || "NEW",
            route: "",
            url: newBtnUrl.trim(),
            enabled: true,
            builtIn: false,
        };
        setFutureButtonsInput((prev) => [...prev, newBtn]);
        setNewBtnTitle("");
        setNewBtnSubtitle("");
        setNewBtnUrl("");
        setNewBtnBadge("");
    };

    const handleAddInstallTask = async () => {
        const cleanName = newTaskName.trim();
        const cleanUrl = newTaskUrl.trim();
        if (!cleanName || !cleanUrl) {
            Alert.alert("Missing Details", "Please enter App Name and Install Link URL.");
            return;
        }
        const coinsNum = Math.max(0, parseInt(newTaskCoins, 10) || 50);
        const parsedKeepDays = parseInt(newTaskKeepDays, 10);
        const keepDaysNum =
            newTaskKeepDays.trim() === "0"
                ? 0
                : Number.isFinite(parsedKeepDays) && parsedKeepDays >= 0
                ? Math.min(parsedKeepDays, 60)
                : 7;
        const resolvedPkg = newTaskPkg.trim() || extractPackageNameFromUrl(cleanUrl);
        const meta = await fetchPlayStoreAppMeta(resolvedPkg || cleanUrl).catch(() => ({}));
        const newTask = {
            id: `install_task_${Date.now()}`,
            appName: cleanName,
            description:
                newTaskDesc.trim() ||
                `Install ${cleanName} from Play Store and keep it installed for ${keepDaysNum} days to earn +${coinsNum} coins.`,
            installUrl: cleanUrl,
            packageName: resolvedPkg,
            logoUrl: meta?.logoUrl || "",
            rewardCoins: coinsNum,
            keepDaysRequired: keepDaysNum,
            instructions: `1. Tap Install App & install ${cleanName}\n2. Return to verify installation\n3. Keep the app installed for ${keepDaysNum} ${keepDaysNum === 1 ? "day" : "days"} to claim`,
            icon: "google-play",
            color: "#22c55e",
            enabled: true,
        };
        setInstallTasksInput((prev) => [newTask, ...prev]);
        setNewTaskName("");
        setNewTaskUrl("");
        setNewTaskPkg("");
        setNewTaskCoins("50");
        setNewTaskKeepDays("7");
        setNewTaskDesc("");
    };

    const renderFutureSettings = () => (
        <ScrollView style={styles.quizSettingsContainer} contentContainerStyle={{ padding: 15 }}>
            <View style={styles.quizHeaderCard}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text style={styles.quizHeaderTitle}>Get Your Future Controller</Text>
                    <View style={[styles.apiStatusBadge, { backgroundColor: futureEnabledInput ? "#14532d" : "#7f1d1d" }]}>
                        <Text style={[styles.apiStatusText, { color: futureEnabledInput ? "#4ade80" : "#fca5a5" }]}>
                            {futureEnabledInput ? "● Active" : "● Paused"}
                        </Text>
                    </View>
                </View>
                <Text style={styles.quizHeaderSub}>
                    "Get Your Future" & all buttons start hidden (OFF) by default until you enable them here.
                </Text>
            </View>

            <View style={styles.quizSectionCard}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={styles.quizSectionTitle}>1. Enable Get Your Future Screen</Text>
                    <Switch
                        value={futureEnabledInput}
                        onValueChange={setFutureEnabledInput}
                        trackColor={{ false: "#334155", true: "#22c55e" }}
                    />
                </View>
            </View>

            <View style={styles.quizSectionCard}>
                <Text style={styles.quizSectionTitle}>2. Future Screen Buttons ({futureButtonsInput.length})</Text>
                {futureButtonsInput.map((btn, idx) => (
                    <View
                        key={btn.id || idx}
                        style={{
                            paddingVertical: 10,
                            borderBottomWidth: 1,
                            borderBottomColor: "#1e293b",
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                            <Text style={{ color: "#38bdf8", fontSize: 11, fontWeight: "700" }}>
                                Button #{idx + 1} {idx === 0 ? "(1st Install Apps)" : ""}
                            </Text>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                                {!btn.builtIn && (
                                    <TouchableOpacity
                                        onPress={() =>
                                            setFutureButtonsInput((prev) => prev.filter((b) => b.id !== btn.id))
                                        }
                                    >
                                        <Text style={{ color: "#ef4444", fontSize: 12, fontWeight: "700" }}>Remove</Text>
                                    </TouchableOpacity>
                                )}
                                <Switch
                                    value={btn.enabled === true}
                                    onValueChange={(nextVal) =>
                                        setFutureButtonsInput((prev) =>
                                            prev.map((b) => (b.id === btn.id ? { ...b, enabled: nextVal } : b))
                                        )
                                    }
                                    trackColor={{ false: "#334155", true: "#22c55e" }}
                                />
                            </View>
                        </View>
                        <TextInput
                            style={[styles.quizTextInput, { marginTop: 6 }]}
                            value={btn.title}
                            onChangeText={(txt) =>
                                setFutureButtonsInput((prev) =>
                                    prev.map((b) => (b.id === btn.id ? { ...b, title: txt } : b))
                                )
                            }
                            placeholder="Button Title"
                            placeholderTextColor="#64748b"
                        />
                        <TextInput
                            style={[styles.quizTextInput, { marginTop: 6 }]}
                            value={btn.subtitle}
                            onChangeText={(txt) =>
                                setFutureButtonsInput((prev) =>
                                    prev.map((b) => (b.id === btn.id ? { ...b, subtitle: txt } : b))
                                )
                            }
                            placeholder="Subtitle"
                            placeholderTextColor="#64748b"
                        />
                    </View>
                ))}

                <Text style={[styles.inputLabel, { marginTop: 12 }]}>+ Add New Future Button</Text>
                <TextInput
                    style={styles.quizTextInput}
                    placeholder="New Button Title"
                    placeholderTextColor="#64748b"
                    value={newBtnTitle}
                    onChangeText={setNewBtnTitle}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Subtitle / Description"
                    placeholderTextColor="#64748b"
                    value={newBtnSubtitle}
                    onChangeText={setNewBtnSubtitle}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Target Link URL (e.g. https://... or coinvault://watch)"
                    placeholderTextColor="#64748b"
                    autoCapitalize="none"
                    value={newBtnUrl}
                    onChangeText={setNewBtnUrl}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Badge (optional, e.g. NEW)"
                    placeholderTextColor="#64748b"
                    value={newBtnBadge}
                    onChangeText={setNewBtnBadge}
                />
                <TouchableOpacity
                    style={[styles.addBtn, { marginHorizontal: 0, marginTop: 10 }]}
                    onPress={handleAddFutureButton}
                >
                    <Text style={styles.addBtnText}>+ Add Button to List</Text>
                </TouchableOpacity>
            </View>

            <View style={styles.quizSectionCard}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                    <Text style={styles.quizSectionTitle}>
                        3. Install Apps Tasks ({installTasksInput.length})
                    </Text>
                    <TouchableOpacity
                        onPress={() => {
                            const existingIds = new Set(installTasksInput.map((t) => t.id));
                            const merged = [
                                ...installTasksInput,
                                ...DEFAULT_FUTURE_CONFIG.installTasks.filter((t) => !existingIds.has(t.id)),
                            ];
                            setInstallTasksInput(merged);
                        }}
                    >
                        <Text style={{ color: "#22c55e", fontSize: 12, fontWeight: "700" }}>
                            + Load 6 Partner Apps
                        </Text>
                    </TouchableOpacity>
                </View>
                {installTasksInput.map((task) => (
                    <View
                        key={task.id}
                        style={{
                            paddingVertical: 10,
                            borderBottomWidth: 1,
                            borderBottomColor: "#1e293b",
                        }}
                    >
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                            {task.logoUrl ? (
                                <Image
                                    source={{ uri: task.logoUrl }}
                                    style={{ width: 34, height: 34, borderRadius: 8, marginRight: 10, backgroundColor: "#0f172a" }}
                                />
                            ) : null}
                            <View style={{ flex: 1, marginRight: 8 }}>
                                <Text style={{ color: "#fff", fontWeight: "700", fontSize: 14 }}>
                                    {task.appName} (+{task.rewardCoins} 🪙 • {task.keepDaysRequired ?? 7}d keep)
                                </Text>
                                <Text style={{ color: "#38bdf8", fontSize: 11 }} numberOfLines={1}>
                                    {task.packageName || task.installUrl}
                                </Text>
                            </View>
                            <TouchableOpacity
                                style={{ marginRight: 10 }}
                                onPress={() =>
                                    setInstallTasksInput((prev) => prev.filter((t) => t.id !== task.id))
                                }
                            >
                                <Text style={{ color: "#ef4444", fontSize: 12, fontWeight: "700" }}>Delete</Text>
                            </TouchableOpacity>
                            <Switch
                                value={task.enabled !== false}
                                onValueChange={(nextVal) =>
                                    setInstallTasksInput((prev) =>
                                        prev.map((t) => (t.id === task.id ? { ...t, enabled: nextVal } : t))
                                    )
                                }
                                trackColor={{ false: "#334155", true: "#22c55e" }}
                            />
                        </View>
                        <View style={{ flexDirection: "row", marginTop: 8, gap: 10 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: "#94a3b8", fontSize: 11, marginBottom: 4 }}>Reward Coins</Text>
                                <TextInput
                                    style={styles.quizTextInput}
                                    keyboardType="number-pad"
                                    value={task.rewardCoins !== undefined && task.rewardCoins !== null ? String(task.rewardCoins) : ""}
                                    onChangeText={(txt) =>
                                        setInstallTasksInput((prev) =>
                                            prev.map((t) =>
                                                t.id === task.id
                                                    ? { ...t, rewardCoins: txt.replace(/[^0-9]/g, "") }
                                                    : t
                                            )
                                        )
                                    }
                                    placeholder="50"
                                    placeholderTextColor="#64748b"
                                />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: "#94a3b8", fontSize: 11, marginBottom: 4 }}>Keep Days</Text>
                                <TextInput
                                    style={styles.quizTextInput}
                                    keyboardType="number-pad"
                                    value={
                                        task.keepDaysRequired !== undefined && task.keepDaysRequired !== null
                                            ? String(task.keepDaysRequired)
                                            : "7"
                                    }
                                    onChangeText={(txt) =>
                                        setInstallTasksInput((prev) =>
                                            prev.map((t) =>
                                                t.id === task.id
                                                    ? { ...t, keepDaysRequired: txt.replace(/[^0-9]/g, "") }
                                                    : t
                                            )
                                        )
                                    }
                                    placeholder="7"
                                    placeholderTextColor="#64748b"
                                />
                            </View>
                        </View>
                    </View>
                ))}

                <Text style={[styles.inputLabel, { marginTop: 12 }]}>+ Add App Install Task</Text>
                <TextInput
                    style={styles.quizTextInput}
                    placeholder="App Name (e.g. Sample App)"
                    placeholderTextColor="#64748b"
                    value={newTaskName}
                    onChangeText={setNewTaskName}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Play Store / App Link (https://play.google.com/...)"
                    placeholderTextColor="#64748b"
                    autoCapitalize="none"
                    value={newTaskUrl}
                    onChangeText={setNewTaskUrl}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Android Package ID (optional, e.g. com.example.app)"
                    placeholderTextColor="#64748b"
                    autoCapitalize="none"
                    value={newTaskPkg}
                    onChangeText={setNewTaskPkg}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Reward Coins (e.g. 50)"
                    placeholderTextColor="#64748b"
                    keyboardType="number-pad"
                    value={newTaskCoins}
                    onChangeText={setNewTaskCoins}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Keep Days Required (default 7)"
                    placeholderTextColor="#64748b"
                    keyboardType="number-pad"
                    value={newTaskKeepDays}
                    onChangeText={setNewTaskKeepDays}
                />
                <TextInput
                    style={[styles.quizTextInput, { marginTop: 6 }]}
                    placeholder="Task Description (optional)"
                    placeholderTextColor="#64748b"
                    value={newTaskDesc}
                    onChangeText={setNewTaskDesc}
                />
                <TouchableOpacity
                    style={[styles.addBtn, { marginHorizontal: 0, marginTop: 10 }]}
                    onPress={handleAddInstallTask}
                >
                    <Text style={styles.addBtnText}>+ Add Install Task</Text>
                </TouchableOpacity>
            </View>

            <View style={styles.quizSectionCard}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <Text style={styles.quizSectionTitle}>
                        4. Install Apps Tracking ({installTrackingLogs.length})
                    </Text>
                    <TouchableOpacity
                        onPress={async () => {
                            const logs = await getInstallTrackingLogs();
                            setInstallTrackingLogs(logs || []);
                        }}
                    >
                        <Text style={{ color: "#38bdf8", fontSize: 12, fontWeight: "700" }}>Refresh</Text>
                    </TouchableOpacity>
                </View>
                {installTrackingLogs.length === 0 ? (
                    <Text style={{ color: "#64748b", fontSize: 12 }}>
                        No app install tracking events recorded yet.
                    </Text>
                ) : (
                    installTrackingLogs.slice(0, 40).map((log, i) => {
                        const statusColor =
                            log.status === "claimed" || log.status === "ready"
                                ? "#4ade80"
                                : log.status === "uninstalled"
                                ? "#f87171"
                                : log.status === "keeping" || log.status === "returned"
                                ? "#fbbf24"
                                : "#38bdf8";
                        const awaySec = Math.round(
                            Number(log.awayDurationMs ?? log.awayMs ?? 0) / 1000
                        );
                        const daysKept = Number(log.daysKept || 0);
                        const reqDays = Number.isFinite(Number(log.keepDaysRequired))
                            ? Number(log.keepDaysRequired)
                            : 7;
                        return (
                            <View
                                key={`${log.userId}_${log.taskId}_${i}`}
                                style={{
                                    paddingVertical: 8,
                                    borderBottomWidth: 1,
                                    borderBottomColor: "#1e293b",
                                }}
                            >
                                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                                    <Text style={{ color: "#fff", fontWeight: "700", fontSize: 13 }}>
                                        {log.appName || log.taskId}
                                    </Text>
                                    <Text style={{ color: statusColor, fontSize: 11, fontWeight: "800" }}>
                                        {String(log.status || "started").toUpperCase()}
                                    </Text>
                                </View>
                                <Text style={{ color: "#94a3b8", fontSize: 11, marginTop: 2 }}>
                                    User: {log.userName || log.userId} • Day {daysKept}/{reqDays} • Away: {awaySec}s
                                    {log.nativeVerified ? " • Package Verified" : ""}
                                    {log.status === "uninstalled" ? " • Uninstalled Early" : ""}
                                    {log.status === "claimed" ? ` • +${log.rewardCoins || 0} 🪙` : ""}
                                </Text>
                                {log.packageName ? (
                                    <Text style={{ color: "#64748b", fontSize: 10 }}>
                                        Pkg: {log.packageName}
                                    </Text>
                                ) : null}
                            </View>
                        );
                    })
                )}
            </View>

            <TouchableOpacity style={styles.saveQuizBtn} onPress={handleSaveFutureConfig} disabled={futureSaving}>
                {futureSaving ? (
                    <ActivityIndicator size="small" color="#fff" />
                ) : (
                    <Text style={styles.saveQuizBtnText}>💾 Save & Publish Future Controls</Text>
                )}
            </TouchableOpacity>
            <View style={{ height: 40 }} />
        </ScrollView>
    );

    const renderVersionSettings = () => {
        const isHigher = compareVersions(latestVersionInput, installedAppInfo.version) > 0 ||
                         parseInt(latestVersionCodeInput, 10) > installedAppInfo.buildNumber;
        const isForced = forceUpdateInput ||
                         compareVersions(minRequiredVersionInput, installedAppInfo.version) > 0 ||
                         installedAppInfo.buildNumber < parseInt(minRequiredVersionCodeInput, 10);

        return (
            <ScrollView style={styles.quizSettingsContainer} contentContainerStyle={{ padding: 15 }}>
                {/* STATUS HEADER CARD */}
                <View style={styles.quizHeaderCard}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                            <Text style={styles.quizHeaderTitle}>App Version & Update Controller</Text>
                            <Text style={{ color: "#94a3b8", fontSize: 12, marginTop: 4 }}>
                                Installed: v{installedAppInfo.version} (Build #{installedAppInfo.buildNumber}) • {installedAppInfo.bundleId}
                            </Text>
                        </View>
                        <View style={[
                            styles.apiStatusBadge,
                            { backgroundColor: isForced ? "#7f1d1d" : isHigher ? "#78350f" : "#14532d" }
                        ]}>
                            <Text style={[
                                styles.apiStatusText,
                                { color: isForced ? "#fca5a5" : isHigher ? "#fcd34d" : "#4ade80" }
                            ]}>
                                {isForced ? "● Force Update Active" : isHigher ? "● Soft Update Active" : "● Up-to-Date"}
                            </Text>
                        </View>
                    </View>
                    <Text style={styles.quizHeaderSub}>
                        Push mandatory Google Play updates to users when a higher version is published, or manage Over-the-Air (OTA) hot updates.
                    </Text>
                </View>

                {/* 1. GOOGLE PLAY LIVE CHECK */}
                <View style={styles.quizSectionCard}>
                    <Text style={styles.quizSectionTitle}>1. Google Play Store Verification</Text>
                    <Text style={{ color: "#94a3b8", fontSize: 13, marginBottom: 12 }}>
                        Query the live Google Play Store listing to check what version users see right now.
                    </Text>
                    <View style={styles.apiBtnRow}>
                        <TouchableOpacity
                            style={styles.testApiBtn}
                            onPress={handleCheckPlayStoreLive}
                            disabled={checkingPlayStore}
                        >
                            {checkingPlayStore ? (
                                <ActivityIndicator size="small" color="#fff" />
                            ) : (
                                <Text style={styles.btnText}>🔍 Check Play Store Now</Text>
                            )}
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={styles.prefillBtn}
                            onPress={() => openPlayStore()}
                        >
                            <Text style={styles.btnText}>↗ Open Play Store App</Text>
                        </TouchableOpacity>
                    </View>
                    {playStoreLiveVer && (
                        <View style={{ marginTop: 10, padding: 10, backgroundColor: "#0f172a", borderRadius: 8 }}>
                            <Text style={{ color: "#4ade80", fontSize: 13, fontWeight: "600" }}>
                                ✓ Play Store Listing Version: v{playStoreLiveVer}
                            </Text>
                        </View>
                    )}
                </View>

                {/* 2. VERSION TARGETS & FORCE UPDATE TOGGLE */}
                <View style={styles.quizSectionCard}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                        <Text style={styles.quizSectionTitle}>2. Target Version Rules</Text>
                        <View style={{ flexDirection: "row", alignItems: "center" }}>
                            <Text style={{ color: forceUpdateInput ? "#ef4444" : "#94a3b8", fontSize: 13, fontWeight: "bold", marginRight: 8 }}>
                                {forceUpdateInput ? "Force Update ON" : "Force Update OFF"}
                            </Text>
                            <Switch
                                value={forceUpdateInput}
                                onValueChange={setForceUpdateInput}
                                trackColor={{ false: "#334155", true: "#ef4444" }}
                            />
                        </View>
                    </View>

                    <View style={styles.pointsRow}>
                        <View style={{ flex: 1, marginRight: 8 }}>
                            <Text style={styles.inputLabel}>Latest Version Name</Text>
                            <TextInput
                                style={styles.quizTextInput}
                                value={latestVersionInput}
                                onChangeText={setLatestVersionInput}
                                placeholder="e.g. 1.8"
                                placeholderTextColor="#64748b"
                            />
                        </View>
                        <View style={{ flex: 1, marginLeft: 8 }}>
                            <Text style={styles.inputLabel}>Latest Version Code</Text>
                            <TextInput
                                style={styles.quizTextInput}
                                keyboardType="number-pad"
                                value={latestVersionCodeInput}
                                onChangeText={setLatestVersionCodeInput}
                                placeholder="e.g. 3"
                                placeholderTextColor="#64748b"
                            />
                        </View>
                    </View>

                    <View style={[styles.pointsRow, { marginTop: 8 }]}>
                        <View style={{ flex: 1, marginRight: 8 }}>
                            <Text style={styles.inputLabel}>Min Required Version</Text>
                            <TextInput
                                style={styles.quizTextInput}
                                value={minRequiredVersionInput}
                                onChangeText={setMinRequiredVersionInput}
                                placeholder="e.g. 1.7"
                                placeholderTextColor="#64748b"
                            />
                        </View>
                        <View style={{ flex: 1, marginLeft: 8 }}>
                            <Text style={styles.inputLabel}>Min Required Code</Text>
                            <TextInput
                                style={styles.quizTextInput}
                                keyboardType="number-pad"
                                value={minRequiredVersionCodeInput}
                                onChangeText={setMinRequiredVersionCodeInput}
                                placeholder="e.g. 3"
                                placeholderTextColor="#64748b"
                            />
                        </View>
                    </View>

                    <Text style={styles.helperText}>
                        💡 When "Force Update" is ON, users on any version below Target Version cannot dismiss the update screen and must update from Google Play.
                    </Text>
                </View>

                {/* 3. RELEASE NOTES & MODAL TEXT */}
                <View style={styles.quizSectionCard}>
                    <Text style={styles.quizSectionTitle}>3. Release Notes & Modal Text</Text>

                    <Text style={styles.inputLabel}>Modal Title</Text>
                    <TextInput
                        style={styles.quizTextInput}
                        value={updateTitleInput}
                        onChangeText={setUpdateTitleInput}
                        placeholder="Update Available 🚀"
                        placeholderTextColor="#64748b"
                    />

                    <Text style={styles.inputLabel}>Modal Message</Text>
                    <TextInput
                        style={styles.quizTextInput}
                        value={updateMessageInput}
                        onChangeText={setUpdateMessageInput}
                        placeholder="A new version is available on Google Play..."
                        placeholderTextColor="#64748b"
                    />

                    <Text style={styles.inputLabel}>Release Notes (What's New)</Text>
                    <TextInput
                        style={[styles.quizTextInput, { height: 90, textAlignVertical: "top" }]}
                        value={releaseNotesInput}
                        onChangeText={setReleaseNotesInput}
                        multiline={true}
                        numberOfLines={4}
                        placeholder="• Real ad playback improvements\n• Bug fixes..."
                        placeholderTextColor="#64748b"
                    />

                    <Text style={styles.inputLabel}>Play Store Deep Link</Text>
                    <TextInput
                        style={styles.quizTextInput}
                        value={playStoreUrlInput}
                        onChangeText={setPlayStoreUrlInput}
                        placeholder="market://details?id=com.facevaultapp"
                        placeholderTextColor="#64748b"
                        autoCapitalize="none"
                    />
                </View>

                {/* 4. ON-AIR UPDATER (OTA) STATUS */}
                <View style={styles.quizSectionCard}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                        <Text style={styles.quizSectionTitle}>4. On-Air Updater (HotUpdater OTA)</Text>
                        <View style={[styles.apiStatusBadge, { backgroundColor: "#14532d" }]}>
                            <Text style={[styles.apiStatusText, { color: "#4ade80" }]}>● Active</Text>
                        </View>
                    </View>
                    <Text style={{ color: "#94a3b8", fontSize: 13, lineHeight: 18 }}>
                        ⚡ OTA Server: <Text style={{ color: "#38bdf8" }}>Supabase Edge Functions</Text>{"\n"}
                        ⚡ Live Bundle Fallback: <Text style={{ color: "#38bdf8" }}>OnAirUpdateScreen (Animated Progress)</Text>{"\n"}
                        ⚡ Bundle ID: <Text style={{ color: "#e2e8f0" }}>{installedAppInfo.bundleId}</Text>
                    </Text>
                    <Text style={styles.helperText}>
                        💡 When deploying JS/UI updates via HotUpdater CLI, users automatically see the branded OnAirUpdateScreen while the bundle downloads and auto-reloads.
                    </Text>
                </View>

                {/* ACTIONS */}
                <TouchableOpacity
                    style={[styles.saveQuizBtn, { backgroundColor: "#2563eb" }]}
                    onPress={handleSaveVersionConfig}
                    disabled={versionSaving}
                >
                    {versionSaving ? (
                        <ActivityIndicator size="small" color="#fff" />
                    ) : (
                        <Text style={styles.saveQuizBtnText}>💾 Publish Version Rules to Firebase</Text>
                    )}
                </TouchableOpacity>

                <TouchableOpacity style={styles.resetQuizBtn} onPress={handleResetVersionDefaults}>
                    <Text style={styles.resetQuizBtnText}>↺ Reset to Installed Version</Text>
                </TouchableOpacity>

                <View style={{ height: 40 }} />
            </ScrollView>
        );
    };

    return (
        <SafeAreaView edges={['top']} style={styles.container}>
            <View style={styles.header}>
                <View>
                    <Text style={styles.headerTitle}>Admin Panel</Text>
                    <Text style={styles.headerSub}>Firebase Management Console</Text>
                </View>
                <TouchableOpacity
                    style={styles.logoutBtn}
                    onPress={async () => {
                        await clearAdminSession({ clearRemote: true });
                        await signOut().catch(() => {});
                        navigation.reset({ index: 0, routes: [{ name: "Login" }] });
                    }}
                    activeOpacity={0.7}
                >
                    <Text style={styles.logout}>Logout</Text>
                </TouchableOpacity>
            </View>

            <View style={styles.tabBarContainer}>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.tabBarScroll}
                >
                    {["Pending", "Paid", "Users", "Duplicates", "Blocked", "Messages", "Chats", "Quiz", "Games", "Future", "Version"].map((tab) => (
                        <TouchableOpacity
                            key={tab}
                            style={[styles.tab, activeTab === tab && styles.activeTab]}
                            onPress={() => {
                                if (tab === "Users") setUserFilter("all");
                                setActiveTab(tab);
                            }}
                            activeOpacity={0.7}
                        >
                            <Text style={[styles.tabText, activeTab === tab && styles.activeTabText]}>
                                {tab === "Users" && userCounts.total > 0
                                    ? `Users (${userCounts.total})`
                                    : tab === "Duplicates" && userCounts.duplicates > 0
                                        ? `Duplicates (${userCounts.duplicates})`
                                        : tab === "Blocked" && userCounts.blocked > 0
                                            ? `Blocked (${userCounts.blocked})`
                                            : tab}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
            </View>

            {activeTab === "Users" && !loading && (
                <View style={styles.usersSummaryWrapper}>
                    <View style={styles.usersSummaryBar}>
                        {[
                            { key: "all", label: "Total", value: userCounts.total, color: "#38bdf8", activeBg: "rgba(56, 189, 248, 0.14)" },
                            { key: "active", label: "Active", value: userCounts.active, color: "#f472b6", activeBg: "rgba(244, 114, 182, 0.14)" },
                            { key: "inactive", label: "Inactive", value: userCounts.recent + userCounts.inactive, color: "#ef4444", activeBg: "rgba(239, 68, 68, 0.14)" },
                            { key: "duplicates", label: "Duplicated", value: userCounts.duplicates, color: "#f97316", activeBg: "rgba(249, 115, 22, 0.14)" },
                            { key: "blocked", label: "Blocked", value: userCounts.blocked, color: "#f87171", activeBg: "rgba(239, 68, 68, 0.14)" },
                        ].map((chip) => {
                            const isSelected = userFilter === chip.key;
                            return (
                                <TouchableOpacity
                                    key={chip.key}
                                    style={[
                                        styles.usersSummaryChip,
                                        isSelected && { borderColor: chip.color, backgroundColor: chip.activeBg },
                                    ]}
                                    onPress={() => setUserFilter((prev) => (prev === chip.key ? "all" : chip.key))}
                                    activeOpacity={0.75}
                                >
                                    <Text style={[styles.usersSummaryLabel, isSelected && { color: "#e2e8f0" }]}>
                                        {chip.label}
                                    </Text>
                                    <Text style={[styles.usersSummaryValue, { color: chip.color }]}>
                                        {chip.value}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                    <View style={styles.sessionTotalsRow}>
                        <View style={styles.sessionTotalChip}>
                            <Text style={styles.sessionTotalLabel}>🔑 Logins</Text>
                            <Text style={[styles.sessionTotalValue, { color: "#38bdf8" }]}>{userCounts.totalLogins}</Text>
                        </View>
                        <View style={styles.sessionTotalChip}>
                            <Text style={styles.sessionTotalLabel}>🚪 Logouts</Text>
                            <Text style={[styles.sessionTotalValue, { color: "#f87171" }]}>{userCounts.totalLogouts}</Text>
                        </View>
                        <View style={styles.sessionTotalChip}>
                            <Text style={styles.sessionTotalLabel}>⏱️ Screen Time</Text>
                            <Text style={[styles.sessionTotalValue, { color: "#34d399" }]}>{formatScreenTime(userCounts.totalScreenTimeSeconds)}</Text>
                        </View>
                    </View>
                </View>
            )}

            {activeTab === "Users" && !loading && (
                <View style={styles.duplicateBar}>
                    {userCounts.duplicates > 0 ? (
                        <View style={styles.duplicateActionsRow}>
                            <TouchableOpacity
                                style={[styles.deleteDuplicatesBtn, { flex: 1, backgroundColor: "#1e293b", borderColor: "#f59e0b" }]}
                                onPress={() => setActiveTab("Duplicates")}
                                activeOpacity={0.8}
                            >
                                <Text style={[styles.deleteDuplicatesBtnText, { color: "#fbbf24" }]}>
                                    View / Select ({userCounts.duplicates})
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.deleteDuplicatesBtn, { flex: 1 }]}
                                onPress={handleDeleteDuplicateAccounts}
                                activeOpacity={0.8}
                            >
                                <MaterialCommunityIcons name="account-multiple-remove" size={16} color="#fff" style={{ marginRight: 5 }} />
                                <Text style={styles.deleteDuplicatesBtnText}>
                                    Delete All ({userCounts.duplicates})
                                </Text>
                            </TouchableOpacity>
                        </View>
                    ) : (
                        <View style={styles.noDuplicatesBadge}>
                            <Text style={styles.noDuplicatesText}>✅ 0 Duplicate Accounts Found</Text>
                        </View>
                    )}
                </View>
            )}

            {activeTab === "Duplicates" && !loading && (
                <View style={styles.duplicatesHeaderBanner}>
                    <Text style={styles.duplicatesHeaderTitle}>
                        🔁 Duplicate Accounts ({data.length})
                    </Text>
                    <Text style={styles.blockedHeaderBannerSub}>
                        Select duplicate accounts one by one to delete, or delete all at once. Primary accounts are preserved.
                    </Text>
                    {data.length > 0 && (
                        <View style={[styles.duplicateActionsRow, { marginTop: 10 }]}>
                            <TouchableOpacity
                                style={styles.selectAllDupBtn}
                                onPress={toggleSelectAllDuplicates}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.selectAllDupBtnText}>
                                    {selectedDuplicateIds.length === data.length ? "Deselect All" : "Select All"}
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[
                                    styles.deleteSelectedDupBtn,
                                    selectedDuplicateIds.length === 0 && { opacity: 0.45 },
                                ]}
                                onPress={handleDeleteSelectedDuplicates}
                                disabled={selectedDuplicateIds.length === 0}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.deleteDuplicatesBtnText}>
                                    Delete Selected ({selectedDuplicateIds.length})
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles.deleteAllDupBtn}
                                onPress={handleDeleteDuplicateAccounts}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.deleteDuplicatesBtnText}>
                                    Delete All ({data.length})
                                </Text>
                            </TouchableOpacity>
                        </View>
                    )}
                </View>
            )}

            {activeTab === "Blocked" && !loading && (
                <View style={styles.blockedHeaderBanner}>
                    <Text style={styles.blockedHeaderBannerTitle}>
                        🚫 Blocked Users & Devices ({userCounts.blocked})
                    </Text>
                    <Text style={styles.blockedHeaderBannerSub}>
                        Users blocked due to multiple phone number or failed OTP login attempts on the same device.
                    </Text>
                </View>
            )}

            {activeTab === "Messages" && (
                <TouchableOpacity
                    style={styles.addBtn}
                    onPress={() => handleOpenModal("addMessage", "Add New Message", "")}
                >
                    <Text style={styles.addBtnText}>+ Add New Message</Text>
                </TouchableOpacity>
            )}

            {loading && !refreshing ? (
                <View style={styles.loader}>
                    <ActivityIndicator size="large" color="#2563eb" />
                </View>
            ) : activeTab === "Quiz" ? (
                renderQuizSettings()
            ) : activeTab === "Games" ? (
                renderGamesSettings()
            ) : activeTab === "Future" ? (
                renderFutureSettings()
            ) : activeTab === "Version" ? (
                renderVersionSettings()
            ) : (
                <FlatList
                    data={
                        activeTab === "Users"
                            ? data.filter((u) => {
                                if (userFilter === "active") return (u.activityTier ?? 3) <= 1;
                                if (userFilter === "inactive") return (u.activityTier ?? 3) >= 2;
                                if (userFilter === "duplicates") return Boolean(u.isDuplicate);
                                if (userFilter === "blocked") return Boolean(u.isDeviceBlocked);
                                return true;
                            })
                            : data
                    }
                    keyExtractor={(item) => item.id}
                    renderItem={
                        (activeTab === "Users" || activeTab === "Blocked" || activeTab === "Duplicates") ? renderUserItem :
                            activeTab === "Messages" ? renderMessageItem :
                                activeTab === "Chats" ? renderChatItem :
                                    renderWithdrawItem
                    }
                    ListEmptyComponent={
                        <Text style={styles.empty}>
                            {activeTab === "Users" && userFilter !== "all"
                                ? `No ${userFilter} users found`
                                : `No ${activeTab} data found`}
                        </Text>
                    }
                    contentContainerStyle={{ padding: 15 }}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                />
            )}

            {/* CROSS-PLATFORM INPUT MODAL */}
            <Modal
                transparent={true}
                visible={modalVisible}
                animationType="fade"
                onRequestClose={() => setModalVisible(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>{modalTitle}</Text>
                        <TextInput
                            style={styles.modalInput}
                            placeholder={
                                modalType === "utr"
                                    ? (isPayPalRequest(currentEditItem)
                                        ? "Enter PayPal Transaction ID (e.g. 9AB12345CD)"
                                        : "Enter 12-digit UPI UTR number (e.g. 405812345678)")
                                    : "Enter value..."
                            }
                            placeholderTextColor="#64748b"
                            value={modalValue}
                            onChangeText={setModalValue}
                            keyboardType={modalType === "coins" ? "numeric" : "default"}
                            multiline={modalType !== "coins" && modalType !== "utr"}
                            autoFocus={true}
                        />
                        <View style={styles.modalButtons}>
                            <TouchableOpacity style={styles.modalCancel} onPress={() => setModalVisible(false)}>
                                <Text style={styles.modalBtnText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.modalSubmit} onPress={handleModalSubmit}>
                                <Text style={styles.modalBtnText}>Save Changes</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* 🛡️ Full Fraud Audit Modal (User Withdrawal History) */}
            <Modal
                visible={!!selectedUserForFraud}
                transparent={true}
                animationType="slide"
                onRequestClose={() => setSelectedUserForFraud(null)}
            >
                <View style={styles.fraudModalOverlay}>
                    <View style={styles.fraudModalContent}>
                        {/* Header */}
                        <View style={styles.fraudModalHeader}>
                            <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={styles.fraudModalTitle}>
                                    🛡️ User Audit & Coin History
                                </Text>
                                <Text style={styles.fraudModalSub} numberOfLines={1}>
                                    {selectedUserForFraud?.full_name || selectedUserForFraud?.name || "User"} • {selectedUserForFraud?.mobile || selectedUserForFraud?.email || "N/A"}
                                </Text>
                            </View>
                            <TouchableOpacity
                                style={styles.fraudCloseBtn}
                                onPress={() => setSelectedUserForFraud(null)}
                                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                            >
                                <MaterialCommunityIcons name="close" size={22} color="#fff" />
                            </TouchableOpacity>
                        </View>

                        {/* Segmented Audit Switcher */}
                        <View style={styles.modalTabBar}>
                            <TouchableOpacity
                                style={[styles.modalTabBtn, fraudModalTab === "coins" && styles.modalTabBtnActive]}
                                onPress={() => setFraudModalTab("coins")}
                            >
                                <Text style={[styles.modalTabBtnText, fraudModalTab === "coins" && styles.modalTabBtnTextActive]}>
                                    🪙 Coins & Watch History
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.modalTabBtn, fraudModalTab === "withdrawals" && styles.modalTabBtnActive]}
                                onPress={() => setFraudModalTab("withdrawals")}
                            >
                                <Text style={[styles.modalTabBtnText, fraudModalTab === "withdrawals" && styles.modalTabBtnTextActive]}>
                                    💸 Withdrawals ({selectedUserForFraud?.withdrawals?.length || 0})
                                </Text>
                            </TouchableOpacity>
                        </View>

                        {fraudModalTab === "coins" ? (
                            (() => {
                                const activeTx = liveUserTransactions.length > 0 ? liveUserTransactions : (selectedUserForFraud?.transactions || []);
                                const currentBal = selectedUserForFraud?.walletBalance || 0;
                                const totalPaid = selectedUserForFraud?.withdrawStats?.totalPaidCoins || 0;
                                const totalPending = selectedUserForFraud?.withdrawStats?.totalPendingCoins || 0;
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
                                    selectedUserForFraud?.coinStats?.adminCoins || 0,
                                    currentBal,
                                    totalWithdrawn
                                );

                                const filteredTx = activeTx.filter(t => {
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
                                        {/* 🌟 Clean 3-Way Reconciliation Card (100% Matched) */}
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

                                        {/* 📺 Hero Card: Full Watch Ads Breakdown */}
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

                                        {/* 📊 All Coin Sources Grid */}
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

                                        {/* Filter Chips */}
                                        <View style={styles.filterRow}>
                                            <TouchableOpacity
                                                style={[styles.filterChip, coinFilter === "all" && styles.filterChipActive]}
                                                onPress={() => setCoinFilter("all")}
                                            >
                                                <Text style={[styles.filterChipText, coinFilter === "all" && styles.filterChipTextActive]}>
                                                    All ({activeTx.length})
                                                </Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity
                                                style={[styles.filterChip, coinFilter === "watch" && styles.filterChipActive]}
                                                onPress={() => setCoinFilter("watch")}
                                            >
                                                <Text style={[styles.filterChipText, coinFilter === "watch" && styles.filterChipTextActive]}>
                                                    📺 Watch Ads ({watchCount})
                                                </Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity
                                                style={[styles.filterChip, coinFilter === "daily" && styles.filterChipActive]}
                                                onPress={() => setCoinFilter("daily")}
                                            >
                                                <Text style={[styles.filterChipText, coinFilter === "daily" && styles.filterChipTextActive]}>
                                                    🎁 Daily Spin ({dailyBonusCount})
                                                </Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity
                                                style={[styles.filterChip, coinFilter === "quiz" && styles.filterChipActive]}
                                                onPress={() => setCoinFilter("quiz")}
                                            >
                                                <Text style={[styles.filterChipText, coinFilter === "quiz" && styles.filterChipTextActive]}>
                                                    🧠 Quiz ({quizCount})
                                                </Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity
                                                style={[styles.filterChip, coinFilter === "game" && styles.filterChipActive]}
                                                onPress={() => setCoinFilter("game")}
                                            >
                                                <Text style={[styles.filterChipText, coinFilter === "game" && styles.filterChipTextActive]}>
                                                    🎮 Games ({gameCount})
                                                </Text>
                                            </TouchableOpacity>
                                            <TouchableOpacity
                                                style={[styles.filterChip, coinFilter === "admin" && styles.filterChipActive]}
                                                onPress={() => setCoinFilter("admin")}
                                            >
                                                <Text style={[styles.filterChipText, coinFilter === "admin" && styles.filterChipTextActive]}>
                                                    👑 Admin ({adminCount})
                                                </Text>
                                            </TouchableOpacity>
                                        </View>

                                        {/* Full Transaction History Ledger */}
                                        <Text style={styles.fraudListHeader}>
                                            Coin Transactions Ledger ({filteredTx.length})
                                        </Text>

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
                                {/* User Risk Overview Box */}
                                <View style={styles.fraudOverviewBox}>
                                    <View style={styles.fraudOverviewRow}>
                                        <Text style={styles.fraudOverviewLabel}>Current Wallet:</Text>
                                        <Text style={styles.fraudOverviewVal}>🪙 {selectedUserForFraud?.walletBalance || 0} Coins</Text>
                                    </View>
                                    <View style={styles.fraudOverviewRow}>
                                        <Text style={styles.fraudOverviewLabel}>Total Paid Coins:</Text>
                                        <Text style={[styles.fraudOverviewVal, { color: "#10b981" }]}>
                                            🪙 {selectedUserForFraud?.withdrawStats?.totalPaidCoins || 0} Coins
                                        </Text>
                                    </View>
                                    <View style={styles.fraudOverviewRow}>
                                        <Text style={styles.fraudOverviewLabel}>Primary UPI / PayPal:</Text>
                                        <Text style={styles.fraudOverviewVal} numberOfLines={1}>{selectedUserForFraud?.upi || "N/A"}</Text>
                                    </View>
                                    {selectedUserForFraud?.withdrawStats?.multiUpiCount > 1 && (
                                        <View style={[styles.fraudAlertBadge, { marginTop: 6 }]}>
                                            <MaterialCommunityIcons name="alert" size={14} color="#ef4444" style={{ marginRight: 4 }} />
                                            <Text style={styles.fraudAlertText}>
                                                Multi-Account Warning: Requested payouts to {selectedUserForFraud.withdrawStats.multiUpiCount} different UPI/PayPal accounts!
                                            </Text>
                                        </View>
                                    )}
                                </View>

                                {/* Withdrawal Transactions List */}
                                <Text style={styles.fraudListHeader}>
                                    All Withdrawal Requests ({selectedUserForFraud?.withdrawals?.length || 0})
                                </Text>

                                {(!selectedUserForFraud?.withdrawals || selectedUserForFraud.withdrawals.length === 0) ? (
                                    <View style={styles.emptyFraudBox}>
                                        <MaterialCommunityIcons name="check-circle-outline" size={40} color="#64748b" />
                                        <Text style={styles.emptyFraudText}>No withdrawal requests on record for this user.</Text>
                                    </View>
                                ) : (
                                    selectedUserForFraud.withdrawals.map((w, index) => {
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

                                                {/* Quick Actions if Pending */}
                                                {isPending && (
                                                    <View style={[styles.actionRow, { marginTop: 10 }]}>
                                                        <TouchableOpacity
                                                            style={styles.paidBtn}
                                                            onPress={() => {
                                                                setSelectedUserForFraud(null);
                                                                handleMarkAsPaid(w);
                                                            }}
                                                        >
                                                            <Text style={styles.btnText}>Mark Paid</Text>
                                                        </TouchableOpacity>
                                                        <TouchableOpacity
                                                            style={styles.rejectBtn}
                                                            onPress={() => {
                                                                setSelectedUserForFraud(null);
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
        paddingTop: 14,
        paddingBottom: 14,
        paddingHorizontal: 16,
        backgroundColor: "#1e293b",
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        borderBottomWidth: 1,
        borderBottomColor: "#334155",
    },
    headerTitle: { color: "#fff", fontSize: 18, fontWeight: "bold" },
    headerSub: { color: "#64748b", fontSize: 11, marginTop: 1 },
    logoutBtn: {
        backgroundColor: "rgba(239, 68, 68, 0.12)",
        borderWidth: 1,
        borderColor: "rgba(239, 68, 68, 0.3)",
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
    },
    logout: { color: "#ef4444", fontWeight: "700", fontSize: 13 },

    tabBarContainer: {
        backgroundColor: "#111827",
        borderBottomWidth: 1,
        borderBottomColor: "#1e293b",
        paddingVertical: 8,
    },
    tabBarScroll: {
        paddingHorizontal: 12,
        gap: 8,
        flexDirection: "row",
    },
    tab: {
        paddingHorizontal: 16,
        paddingVertical: 8,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 20,
        backgroundColor: "#1e293b",
    },
    activeTab: {
        backgroundColor: "#2563eb",
    },
    tabText: {
        color: "#94a3b8",
        fontWeight: "600",
        fontSize: 13,
    },
    activeTabText: {
        color: "#fff",
        fontWeight: "bold",
    },

    loader: { flex: 1, justifyContent: "center", alignItems: "center" },
    empty: { color: "#94a3b8", textAlign: "center", marginTop: 50 },

    addBtn: { backgroundColor: "#2563eb", margin: 15, padding: 12, borderRadius: 10, alignItems: "center" },
    addBtnText: { color: "#fff", fontWeight: "bold" },

    card: {
        backgroundColor: "#1e293b",
        padding: 15,
        borderRadius: 12,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: "#334155",
    },
    cardRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 8,
    },
    userInfoMinimal: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        marginRight: 10,
    },
    avatarContainer: {
        position: "relative",
    },
    avatar: {
        width: 48,
        height: 48,
        borderRadius: 24,
    },
    avatarPlaceholder: {
        backgroundColor: "#334155",
        justifyContent: "center",
        alignItems: "center",
    },
    avatarInitials: {
        color: "#94a3b8",
        fontSize: 18,
        fontWeight: "bold",
    },
    userTextInfo: {
        flex: 1,
        justifyContent: "center",
    },
    balanceTag: {
        backgroundColor: "#064e3b",
        borderWidth: 1,
        borderColor: "#10b981",
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
    },
    balanceTagSmall: {
        backgroundColor: "#1e3a8a",
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 12,
        marginTop: 4,
        alignSelf: "flex-start",
    },
    walletBalanceText: {
        color: "#34d399",
        fontWeight: "bold",
        fontSize: 14,
    },
    divider: { height: 1, backgroundColor: "#334155", marginVertical: 12 },
    sectionLabel: { color: "#38bdf8", fontSize: 12, fontWeight: "700", marginBottom: 5, textTransform: "uppercase" },
    deviceBox: { backgroundColor: "#0f172a", padding: 10, borderRadius: 8, marginBottom: 10 },
    deviceText: { color: "#94a3b8", fontSize: 12, fontFamily: Platform.OS === "ios" ? "Courier" : "monospace" },
    name: { color: "#fff", fontSize: 16, fontWeight: "bold" },
    amount: { color: "#4ade80", fontSize: 18, fontWeight: "bold" },
    detail: { color: "#94a3b8", fontSize: 14 },
    methodBadge: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        alignSelf: "center",
    },
    methodBadgeText: {
        color: "#fff",
        fontSize: 11,
        fontWeight: "bold",
    },
    infoLine: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginTop: 4,
    },
    copyLabel: {
        color: "#38bdf8",
        fontSize: 11,
        fontWeight: "bold",
        textTransform: "uppercase",
        backgroundColor: "#0f172a",
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: "#1e3a8a",
    },
    remainingText: {
        color: "#facc15",
        fontSize: 12,
        fontWeight: "600",
        marginTop: 2,
    },
    date: { color: "#64748b", fontSize: 12, marginTop: 8 },
    userCardActionRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginTop: 4,
    },
    chatUserBtn: {
        flex: 2,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#2563eb",
        paddingVertical: 10,
        borderRadius: 8,
    },
    chatUserBtnText: {
        color: "#fff",
        fontWeight: "bold",
        fontSize: 13,
    },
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
    editCoinsBtnText: {
        color: "#f59e0b",
        fontWeight: "bold",
        fontSize: 13,
    },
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
    deleteUserBtnText: {
        color: "#ef4444",
        fontWeight: "bold",
        fontSize: 13,
    },

    actionRow: { flexDirection: "row", marginTop: 15, gap: 10, alignItems: 'center' },
    paidBtn: { flex: 1, backgroundColor: "#22c55e", padding: 10, borderRadius: 8, alignItems: "center" },
    rejectBtn: { flex: 1, backgroundColor: "#f97316", padding: 10, borderRadius: 8, alignItems: "center" },
    deleteBtn: { flex: 1, backgroundColor: "#ef4444", padding: 10, borderRadius: 8, alignItems: "center" },
    btnText: { color: "#fff", fontWeight: "bold" },

    // Modal Styles
    modalOverlay: {
        flex: 1,
        backgroundColor: "rgba(0,0,0,0.8)",
        justifyContent: "center",
        alignItems: "center",
        padding: 20
    },
    modalContent: {
        backgroundColor: "#1e293b",
        width: "100%",
        borderRadius: 15,
        padding: 20,
        borderWidth: 1,
        borderColor: "#334155"
    },
    modalTitle: { color: "#fff", fontSize: 18, fontWeight: "bold", marginBottom: 15 },
    modalInput: {
        backgroundColor: "#0f172a",
        color: "#fff",
        borderRadius: 8,
        padding: 12,
        fontSize: 16,
        marginBottom: 20,
        textAlignVertical: "top"
    },
    modalButtons: { flexDirection: "row", gap: 10 },
    modalCancel: { flex: 1, padding: 12, borderRadius: 8, alignItems: "center", backgroundColor: "#334155" },
    modalSubmit: { flex: 2, padding: 12, borderRadius: 8, alignItems: "center", backgroundColor: "#2563eb" },
    modalBtnText: { color: "#fff", fontWeight: "bold" },

    statusDot: {
        width: 12,
        height: 12,
        borderRadius: 6,
        position: 'absolute',
        top: -2,
        right: -2,
        zIndex: 10,
        borderWidth: 2,
        borderColor: '#1e293b'
    },
    deleteMiniBtn: {
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 4,
        backgroundColor: '#450a0a',
        borderWidth: 1,
        borderColor: '#ef4444'
    },
    deleteMiniText: {
        color: '#ef4444',
        fontSize: 10,
        fontWeight: 'bold'
    },
    unreadBadge: {
        width: 12,
        height: 12,
        borderRadius: 6,
        backgroundColor: '#2563eb',
        marginLeft: 10
    },

    // Quiz Controller Styles
    quizSettingsContainer: {
        flex: 1,
    },
    quizHeaderCard: {
        backgroundColor: "#1e293b",
        padding: 16,
        borderRadius: 12,
        marginBottom: 16,
        borderWidth: 1,
        borderColor: "#334155",
    },
    quizHeaderTitle: {
        color: "#fff",
        fontSize: 18,
        fontWeight: "bold",
    },
    quizHeaderSub: {
        color: "#94a3b8",
        fontSize: 13,
        marginTop: 8,
        lineHeight: 18,
    },
    apiStatusBadge: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 20,
    },
    apiStatusText: {
        fontSize: 12,
        fontWeight: "bold",
    },
    quizSectionCard: {
        backgroundColor: "#1e293b",
        padding: 16,
        borderRadius: 12,
        marginBottom: 16,
        borderWidth: 1,
        borderColor: "#334155",
    },
    quizSectionTitle: {
        color: "#38bdf8",
        fontSize: 15,
        fontWeight: "bold",
        marginBottom: 8,
    },
    inputLabel: {
        color: "#cbd5e1",
        fontSize: 13,
        fontWeight: "600",
        marginBottom: 6,
        marginTop: 8,
    },
    quizTextInput: {
        backgroundColor: "#0f172a",
        color: "#fff",
        borderRadius: 8,
        padding: 12,
        fontSize: 14,
        borderWidth: 1,
        borderColor: "#334155",
    },
    apiBtnRow: {
        flexDirection: "row",
        gap: 10,
        marginTop: 12,
    },
    testApiBtn: {
        flex: 1,
        backgroundColor: "#0284c7",
        paddingVertical: 12,
        paddingHorizontal: 10,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
    },
    prefillBtn: {
        flex: 1,
        backgroundColor: "#6366f1",
        paddingVertical: 12,
        paddingHorizontal: 10,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
    },
    helperText: {
        color: "#64748b",
        fontSize: 12,
        marginTop: 10,
        fontStyle: "italic",
    },
    pointsRow: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    saveQuizBtn: {
        backgroundColor: "#22c55e",
        paddingVertical: 15,
        borderRadius: 10,
        alignItems: "center",
        justifyContent: "center",
        marginTop: 10,
        shadowColor: "#22c55e",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 6,
        elevation: 4,
    },
    saveQuizBtnText: {
        color: "#fff",
        fontSize: 16,
        fontWeight: "bold",
    },
    resetQuizBtn: {
        backgroundColor: "#334155",
        paddingVertical: 12,
        borderRadius: 10,
        alignItems: "center",
        marginTop: 12,
    },
    resetQuizBtnText: {
        color: "#94a3b8",
        fontSize: 14,
        fontWeight: "600",
    },

    // 🛡️ Fraud Check & User Withdrawal Audit Styles
    fraudSummaryBox: {
        backgroundColor: "#0b1329",
        borderRadius: 10,
        padding: 12,
        marginTop: 10,
        borderWidth: 1,
        borderColor: "rgba(56, 189, 248, 0.25)",
    },
    fraudHeaderRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 8,
    },
    fraudTitle: {
        color: "#38bdf8",
        fontSize: 13,
        fontWeight: "bold",
    },
    pendingBadge: {
        backgroundColor: "rgba(245, 158, 11, 0.15)",
        borderWidth: 1,
        borderColor: "#f59e0b",
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
    },
    pendingBadgeText: {
        color: "#f59e0b",
        fontSize: 10,
        fontWeight: "bold",
    },
    fraudGrid: {
        flexDirection: "row",
        backgroundColor: "#0f172a",
        borderRadius: 8,
        paddingVertical: 8,
        paddingHorizontal: 6,
        justifyContent: "space-around",
        marginBottom: 8,
    },
    fraudGridItem: {
        alignItems: "center",
    },
    fraudGridLabel: {
        color: "#94a3b8",
        fontSize: 11,
        marginBottom: 2,
    },
    fraudGridValue: {
        color: "#fff",
        fontSize: 14,
        fontWeight: "bold",
    },
    fraudAlertBadge: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: "rgba(239, 68, 68, 0.12)",
        borderWidth: 1,
        borderColor: "rgba(239, 68, 68, 0.35)",
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        marginBottom: 8,
    },
    fraudAlertText: {
        color: "#ef4444",
        fontSize: 11,
        fontWeight: "700",
        flex: 1,
    },
    viewHistoryBtn: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(56, 189, 248, 0.12)",
        borderWidth: 1,
        borderColor: "#38bdf8",
        paddingVertical: 8,
        borderRadius: 8,
        marginTop: 4,
    },
    viewHistoryBtnText: {
        color: "#38bdf8",
        fontSize: 12,
        fontWeight: "bold",
    },

    // Fraud Modal
    fraudModalOverlay: {
        flex: 1,
        backgroundColor: "rgba(0,0,0,0.85)",
        justifyContent: "flex-end",
    },
    fraudModalContent: {
        backgroundColor: "#1e293b",
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        padding: 16,
        maxHeight: "90%",
        borderTopWidth: 1,
        borderTopColor: "#334155",
    },
    fraudModalHeader: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        paddingBottom: 12,
        borderBottomWidth: 1,
        borderBottomColor: "#334155",
    },
    fraudModalTitle: {
        color: "#fff",
        fontSize: 17,
        fontWeight: "bold",
    },
    fraudModalSub: {
        color: "#94a3b8",
        fontSize: 12,
        marginTop: 2,
    },
    fraudCloseBtn: {
        padding: 6,
        borderRadius: 8,
        backgroundColor: "#334155",
    },
    fraudOverviewBox: {
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 12,
        marginTop: 12,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: "#334155",
    },
    fraudOverviewRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginVertical: 2,
    },
    fraudOverviewLabel: {
        color: "#94a3b8",
        fontSize: 12,
    },
    fraudOverviewVal: {
        color: "#fff",
        fontSize: 13,
        fontWeight: "bold",
    },
    fraudListHeader: {
        color: "#cbd5e1",
        fontSize: 13,
        fontWeight: "bold",
        marginBottom: 10,
    },
    emptyFraudBox: {
        alignItems: "center",
        justifyContent: "center",
        paddingVertical: 40,
    },
    emptyFraudText: {
        color: "#64748b",
        fontSize: 13,
        marginTop: 8,
    },
    fraudScroll: {
        maxHeight: 400,
    },
    fraudHistoryCard: {
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 12,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: "#334155",
    },
    fraudHistoryCardHeader: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
    },
    fraudCoinsText: {
        color: "#fff",
        fontSize: 15,
        fontWeight: "bold",
    },
    fraudRupeesText: {
        color: "#94a3b8",
        fontSize: 12,
        fontWeight: "600",
        marginLeft: 6,
    },
    fraudStatusBadge: {
        borderWidth: 1,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 6,
    },
    fraudStatusText: {
        fontSize: 11,
        fontWeight: "bold",
    },

    // 🪙 Coin Earnings & Watch History Breakdown Styles
    coinEarningsSummaryBox: {
        backgroundColor: "#0d1829",
        borderRadius: 10,
        padding: 10,
        marginTop: 8,
        marginBottom: 8,
        borderWidth: 1,
        borderColor: "rgba(56, 189, 248, 0.2)",
    },
    coinEarningsHeader: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 6,
    },
    coinEarningsTitle: {
        color: "#38bdf8",
        fontSize: 12,
        fontWeight: "bold",
    },
    totalEarnedLabel: {
        color: "#94a3b8",
        fontSize: 11,
    },
    coinGrid: {
        flexDirection: "row",
        gap: 6,
    },
    coinGridItem: {
        flex: 1,
        backgroundColor: "#0f172a",
        borderRadius: 6,
        padding: 6,
        alignItems: "center",
        borderWidth: 1,
        borderColor: "#334155",
    },
    coinGridLabel: {
        color: "#94a3b8",
        fontSize: 10,
    },
    coinGridValue: {
        color: "#fff",
        fontSize: 13,
        fontWeight: "bold",
        marginVertical: 1,
    },
    coinGridSub: {
        color: "#64748b",
        fontSize: 9,
        textAlign: "center",
    },

    // Modal Tab Bar
    modalTabBar: {
        flexDirection: "row",
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 4,
        marginVertical: 10,
        borderWidth: 1,
        borderColor: "#334155",
    },
    modalTabBtn: {
        flex: 1,
        paddingVertical: 8,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
    },
    modalTabBtnActive: {
        backgroundColor: "#2563eb",
    },
    modalTabBtnText: {
        color: "#94a3b8",
        fontSize: 12,
        fontWeight: "600",
    },
    modalTabBtnTextActive: {
        color: "#fff",
        fontWeight: "bold",
    },

    // Watch Ads Hero Banner
    watchHeroCard: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        backgroundColor: "rgba(14, 165, 233, 0.12)",
        borderWidth: 1.5,
        borderColor: "#38bdf8",
        borderRadius: 12,
        padding: 14,
        marginBottom: 10,
    },
    watchHeroLeft: {
        flexDirection: "row",
        alignItems: "center",
        flex: 1,
    },
    watchHeroTitle: {
        color: "#fff",
        fontSize: 14,
        fontWeight: "bold",
    },
    watchHeroSub: {
        color: "#38bdf8",
        fontSize: 11,
        marginTop: 2,
    },
    watchHeroCoins: {
        color: "#38bdf8",
        fontSize: 18,
        fontWeight: "900",
    },

    // Sources Grid
    coinSourcesGrid: {
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 8,
        marginBottom: 10,
    },
    coinSourceCard: {
        width: "48.5%",
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 10,
        borderWidth: 1,
        borderColor: "#334155",
    },
    coinSourceCardLabel: {
        color: "#94a3b8",
        fontSize: 11,
        fontWeight: "600",
        marginBottom: 4,
    },
    coinSourceCardVal: {
        fontSize: 16,
        fontWeight: "bold",
    },
    coinSourceCardSub: {
        color: "#64748b",
        fontSize: 10,
        marginTop: 2,
    },

    // Verified Badge
    verifiedBadge: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: "rgba(16, 185, 129, 0.12)",
        borderWidth: 1,
        borderColor: "rgba(16, 185, 129, 0.4)",
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        marginBottom: 10,
    },
    verifiedBadgeText: {
        color: "#10b981",
        fontSize: 11,
        fontWeight: "700",
        flex: 1,
    },

    // Filter Chips Row
    filterRow: {
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 6,
        marginBottom: 10,
    },
    filterChip: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 16,
        backgroundColor: "#0f172a",
        borderWidth: 1,
        borderColor: "#334155",
    },
    filterChipActive: {
        backgroundColor: "#38bdf8",
        borderColor: "#38bdf8",
    },
    filterChipText: {
        color: "#94a3b8",
        fontSize: 11,
        fontWeight: "600",
    },
    filterChipTextActive: {
        color: "#0a0f1f",
        fontWeight: "bold",
    },

    // Transaction Card
    txCard: {
        backgroundColor: "#0f172a",
        borderRadius: 8,
        padding: 10,
        marginBottom: 6,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    txCardHeader: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
    },
    txCardTitle: {
        color: "#fff",
        fontSize: 12,
        fontWeight: "600",
    },
    txCardDate: {
        color: "#64748b",
        fontSize: 10,
        marginTop: 2,
    },
    txCardAmount: {
        fontSize: 13,
        fontWeight: "bold",
    },
    txCardBalance: {
        color: "#94a3b8",
        fontSize: 10,
        marginTop: 1,
    },

    // 🌟 Ultra Clean User Card Styles
    cleanUserCard: {
        backgroundColor: "#111827",
        borderRadius: 14,
        padding: 14,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    cleanHeaderRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 10,
    },
    cleanUserMain: {
        flexDirection: "row",
        alignItems: "center",
        flex: 1,
    },
    cleanUserName: {
        color: "#fff",
        fontSize: 15,
        fontWeight: "bold",
    },
    cleanUserSub: {
        color: "#94a3b8",
        fontSize: 12,
        marginTop: 1,
    },
    cleanBalancePill: {
        backgroundColor: "rgba(34, 197, 94, 0.12)",
        borderWidth: 1,
        borderColor: "#22c55e",
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 10,
        alignItems: "center",
    },
    cleanBalanceLabel: {
        color: "#22c55e",
        fontSize: 9,
        fontWeight: "bold",
    },
    cleanBalanceValue: {
        color: "#fff",
        fontSize: 13,
        fontWeight: "bold",
    },
    cleanFinRow: {
        flexDirection: "row",
        backgroundColor: "#0a0f1d",
        borderRadius: 10,
        paddingVertical: 10,
        paddingHorizontal: 8,
        justifyContent: "space-around",
        alignItems: "center",
        borderWidth: 1,
        borderColor: "#1e293b",
        marginBottom: 8,
    },
    cleanFinCol: {
        alignItems: "center",
        flex: 1,
    },
    cleanFinLabel: {
        color: "#94a3b8",
        fontSize: 11,
        marginBottom: 2,
    },
    cleanFinVal: {
        fontSize: 13,
        fontWeight: "bold",
    },
    cleanFinCount: {
        fontSize: 10,
        color: "#64748b",
        fontWeight: "normal",
    },
    cleanFinDivider: {
        width: 1,
        height: 24,
        backgroundColor: "#1e293b",
    },
    cleanPendingNotice: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: "rgba(245, 158, 11, 0.1)",
        borderWidth: 1,
        borderColor: "rgba(245, 158, 11, 0.3)",
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        marginBottom: 8,
    },
    cleanPendingNoticeText: {
        color: "#f59e0b",
        fontSize: 11,
        fontWeight: "600",
    },
    cleanRiskNotice: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: "rgba(239, 68, 68, 0.1)",
        borderWidth: 1,
        borderColor: "rgba(239, 68, 68, 0.3)",
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        marginBottom: 8,
    },
    cleanRiskNoticeText: {
        color: "#ef4444",
        fontSize: 11,
        fontWeight: "600",
    },
    cleanMetaRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 10,
        paddingHorizontal: 2,
    },
    cleanMetaItem: {
        flexDirection: "row",
        alignItems: "center",
        flex: 1,
        marginRight: 10,
    },
    cleanMetaLabel: {
        color: "#64748b",
        fontSize: 11,
        marginRight: 4,
    },
    cleanMetaVal: {
        color: "#cbd5e1",
        fontSize: 11,
        fontWeight: "600",
    },
    cleanCopyHint: {
        color: "#38bdf8",
        fontSize: 10,
        fontWeight: "bold",
        marginLeft: 6,
        backgroundColor: "rgba(56, 189, 248, 0.12)",
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 4,
    },
    cleanMetaDate: {
        color: "#64748b",
        fontSize: 10,
    },
    cleanActionRow: {
        flexDirection: "row",
        gap: 6,
        alignItems: "center",
    },
    cleanAuditBtn: {
        flex: 1.5,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(56, 189, 248, 0.14)",
        borderWidth: 1,
        borderColor: "#38bdf8",
        paddingVertical: 8,
        borderRadius: 8,
    },
    cleanAuditBtnText: {
        color: "#38bdf8",
        fontSize: 12,
        fontWeight: "bold",
    },
    cleanChatBtn: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#1e293b",
        paddingVertical: 8,
        borderRadius: 8,
    },
    cleanChatBtnText: {
        color: "#cbd5e1",
        fontSize: 12,
        fontWeight: "600",
    },
    cleanEditBtn: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#1e293b",
        paddingVertical: 8,
        borderRadius: 8,
    },
    cleanEditBtnText: {
        color: "#cbd5e1",
        fontSize: 12,
        fontWeight: "600",
    },
    cleanDeleteBtn: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: "rgba(239, 68, 68, 0.12)",
        borderWidth: 1,
        borderColor: "rgba(239, 68, 68, 0.25)",
        alignItems: "center",
        justifyContent: "center",
    },

    // Clean Reconciliation Card in Modal
    cleanReconcileCard: {
        flexDirection: "row",
        backgroundColor: "#0b1329",
        borderWidth: 1.5,
        borderColor: "rgba(56, 189, 248, 0.35)",
        borderRadius: 12,
        paddingVertical: 12,
        paddingHorizontal: 8,
        justifyContent: "space-around",
        alignItems: "center",
        marginBottom: 12,
    },
    cleanReconcileCol: {
        alignItems: "center",
        flex: 1,
    },
    cleanReconcileLabel: {
        color: "#94a3b8",
        fontSize: 11,
        fontWeight: "600",
        marginBottom: 3,
    },
    cleanReconcileVal: {
        fontSize: 14,
        fontWeight: "bold",
    },
    cleanReconcileSub: {
        color: "#64748b",
        fontSize: 10,
        marginTop: 1,
    },
    cleanReconcileSign: {
        color: "#64748b",
        fontSize: 16,
        fontWeight: "bold",
        paddingHorizontal: 2,
    },
    usersSummaryWrapper: {
        backgroundColor: "#111827",
        borderBottomWidth: 1,
        borderBottomColor: "#1e293b",
    },
    usersSummaryBar: {
        flexDirection: "row",
        backgroundColor: "#111827",
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: 6,
        gap: 8,
    },
    sessionTotalsRow: {
        flexDirection: "row",
        paddingHorizontal: 12,
        paddingBottom: 10,
        gap: 8,
    },
    sessionTotalChip: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: "#0f172a",
        borderRadius: 8,
        paddingVertical: 6,
        paddingHorizontal: 10,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    sessionTotalLabel: {
        color: "#94a3b8",
        fontSize: 11,
        fontWeight: "600",
    },
    sessionTotalValue: {
        fontSize: 14,
        fontWeight: "800",
    },
    usersSummaryChip: {
        flex: 1,
        backgroundColor: "#1e293b",
        borderRadius: 10,
        paddingVertical: 8,
        paddingHorizontal: 6,
        alignItems: "center",
        borderWidth: 1,
        borderColor: "#334155",
    },
    usersSummaryLabel: {
        color: "#94a3b8",
        fontSize: 10,
        fontWeight: "600",
        marginBottom: 2,
    },
    usersSummaryValue: {
        fontSize: 15,
        fontWeight: "800",
    },
    sessionInfoBox: {
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 10,
        marginTop: 4,
        marginBottom: 6,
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
        backgroundColor: "rgba(15, 23, 42, 0.9)",
    },
    activityBadgeDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        marginRight: 5,
    },
    activityBadgeText: {
        fontSize: 11,
        fontWeight: "700",
    },
    authStateBadge: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 12,
        borderWidth: 1,
    },
    authStateIn: {
        backgroundColor: "rgba(34, 197, 94, 0.12)",
        borderColor: "rgba(34, 197, 94, 0.35)",
    },
    authStateOut: {
        backgroundColor: "rgba(239, 68, 68, 0.12)",
        borderColor: "rgba(239, 68, 68, 0.35)",
    },
    authStateText: {
        fontSize: 11,
        fontWeight: "700",
    },
    sessionInfoText: {
        color: "#94a3b8",
        fontSize: 12,
        marginBottom: 4,
    },
    sessionInfoValue: {
        color: "#e2e8f0",
        fontWeight: "600",
    },
    sessionCountsRow: {
        flexDirection: "row",
        gap: 8,
        marginTop: 6,
        marginBottom: 2,
    },
    sessionCountPill: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: "#111827",
        borderRadius: 8,
        paddingHorizontal: 9,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    sessionCountLabel: {
        color: "#94a3b8",
        fontSize: 11,
        fontWeight: "600",
    },
    sessionCountValue: {
        fontSize: 13,
        fontWeight: "800",
    },
    blockedAlertBox: {
        marginTop: 6,
        paddingTop: 6,
        borderTopWidth: 1,
        borderTopColor: "#1e293b",
    },
    blockedAlertRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
    },
    blockedMetaText: {
        color: "#fca5a5",
        fontSize: 11,
        marginTop: 3,
    },
    blockedNamePill: {
        backgroundColor: "rgba(239, 68, 68, 0.18)",
        borderWidth: 1,
        borderColor: "#ef4444",
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 6,
    },
    blockedNamePillText: {
        color: "#f87171",
        fontSize: 9,
        fontWeight: "800",
    },
    blockedHeaderBanner: {
        backgroundColor: "rgba(239, 68, 68, 0.1)",
        borderBottomWidth: 1,
        borderBottomColor: "rgba(239, 68, 68, 0.3)",
        paddingHorizontal: 14,
        paddingVertical: 10,
    },
    blockedHeaderBannerTitle: {
        color: "#f87171",
        fontSize: 14,
        fontWeight: "800",
    },
    blockedHeaderBannerSub: {
        color: "#cbd5e1",
        fontSize: 11,
        marginTop: 2,
    },
    blockedAlertText: {
        color: "#f87171",
        fontSize: 11,
        fontWeight: "700",
        flex: 1,
        marginRight: 8,
    },
    unblockMiniBtn: {
        backgroundColor: "rgba(34, 197, 94, 0.15)",
        borderWidth: 1,
        borderColor: "#22c55e",
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    unblockMiniText: {
        color: "#22c55e",
        fontSize: 11,
        fontWeight: "700",
    },
    adminAddedBanner: {
        marginTop: 8,
        backgroundColor: "rgba(250, 204, 21, 0.1)",
        borderWidth: 1,
        borderColor: "rgba(250, 204, 21, 0.35)",
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 7,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    adminAddedTitle: {
        color: "#facc15",
        fontSize: 12,
        fontWeight: "700",
    },
    adminAddedSub: {
        color: "#94a3b8",
        fontSize: 10,
        marginTop: 1,
    },
    adminAddedValue: {
        color: "#facc15",
        fontSize: 14,
        fontWeight: "800",
        marginLeft: 8,
    },
    duplicateNamePill: {
        backgroundColor: "rgba(245, 158, 11, 0.18)",
        borderWidth: 1,
        borderColor: "#f59e0b",
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 6,
    },
    duplicateNamePillText: {
        color: "#fbbf24",
        fontSize: 9,
        fontWeight: "800",
    },
    duplicateReasonText: {
        color: "#fbbf24",
        fontSize: 11,
        fontWeight: "600",
        marginTop: 5,
    },
    duplicateBar: {
        backgroundColor: "#111827",
        paddingHorizontal: 12,
        paddingBottom: 10,
        borderBottomWidth: 1,
        borderBottomColor: "#1e293b",
    },
    deleteDuplicatesBtn: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#b45309",
        borderWidth: 1,
        borderColor: "#f59e0b",
        borderRadius: 10,
        paddingVertical: 9,
        paddingHorizontal: 12,
    },
    deleteDuplicatesBtnText: {
        color: "#fff",
        fontSize: 13,
        fontWeight: "800",
    },
    noDuplicatesBadge: {
        alignItems: "center",
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: "rgba(34, 197, 94, 0.08)",
        borderWidth: 1,
        borderColor: "rgba(34, 197, 94, 0.25)",
    },
    noDuplicatesText: {
        color: "#4ade80",
        fontSize: 12,
        fontWeight: "700",
    },
    cardSelectedDuplicate: {
        borderColor: "#f59e0b",
        borderWidth: 1.5,
        backgroundColor: "#231f16",
    },
    dupCheckboxBtn: {
        marginRight: 8,
        padding: 2,
        justifyContent: "center",
        alignItems: "center",
    },
    duplicatePrimaryRef: {
        color: "#94a3b8",
        fontSize: 10,
        marginTop: 2,
    },
    duplicateActionsRow: {
        flexDirection: "row",
        gap: 8,
        alignItems: "center",
    },
    duplicatesHeaderBanner: {
        backgroundColor: "rgba(245, 158, 11, 0.1)",
        borderBottomWidth: 1,
        borderBottomColor: "rgba(245, 158, 11, 0.35)",
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    duplicatesHeaderTitle: {
        color: "#fbbf24",
        fontSize: 14,
        fontWeight: "800",
    },
    selectAllDupBtn: {
        flex: 1,
        backgroundColor: "#1e293b",
        borderWidth: 1,
        borderColor: "#475569",
        borderRadius: 8,
        paddingVertical: 8,
        alignItems: "center",
    },
    selectAllDupBtnText: {
        color: "#e2e8f0",
        fontSize: 12,
        fontWeight: "700",
    },
    deleteSelectedDupBtn: {
        flex: 1.3,
        backgroundColor: "#d97706",
        borderRadius: 8,
        paddingVertical: 8,
        alignItems: "center",
    },
    deleteAllDupBtn: {
        flex: 1.1,
        backgroundColor: "#dc2626",
        borderRadius: 8,
        paddingVertical: 8,
        alignItems: "center",
    },
});
