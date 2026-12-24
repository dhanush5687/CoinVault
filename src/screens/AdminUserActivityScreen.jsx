import React, { useEffect, useMemo, useState } from "react";
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    RefreshControl,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import database from "@react-native-firebase/database";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import { formatScreenTime } from "../services/screenTimeService";
import {
    formatActivityDisplay,
    formatReadableDateTime,
    parseTimestampMs,
} from "../utils/adminUserHelpers";

const EVENT_META = {
    APP_OPEN: { icon: "power-plug", color: "#22c55e", label: "OPEN" },
    APP_FOREGROUND: { icon: "application-import", color: "#34d399", label: "RESUME" },
    APP_CLOSE: { icon: "power-standby", color: "#ef4444", label: "CLOSE" },
    APP_BACKGROUND: { icon: "power-sleep", color: "#f97316", label: "BG" },
    SCREEN_VIEW: { icon: "cellphone-screenshot", color: "#38bdf8", label: "SCREEN" },
    LOGIN: { icon: "login", color: "#10b981", label: "LOGIN" },
    SIGNUP: { icon: "account-plus", color: "#22c55e", label: "SIGNUP" },
    LOGOUT: { icon: "logout", color: "#f87171", label: "LOGOUT" },
    WATCH_AD_START: { icon: "play-circle-outline", color: "#60a5fa", label: "AD START" },
    WATCH_AD_COMPLETE: { icon: "television-play", color: "#38bdf8", label: "WATCH +10" },
    WATCH_AD_FAILED: { icon: "television-off", color: "#f59e0b", label: "AD FAIL" },
    DAILY_SPIN_CLAIM: { icon: "gift", color: "#f59e0b", label: "SPIN" },
    QUIZ_CATEGORY_SELECT: { icon: "book-open-variant", color: "#c084fc", label: "QUIZ CAT" },
    QUIZ_ANSWER_CORRECT: { icon: "check-decagram", color: "#22c55e", label: "QUIZ +" },
    QUIZ_ANSWER_WRONG: { icon: "close-octagon", color: "#ef4444", label: "QUIZ -" },
    QUIZ_TIMEOUT: { icon: "timer-off", color: "#94a3b8", label: "TIMEOUT" },
    QUIZ_50_LOCKED: { icon: "lock-clock", color: "#f59e0b", label: "50Q LOCK" },
    QUIZ_50_UNLOCKED: { icon: "lock-open-variant", color: "#22c55e", label: "UNLOCKED" },
    QUIZ_COMPLETED: { icon: "trophy", color: "#a855f7", label: "QUIZ END" },
    GAME_OPEN: { icon: "gamepad-variant", color: "#f472b6", label: "GAME" },
    GAME_COMPLETE: { icon: "trophy-award", color: "#ec4899", label: "GAME WIN" },
    INSTALL_CHECKIN: { icon: "calendar-check", color: "#34d399", label: "CHECK-IN" },
    INSTALL_REWARD_CLAIMED: { icon: "download-circle", color: "#22c55e", label: "INSTALL WIN" },
    WALLET_WITHDRAW_REQUEST: { icon: "bank-transfer-out", color: "#38bdf8", label: "WITHDRAW" },
    CHAT_MESSAGE_SENT: { icon: "chat-outline", color: "#60a5fa", label: "CHAT" },
    AD_BLOCKER_DETECTED: { icon: "shield-alert", color: "#ef4444", label: "ADBLOCK" },
    AD_BLOCKER_CLEARED: { icon: "shield-check", color: "#22c55e", label: "CLEARED" },
};

const getEventMeta = (type) =>
    EVENT_META[String(type || "").toUpperCase()] || {
        icon: "circle-small",
        color: "#94a3b8",
        label: String(type || "EVENT").slice(0, 10),
    };

const formatCloseReason = (reason) => {
    const r = String(reason || "").toLowerCase();
    if (r === "logout") return "User Logged Out";
    if (r === "process_closed") return "App Closed / Force Stopped";
    if (r === "unmount") return "App Closed";
    if (r === "background") return "App Backgrounded / Closed";
    if (r === "new_session") return "New Foreground Session";
    return reason ? String(reason) : "Closed";
};

const FILTERS = [
    { key: "all", label: "All" },
    { key: "lifecycle", label: "Open / Close" },
    { key: "screen", label: "Screens" },
    { key: "earn", label: "Earn / Quiz / Games" },
    { key: "other", label: "Wallet / Chat / Auth" },
];

export default function AdminUserActivityScreen({ route, navigation }) {
    const user = route?.params?.user || {};
    const userId = user?.id;

    const [viewMode, setViewMode] = useState("sessions"); // "sessions" | "timeline"
    const [timelineFilter, setTimelineFilter] = useState("all");
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [sessions, setSessions] = useState([]);
    const [logs, setLogs] = useState([]);
    const [liveUserNode, setLiveUserNode] = useState(user);
    const [expandedSessionId, setExpandedSessionId] = useState(null);

    const loadActivityData = async () => {
        if (!userId) {
            setLoading(false);
            setRefreshing(false);
            return;
        }
        try {
            const [userSnap, sessSnap, logsSnap] = await Promise.all([
                database().ref(`/users/${userId}`).once("value"),
                database().ref(`/users/${userId}/activitySessions`).once("value"),
                database().ref(`/users/${userId}/activityLogs`).once("value"),
            ]);

            if (userSnap.exists()) {
                setLiveUserNode((prev) => ({ ...prev, ...(userSnap.val() || {}) }));
            }

            const rawSessions = sessSnap.exists() ? sessSnap.val() || {} : {};
            const parsedSessions = Object.values(rawSessions)
                .filter((s) => s && typeof s === "object")
                .sort((a, b) => (b.openedAtMs || parseTimestampMs(b.openedAt)) - (a.openedAtMs || parseTimestampMs(a.openedAt)));
            setSessions(parsedSessions);
            if (parsedSessions.length > 0 && !expandedSessionId) {
                setExpandedSessionId(parsedSessions[0].sessionId);
            }

            const rawLogs = logsSnap.exists() ? logsSnap.val() || {} : {};
            const parsedLogs = Object.values(rawLogs)
                .filter((e) => e && typeof e === "object")
                .sort((a, b) => (b.timestampMs || parseTimestampMs(b.timestamp)) - (a.timestampMs || parseTimestampMs(a.timestamp)));
            setLogs(parsedLogs);
        } catch (err) {
            console.warn("AdminUserActivity load note:", err?.message || err);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    useEffect(() => {
        loadActivityData();
        if (!userId) return undefined;

        const sessRef = database().ref(`/users/${userId}/activitySessions`);
        const logsRef = database().ref(`/users/${userId}/activityLogs`);

        const onSessChange = (snap) => {
            if (!snap.exists()) {
                setSessions([]);
                return;
            }
            const parsed = Object.values(snap.val() || {})
                .filter((s) => s && typeof s === "object")
                .sort((a, b) => (b.openedAtMs || parseTimestampMs(b.openedAt)) - (a.openedAtMs || parseTimestampMs(a.openedAt)));
            setSessions(parsed);
        };

        const onLogsChange = (snap) => {
            if (!snap.exists()) {
                setLogs([]);
                return;
            }
            const parsed = Object.values(snap.val() || {})
                .filter((e) => e && typeof e === "object")
                .sort((a, b) => (b.timestampMs || parseTimestampMs(b.timestamp)) - (a.timestampMs || parseTimestampMs(a.timestamp)));
            setLogs(parsed);
        };

        sessRef.on("value", onSessChange);
        logsRef.on("value", onLogsChange);
        return () => {
            sessRef.off("value", onSessChange);
            logsRef.off("value", onLogsChange);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId]);

    const filteredLogs = useMemo(() => {
        if (timelineFilter === "all") return logs;
        if (timelineFilter === "other") {
            return logs.filter(
                (l) => l.category === "wallet" || l.category === "chat" || l.category === "auth" || l.category === "security"
            );
        }
        return logs.filter((l) => l.category === timelineFilter);
    }, [logs, timelineFilter]);

    const totalScreenTimeSec = Math.max(
        0,
        parseInt(liveUserNode?.screenTimeSeconds || user?.screenTimeSeconds || 0, 10) || 0
    );
    const todayTimeSec = Math.max(
        0,
        parseInt(liveUserNode?.screenTimeTodaySeconds || user?.todayScreenTimeSeconds || 0, 10) || 0
    );

    const renderEventRow = (ev, idx) => {
        const meta = getEventMeta(ev.type);
        const timeStr = formatReadableDateTime(ev.timestampMs || ev.timestamp);
        return (
            <View key={ev.id || `${ev.timestampMs}_${idx}`} style={styles.eventRow}>
                <View style={[styles.eventIconBox, { backgroundColor: `${meta.color}20`, borderColor: `${meta.color}55` }]}>
                    <MaterialCommunityIcons name={meta.icon} size={15} color={meta.color} />
                </View>
                <View style={{ flex: 1 }}>
                    <View style={styles.eventTopLine}>
                        <Text style={styles.eventTitle} numberOfLines={2}>
                            {ev.title || ev.type}
                        </Text>
                        <View style={[styles.eventTypePill, { borderColor: `${meta.color}66`, backgroundColor: `${meta.color}18` }]}>
                            <Text style={[styles.eventTypeText, { color: meta.color }]}>{meta.label}</Text>
                        </View>
                    </View>
                    {ev.details ? (
                        <Text style={styles.eventDetails}>{ev.details}</Text>
                    ) : null}
                    <View style={styles.eventMetaLine}>
                        <Text style={styles.eventTime}>🕒 {timeStr}</Text>
                        {ev.screen ? (
                            <Text style={styles.eventScreenTag}>📱 {ev.screen}</Text>
                        ) : null}
                    </View>
                </View>
            </View>
        );
    };

    return (
        <SafeAreaView style={styles.container}>
            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()} activeOpacity={0.7}>
                    <MaterialCommunityIcons name="arrow-left" size={22} color="#fff" />
                </TouchableOpacity>
                <View style={{ flex: 1, marginHorizontal: 12 }}>
                    <Text style={styles.headerTitle} numberOfLines={1}>
                        {user.full_name || user.name || "User"} • Activity Log
                    </Text>
                    <Text style={styles.headerSub} numberOfLines={1}>
                        Full App Open → Screen → Action → Close History
                    </Text>
                </View>
                <TouchableOpacity
                    style={styles.refreshBtn}
                    onPress={() => {
                        setRefreshing(true);
                        loadActivityData();
                    }}
                    activeOpacity={0.75}
                >
                    <MaterialCommunityIcons name="refresh" size={20} color="#38bdf8" />
                </TouchableOpacity>
            </View>

            {/* Summary Metrics */}
            <View style={styles.summaryCard}>
                <View style={styles.summaryRow}>
                    <View style={styles.summaryMetric}>
                        <Text style={styles.summaryVal}>{sessions.length}</Text>
                        <Text style={styles.summaryLabel}>Sessions</Text>
                    </View>
                    <View style={styles.summaryMetric}>
                        <Text style={[styles.summaryVal, { color: "#38bdf8" }]}>{logs.length}</Text>
                        <Text style={styles.summaryLabel}>Events</Text>
                    </View>
                    <View style={styles.summaryMetric}>
                        <Text style={[styles.summaryVal, { color: "#34d399" }]}>{formatScreenTime(totalScreenTimeSec)}</Text>
                        <Text style={styles.summaryLabel}>Total Time</Text>
                    </View>
                    <View style={styles.summaryMetric}>
                        <Text style={[styles.summaryVal, { color: "#a78bfa" }]}>{formatScreenTime(todayTimeSec)}</Text>
                        <Text style={styles.summaryLabel}>Today</Text>
                    </View>
                </View>
                <View style={styles.summaryStatusRow}>
                    <Text style={styles.summaryStatusText}>
                        Current Screen: <Text style={{ color: "#fff", fontWeight: "700" }}>{liveUserNode?.currentScreen || "N/A"}</Text>
                    </Text>
                    <Text style={styles.summaryStatusText}>
                        Last Active: <Text style={{ color: "#38bdf8", fontWeight: "600" }}>{formatActivityDisplay(liveUserNode?.lastActive || liveUserNode?.lastLogin)}</Text>
                    </Text>
                </View>
            </View>

            {/* Mode Switcher */}
            <View style={styles.modeBar}>
                <TouchableOpacity
                    style={[styles.modeBtn, viewMode === "sessions" && styles.modeBtnActive]}
                    onPress={() => setViewMode("sessions")}
                >
                    <Text style={[styles.modeBtnText, viewMode === "sessions" && styles.modeBtnTextActive]}>
                        📱 Sessions (Open → Close)
                    </Text>
                </TouchableOpacity>
                <TouchableOpacity
                    style={[styles.modeBtn, viewMode === "timeline" && styles.modeBtnActive]}
                    onPress={() => setViewMode("timeline")}
                >
                    <Text style={[styles.modeBtnText, viewMode === "timeline" && styles.modeBtnTextActive]}>
                        🕒 Full Timeline ({logs.length})
                    </Text>
                </TouchableOpacity>
            </View>

            {viewMode === "timeline" && (
                <View style={styles.filterBarWrapper}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterBar}>
                        {FILTERS.map((f) => {
                            const active = timelineFilter === f.key;
                            return (
                                <TouchableOpacity
                                    key={f.key}
                                    style={[styles.filterChip, active && styles.filterChipActive]}
                                    onPress={() => setTimelineFilter(f.key)}
                                >
                                    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                                        {f.label}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            {loading ? (
                <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color="#38bdf8" />
                    <Text style={styles.emptyText}>Loading full user activity...</Text>
                </View>
            ) : (
                <ScrollView
                    style={styles.scroll}
                    contentContainerStyle={styles.scrollContent}
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing}
                            onRefresh={() => {
                                setRefreshing(true);
                                loadActivityData();
                            }}
                            tintColor="#38bdf8"
                        />
                    }
                >
                    {viewMode === "sessions" ? (
                        sessions.length === 0 ? (
                            <View style={styles.emptyBox}>
                                <MaterialCommunityIcons name="history" size={44} color="#64748b" />
                                <Text style={styles.emptyTitle}>No App Open→Close Sessions Yet</Text>
                                <Text style={styles.emptyText}>
                                    Once this user opens and uses the updated app, every session from App Open to App Close (screens visited, duration, ads, quiz, games, withdrawals & chat) appears here live.
                                </Text>
                            </View>
                        ) : (
                            sessions.map((sess, idx) => {
                                const isActive = sess.status === "active";
                                const isExpanded = expandedSessionId === sess.sessionId;
                                const sessEvents = Array.isArray(sess.events) ? sess.events : [];
                                const screensVisited = Array.isArray(sess.screensVisited) ? sess.screensVisited : [];

                                return (
                                    <View key={sess.sessionId || idx} style={styles.sessionCard}>
                                        <TouchableOpacity
                                            activeOpacity={0.85}
                                            onPress={() =>
                                                setExpandedSessionId(isExpanded ? null : sess.sessionId)
                                            }
                                        >
                                            <View style={styles.sessionHeader}>
                                                <View style={[styles.statusPill, isActive ? styles.statusActive : styles.statusClosed]}>
                                                    <View style={[styles.statusDot, { backgroundColor: isActive ? "#22c55e" : "#ef4444" }]} />
                                                    <Text style={[styles.statusText, { color: isActive ? "#22c55e" : "#f87171" }]}>
                                                        {isActive ? "ACTIVE SESSION" : formatCloseReason(sess.closeReason).toUpperCase()}
                                                    </Text>
                                                </View>
                                                <Text style={styles.sessionDuration}>
                                                    ⏱ {formatScreenTime(sess.durationSeconds || 0)}
                                                </Text>
                                            </View>

                                            <View style={styles.sessionTimesBox}>
                                                <Text style={styles.sessionTimeRow}>
                                                    🟢 Opened: <Text style={styles.sessionTimeVal}>{formatReadableDateTime(sess.openedAtMs || sess.openedAt)}</Text>
                                                </Text>
                                                <Text style={styles.sessionTimeRow}>
                                                    🔴 Closed: <Text style={styles.sessionTimeVal}>
                                                        {isActive
                                                            ? "Currently Running"
                                                            : formatReadableDateTime(sess.closedAtMs || sess.closedAt || sess.lastEventAtMs)}
                                                    </Text>
                                                </Text>
                                                <Text style={styles.sessionTimeRow}>
                                                    📍 Entry → Last: <Text style={styles.sessionTimeVal}>
                                                        {sess.entryScreen || "Splash"} → {sess.lastScreen || sess.currentScreen || "N/A"}
                                                    </Text>
                                                </Text>
                                            </View>

                                            {screensVisited.length > 0 && (
                                                <View style={styles.screensPathWrap}>
                                                    {screensVisited.map((sv, sIdx) => (
                                                        <View key={`${sv.screen}_${sIdx}`} style={styles.screenChip}>
                                                            <Text style={styles.screenChipText}>
                                                                {sv.screen}{sv.durationSeconds > 0 ? ` (${formatScreenTime(sv.durationSeconds)})` : ""}
                                                            </Text>
                                                        </View>
                                                    ))}
                                                </View>
                                            )}

                                            <View style={styles.expandHintRow}>
                                                <Text style={styles.expandHintText}>
                                                    {sessEvents.length} recorded actions in this session
                                                </Text>
                                                <MaterialCommunityIcons
                                                    name={isExpanded ? "chevron-up" : "chevron-down"}
                                                    size={20}
                                                    color="#38bdf8"
                                                />
                                            </View>
                                        </TouchableOpacity>

                                        {isExpanded && sessEvents.length > 0 && (
                                            <View style={styles.sessionEventsContainer}>
                                                {sessEvents.map((ev, eIdx) => renderEventRow(ev, eIdx))}
                                            </View>
                                        )}
                                    </View>
                                );
                            })
                        )
                    ) : filteredLogs.length === 0 ? (
                        <View style={styles.emptyBox}>
                            <MaterialCommunityIcons name="timeline-clock-outline" size={44} color="#64748b" />
                            <Text style={styles.emptyTitle}>No Matching Activity Events</Text>
                            <Text style={styles.emptyText}>
                                Try selecting "All" or wait for the user's next app action.
                            </Text>
                        </View>
                    ) : (
                        filteredLogs.map((ev, idx) => (
                            <View key={ev.id || idx} style={styles.timelineCard}>
                                {renderEventRow(ev, idx)}
                            </View>
                        ))
                    )}
                </ScrollView>
            )}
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
    headerTitle: { color: "#fff", fontSize: 16, fontWeight: "bold" },
    headerSub: { color: "#94a3b8", fontSize: 11, marginTop: 2 },
    refreshBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: "#1e293b",
        alignItems: "center",
        justifyContent: "center",
    },
    summaryCard: {
        backgroundColor: "#161e2e",
        marginHorizontal: 14,
        marginTop: 12,
        padding: 12,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    summaryRow: { flexDirection: "row", justifyContent: "space-between", gap: 6 },
    summaryMetric: {
        flex: 1,
        backgroundColor: "#0f172a",
        borderRadius: 10,
        paddingVertical: 8,
        alignItems: "center",
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    summaryVal: { color: "#fff", fontSize: 14, fontWeight: "800" },
    summaryLabel: { color: "#64748b", fontSize: 10, marginTop: 2 },
    summaryStatusRow: {
        marginTop: 10,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: "#1e293b",
        gap: 3,
    },
    summaryStatusText: { color: "#94a3b8", fontSize: 11 },
    modeBar: {
        flexDirection: "row",
        marginHorizontal: 14,
        marginTop: 10,
        backgroundColor: "#161e2e",
        borderRadius: 10,
        padding: 4,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    modeBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center" },
    modeBtnActive: { backgroundColor: "#2563eb" },
    modeBtnText: { color: "#94a3b8", fontSize: 12, fontWeight: "600" },
    modeBtnTextActive: { color: "#fff", fontWeight: "700" },
    filterBarWrapper: { marginTop: 10 },
    filterBar: { paddingHorizontal: 14, gap: 6 },
    filterChip: {
        backgroundColor: "#161e2e",
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    filterChipActive: { backgroundColor: "#0284c7", borderColor: "#38bdf8" },
    filterChipText: { color: "#94a3b8", fontSize: 11, fontWeight: "600" },
    filterChipTextActive: { color: "#fff", fontWeight: "700" },
    centerBox: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
    scroll: { flex: 1, marginTop: 10 },
    scrollContent: { paddingHorizontal: 14, paddingBottom: 32 },
    emptyBox: {
        backgroundColor: "#161e2e",
        borderRadius: 14,
        padding: 26,
        alignItems: "center",
        borderWidth: 1,
        borderColor: "#1e293b",
        marginTop: 12,
    },
    emptyTitle: { color: "#fff", fontSize: 15, fontWeight: "bold", marginTop: 10 },
    emptyText: { color: "#94a3b8", fontSize: 12, textAlign: "center", marginTop: 6, lineHeight: 18 },
    sessionCard: {
        backgroundColor: "#161e2e",
        borderRadius: 14,
        padding: 13,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    sessionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
    statusPill: {
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 8,
        borderWidth: 1,
    },
    statusActive: { backgroundColor: "rgba(34, 197, 94, 0.14)", borderColor: "rgba(34, 197, 94, 0.45)" },
    statusClosed: { backgroundColor: "rgba(239, 68, 68, 0.14)", borderColor: "rgba(239, 68, 68, 0.4)" },
    statusDot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
    statusText: { fontSize: 10, fontWeight: "800" },
    sessionDuration: { color: "#34d399", fontSize: 12, fontWeight: "bold" },
    sessionTimesBox: {
        backgroundColor: "#0f172a",
        borderRadius: 10,
        padding: 9,
        marginTop: 10,
        gap: 3,
    },
    sessionTimeRow: { color: "#94a3b8", fontSize: 11 },
    sessionTimeVal: { color: "#e2e8f0", fontWeight: "600" },
    screensPathWrap: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 9 },
    screenChip: {
        backgroundColor: "rgba(56, 189, 248, 0.12)",
        borderWidth: 1,
        borderColor: "rgba(56, 189, 248, 0.3)",
        borderRadius: 8,
        paddingHorizontal: 7,
        paddingVertical: 3,
    },
    screenChipText: { color: "#38bdf8", fontSize: 10, fontWeight: "600" },
    expandHintRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginTop: 10,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: "#1e293b",
    },
    expandHintText: { color: "#94a3b8", fontSize: 11, fontWeight: "600" },
    sessionEventsContainer: {
        marginTop: 8,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: "#1e293b",
        gap: 8,
    },
    timelineCard: {
        backgroundColor: "#161e2e",
        borderRadius: 12,
        padding: 11,
        marginBottom: 8,
        borderWidth: 1,
        borderColor: "#1e293b",
    },
    eventRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    eventIconBox: {
        width: 28,
        height: 28,
        borderRadius: 14,
        borderWidth: 1,
        alignItems: "center",
        justifyContent: "center",
        marginTop: 2,
    },
    eventTopLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 6 },
    eventTitle: { color: "#f8fafc", fontSize: 12, fontWeight: "700", flex: 1 },
    eventTypePill: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        borderWidth: 1,
    },
    eventTypeText: { fontSize: 9, fontWeight: "800" },
    eventDetails: { color: "#cbd5e1", fontSize: 11, marginTop: 2, lineHeight: 16 },
    eventMetaLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 },
    eventTime: { color: "#64748b", fontSize: 10 },
    eventScreenTag: { color: "#38bdf8", fontSize: 10, fontWeight: "600" },
});
