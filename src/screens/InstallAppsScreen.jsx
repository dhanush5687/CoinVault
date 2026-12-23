import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Linking,
  ActivityIndicator,
  AppState,
  Image,
  RefreshControl,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import AdmobBannerCard from "../components/AdmobBannerCard";
import {
  DEFAULT_FUTURE_CONFIG,
  DEFAULT_KEEP_DAYS,
  checkAllTasksInstalledStatus,
  claimInstallAppTaskReward,
  getClaimedInstallTaskIds,
  getFutureConfig,
  getLocalDayKey,
  getStartedInstallTasksMap,
  markInstallTaskStarted,
  recordInstallTaskAwayReturn,
  subscribeToFutureConfig,
  syncInstallTasksProgress,
} from "../services/futureService";

export default function InstallAppsScreen({ navigation }) {
  const [futureConfig, setFutureConfig] = useState(DEFAULT_FUTURE_CONFIG);
  const [claimedIds, setClaimedIds] = useState([]);
  const [startedMap, setStartedMap] = useState({});
  const [installedFlags, setInstalledFlags] = useState({});
  const [claimingId, setClaimingId] = useState(null);
  const [failedLogoIds, setFailedLogoIds] = useState({});
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const leftAppAtRef = useRef(null);
  const startedMapRef = useRef({});
  const visibleTasksRef = useRef([]);
  const claimedIdsRef = useRef([]);
  startedMapRef.current = startedMap;
  claimedIdsRef.current = claimedIds;

  useEffect(() => {
    const unsub = subscribeToFutureConfig(setFutureConfig);
    return () => unsub();
  }, []);

  const visibleTasks = (futureConfig.installTasks || []).filter(
    (t) => t.enabled !== false
  );
  visibleTasksRef.current = visibleTasks;

  const refreshInstallDetections = useCallback(async (tasksList, claimedList) => {
    const tasks = tasksList || visibleTasksRef.current;
    const claimed = claimedList || claimedIdsRef.current;
    const [detected, synced] = await Promise.all([
      checkAllTasksInstalledStatus(tasks).catch(() => ({})),
      syncInstallTasksProgress(tasks, claimed).catch(() => null),
    ]);
    setInstalledFlags(detected || {});
    if (synced) setStartedMap(synced);
  }, []);

  const loadLocalTaskProgress = useCallback(async () => {
    const [claimed, started] = await Promise.all([
      getClaimedInstallTaskIds(),
      getStartedInstallTasksMap(),
    ]);
    setClaimedIds(claimed);
    setStartedMap(started);
    await refreshInstallDetections(visibleTasksRef.current, claimed);
  }, [refreshInstallDetections]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        if (Object.keys(startedMapRef.current || {}).length > 0 && !leftAppAtRef.current) {
          leftAppAtRef.current = Date.now();
        }
      } else if (nextState === "active") {
        const leftAt = leftAppAtRef.current;
        leftAppAtRef.current = null;
        if (leftAt) {
          recordInstallTaskAwayReturn(leftAt, Date.now())
            .then((updated) => {
              if (updated) setStartedMap(updated);
              return refreshInstallDetections(visibleTasksRef.current, claimedIdsRef.current);
            })
            .catch(() => {});
        } else {
          refreshInstallDetections(visibleTasksRef.current, claimedIdsRef.current).catch(() => {});
        }
      }
    });
    return () => sub?.remove?.();
  }, [refreshInstallDetections]);

  useEffect(() => {
    if (visibleTasks.length > 0) {
      refreshInstallDetections(visibleTasks, claimedIdsRef.current).catch(() => {});
    }
  }, [futureConfig.installTasks]); // eslint-disable-line react-hooks/exhaustive-deps

  useFocusEffect(
    useCallback(() => {
      loadLocalTaskProgress();
    }, [loadLocalTaskProgress])
  );

  const handlePullRefresh = useCallback(async () => {
    if (refreshingStatus) return;
    setRefreshingStatus(true);
    try {
      const [latestCfg, claimed, started] = await Promise.all([
        getFutureConfig().catch(() => null),
        getClaimedInstallTaskIds(),
        getStartedInstallTasksMap(),
      ]);
      if (latestCfg) setFutureConfig(latestCfg);
      const nextTasks = (latestCfg?.installTasks || visibleTasksRef.current).filter(
        (t) => t.enabled !== false
      );
      visibleTasksRef.current = nextTasks;
      setClaimedIds(claimed);
      setStartedMap(started);
      await refreshInstallDetections(nextTasks, claimed);
    } finally {
      setRefreshingStatus(false);
    }
  }, [refreshingStatus, refreshInstallDetections]);

  const handleStartInstall = async (task) => {
    const nextStarted = await markInstallTaskStarted(task);
    setStartedMap(nextStarted);

    const pkg = task.packageName;
    try {
      await Linking.openURL(task.installUrl);
    } catch {
      if (pkg) {
        try {
          await Linking.openURL(`market://details?id=${pkg}`);
          return;
        } catch (_) {}
      }
      Alert.alert(
        "Cannot Open Link",
        `Unable to open Play Store link for ${task.appName}.`
      );
    }
  };

  const handleClaimReward = async (task) => {
    if (claimingId) return;
    setClaimingId(task.id);
    try {
      const res = await claimInstallAppTaskReward(task);
      if (res.progressMap) {
        setStartedMap(res.progressMap);
      }
      if (res.rewarded) {
        setClaimedIds(res.claimedIds || [...claimedIds, task.id]);
        Alert.alert(
          "7-Day Challenge Complete! 🎉",
          `+${res.coinsAdded} coins added to your wallet for completing all daily checks on ${task.appName}!`
        );
      } else {
        Alert.alert("Daily Install Check", res.message || "Could not verify daily check yet.");
      }
    } finally {
      setClaimingId(null);
    }
  };

  const completedCount = visibleTasks.filter((t) => claimedIds.includes(t.id)).length;

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <MaterialCommunityIcons name="arrow-left" size={24} color="#38bdf8" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Install Apps & Keep 7 Days</Text>
          <Text style={styles.headerSub}>Install partner apps & keep them 7 days to earn</Text>
        </View>
        <TouchableOpacity
          onPress={handlePullRefresh}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          {refreshingStatus ? (
            <ActivityIndicator size="small" color="#38bdf8" />
          ) : (
            <MaterialCommunityIcons name="refresh" size={22} color="#38bdf8" />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshingStatus}
            onRefresh={handlePullRefresh}
            tintColor="#38bdf8"
            colors={["#38bdf8", "#22c55e"]}
            progressBackgroundColor="#111827"
          />
        }
      >
        <View style={styles.summaryCard}>
          <View style={styles.summaryIconWrap}>
            <MaterialCommunityIcons name="cellphone-arrow-down" size={30} color="#22c55e" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.summaryTitle}>App Install Tasks</Text>
            <Text style={styles.summarySub}>
              {visibleTasks.length > 0
                ? `${completedCount} of ${visibleTasks.length} tasks completed`
                : "No active install tasks right now"}
            </Text>
          </View>
        </View>

        <AdmobBannerCard asCard={true} />

        {!futureConfig.enabled ? (
          <View style={styles.emptyCard}>
            <MaterialCommunityIcons name="lock-outline" size={36} color="#ef4444" />
            <Text style={styles.emptyTitle}>Tasks Paused by Admin</Text>
            <Text style={styles.emptySub}>
              App install tasks are temporarily unavailable. Please check back soon.
            </Text>
          </View>
        ) : visibleTasks.length === 0 ? (
          <View style={styles.emptyCard}>
            <MaterialCommunityIcons name="apps" size={36} color="#64748b" />
            <Text style={styles.emptyTitle}>No Install Tasks Yet</Text>
            <Text style={styles.emptySub}>
              Admin has not published any active app install tasks yet. Check back soon!
            </Text>
          </View>
        ) : (
          visibleTasks.map((task) => {
            const isClaimed = claimedIds.includes(task.id);
            const startedInfo = startedMap[task.id];
            const isStarted = Boolean(startedInfo);
            const keepDaysRequired = Number.isFinite(parseInt(task.keepDaysRequired, 10))
              ? parseInt(task.keepDaysRequired, 10)
              : DEFAULT_KEEP_DAYS;
            const isInstalledNow =
              installedFlags[task.id] !== undefined
                ? Boolean(installedFlags[task.id])
                : Boolean(startedInfo?.nativeInstalled);
            const checkedDays = Array.isArray(startedInfo?.checkedDays)
              ? startedInfo.checkedDays
              : [];
            const todayKey = getLocalDayKey();
            const checkedToday = isInstalledNow && checkedDays.includes(todayKey);
            const daysKept =
              isInstalledNow && keepDaysRequired > 0
                ? Math.min(keepDaysRequired, checkedDays.length)
                : 0;
            const isUninstalled =
              !isInstalledNow && startedInfo?.status === "uninstalled";
            const isKeepReady =
              isInstalledNow &&
              (keepDaysRequired <= 0 || daysKept >= keepDaysRequired);
            const isClaimingThis = claimingId === task.id;

            let trackingStatusText = "Not installed on this device — tap Install App from Play Store";
            if (isUninstalled) {
              trackingStatusText = `App uninstalled! Streak reset — reinstall for ${keepDaysRequired} daily checks`;
            } else if (isKeepReady) {
              trackingStatusText =
                keepDaysRequired > 0
                  ? `App Installed ✓ • All ${keepDaysRequired}/${keepDaysRequired} Daily Checks done! Tap Claim +${task.rewardCoins} 🪙`
                  : `App Installed ✓ • Tap Claim +${task.rewardCoins} 🪙`;
            } else if (isInstalledNow) {
              trackingStatusText = checkedToday
                ? `App Installed ✓ • Day ${daysKept}/${keepDaysRequired} Checked Today (Come back tomorrow)`
                : `App Installed ✓ • Tap Daily Check (${daysKept}/${keepDaysRequired} days done)`;
            }

            return (
              <View
                key={task.id}
                style={[styles.taskCard, isClaimed && styles.taskCardCompleted]}
              >
                <View style={styles.taskHeader}>
                  <View
                    style={[
                      styles.taskIconBox,
                      {
                        backgroundColor:
                          task.logoUrl && !failedLogoIds[task.id]
                            ? "#0f172a"
                            : isClaimed
                            ? "#14532d"
                            : task.color || "#22c55e",
                      },
                    ]}
                  >
                    {task.logoUrl && !failedLogoIds[task.id] ? (
                      <>
                        <Image
                          source={{ uri: task.logoUrl }}
                          style={styles.taskLogoImg}
                          resizeMode="cover"
                          onError={() =>
                            setFailedLogoIds((prev) => ({ ...prev, [task.id]: true }))
                          }
                        />
                        {isClaimed ? (
                          <View style={styles.claimedCornerBadge}>
                            <MaterialCommunityIcons name="check" size={12} color="#fff" />
                          </View>
                        ) : null}
                      </>
                    ) : (
                      <MaterialCommunityIcons
                        name={isClaimed ? "check-bold" : task.icon || "google-play"}
                        size={26}
                        color="#fff"
                      />
                    )}
                  </View>
                  <View style={styles.taskTitleCol}>
                    <View style={styles.taskTitleRow}>
                      <Text style={styles.taskName}>{task.appName}</Text>
                      <View
                        style={[
                          styles.rewardPill,
                          isClaimed && styles.rewardPillClaimed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.rewardPillText,
                            isClaimed && styles.rewardPillTextClaimed,
                          ]}
                        >
                          {isClaimed ? "CLAIMED" : `+${task.rewardCoins} 🪙`}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.taskDesc}>{task.description}</Text>
                  </View>
                </View>

                <View style={styles.stepsBox}>
                  <Text style={styles.stepsLabel}>Task Steps:</Text>
                  <Text style={styles.stepsText}>{task.instructions}</Text>
                </View>

                {!isClaimed && keepDaysRequired > 0 ? (
                  <View style={styles.daysRow}>
                    {Array.from({ length: keepDaysRequired }, (_, dayIdx) => {
                      const isDayChecked = isInstalledNow && dayIdx < daysKept;
                      const isNextDay = isInstalledNow && dayIdx === daysKept && !checkedToday;
                      return (
                        <View
                          key={`d_${dayIdx}`}
                          style={[
                            styles.dayChip,
                            isDayChecked && styles.dayChipChecked,
                            isNextDay && styles.dayChipNext,
                          ]}
                        >
                          <Text
                            style={[
                              styles.dayChipText,
                              isDayChecked && styles.dayChipTextChecked,
                              isNextDay && styles.dayChipTextNext,
                            ]}
                          >
                            {isDayChecked ? `✓ D${dayIdx + 1}` : `D${dayIdx + 1}`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {!isClaimed ? (
                  <View
                    style={[
                      styles.trackingPill,
                      isKeepReady
                        ? styles.trackingPillReady
                        : isInstalledNow
                        ? styles.trackingPillInstalled
                        : isUninstalled
                        ? styles.trackingPillError
                        : null,
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={
                        isUninstalled
                          ? "alert-circle-outline"
                          : isKeepReady
                          ? "shield-check"
                          : isInstalledNow
                          ? "check-circle"
                          : "download-circle-outline"
                      }
                      size={15}
                      color={
                        isUninstalled
                          ? "#f87171"
                          : isKeepReady
                          ? "#4ade80"
                          : isInstalledNow
                          ? "#38bdf8"
                          : "#fbbf24"
                      }
                      style={{ marginRight: 6 }}
                    />
                    <Text
                      style={[
                        styles.trackingPillText,
                        isKeepReady
                          ? styles.trackingPillTextReady
                          : isInstalledNow
                          ? styles.trackingPillTextInstalled
                          : isUninstalled
                          ? styles.trackingPillTextError
                          : null,
                      ]}
                    >
                      {trackingStatusText}
                    </Text>
                  </View>
                ) : null}

                {isClaimed ? (
                  <View style={styles.claimedBanner}>
                    <MaterialCommunityIcons name="check-circle" size={18} color="#4ade80" style={{ marginRight: 6 }} />
                    <Text style={styles.claimedText}>
                      Completed (+{task.rewardCoins} Coins Credited)
                    </Text>
                  </View>
                ) : (
                  <View style={styles.btnRow}>
                    <TouchableOpacity
                      style={styles.installBtn}
                      activeOpacity={0.85}
                      onPress={() => handleStartInstall(task)}
                    >
                      <MaterialCommunityIcons
                        name={isInstalledNow ? "open-in-new" : "download"}
                        size={18}
                        color="#fff"
                        style={{ marginRight: 6 }}
                      />
                      <Text style={styles.installBtnText}>
                        {isInstalledNow ? "Open Play Store" : isStarted ? "Install on Play Store" : "Install App"}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.claimBtn,
                        (!isInstalledNow || (keepDaysRequired > 0 && !isKeepReady)) && styles.claimBtnWaiting,
                      ]}
                      activeOpacity={0.85}
                      onPress={() => handleClaimReward(task)}
                      disabled={isClaimingThis}
                    >
                      {isClaimingThis ? (
                        <ActivityIndicator size="small" color="#000" />
                      ) : (
                        <Text
                          style={[
                            styles.claimBtnText,
                            (!isInstalledNow || (keepDaysRequired > 0 && !isKeepReady)) && { color: "#e2e8f0" },
                          ]}
                        >
                          {isKeepReady
                            ? `Claim +${task.rewardCoins} 🪙`
                            : isInstalledNow && keepDaysRequired > 0
                            ? checkedToday
                              ? `✓ Day ${daysKept}/${keepDaysRequired} Today`
                              : `Daily Check (${daysKept + 1}/${keepDaysRequired})`
                            : "Verify Install"}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      <View style={styles.bottomBannerWrap}>
        <AdmobBannerCard asCard={false} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0a0f1f" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#1e293b",
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#111827",
    borderWidth: 1,
    borderColor: "#1e293b",
    justifyContent: "center",
    alignItems: "center",
  },
  headerCenter: { flex: 1, marginLeft: 12 },
  headerTitle: { color: "#fff", fontSize: 18, fontWeight: "800" },
  headerSub: { color: "#94a3b8", fontSize: 12, marginTop: 2 },
  headerSpacer: { width: 40 },
  scrollContent: { padding: 16, paddingBottom: 24 },
  summaryCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0f2419",
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#22c55e",
  },
  summaryIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(34,197,94,0.16)",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 14,
  },
  summaryTitle: { color: "#fff", fontSize: 16, fontWeight: "800" },
  summarySub: { color: "#bbf7d0", fontSize: 12, marginTop: 3 },
  emptyCard: {
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 24,
    alignItems: "center",
    marginTop: 14,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  emptyTitle: { color: "#fff", fontSize: 16, fontWeight: "800", marginTop: 10 },
  emptySub: { color: "#94a3b8", fontSize: 12, textAlign: "center", marginTop: 6 },
  taskCard: {
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  taskCardCompleted: {
    borderColor: "#166534",
    backgroundColor: "#0c1c14",
  },
  taskHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  taskIconBox: {
    width: 54,
    height: 54,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  taskLogoImg: {
    width: "100%",
    height: "100%",
  },
  claimedCornerBadge: {
    position: "absolute",
    bottom: 2,
    right: 2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#16a34a",
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: "#0f172a",
  },
  taskTitleCol: { flex: 1 },
  taskTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  taskName: { color: "#fff", fontSize: 16, fontWeight: "800", flexShrink: 1, marginRight: 8 },
  rewardPill: {
    backgroundColor: "rgba(34,197,94,0.16)",
    borderColor: "#22c55e",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  rewardPillClaimed: {
    backgroundColor: "rgba(74,222,128,0.12)",
    borderColor: "#16a34a",
  },
  rewardPillText: { color: "#4ade80", fontSize: 11, fontWeight: "800" },
  rewardPillTextClaimed: { color: "#86efac" },
  taskDesc: { color: "#cbd5e1", fontSize: 12, marginTop: 4, lineHeight: 17 },
  stepsBox: {
    backgroundColor: "#0f172a",
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  stepsLabel: { color: "#38bdf8", fontSize: 11, fontWeight: "700", marginBottom: 4 },
  stepsText: { color: "#94a3b8", fontSize: 12, lineHeight: 18 },
  daysRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 10,
  },
  dayChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: "#0f172a",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  dayChipChecked: {
    backgroundColor: "rgba(34,197,94,0.16)",
    borderColor: "#22c55e",
  },
  dayChipNext: {
    backgroundColor: "rgba(56,189,248,0.14)",
    borderColor: "#38bdf8",
  },
  dayChipText: {
    color: "#64748b",
    fontSize: 10,
    fontWeight: "800",
  },
  dayChipTextChecked: {
    color: "#4ade80",
  },
  dayChipTextNext: {
    color: "#38bdf8",
  },
  trackingPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(251,191,36,0.1)",
    borderColor: "rgba(251,191,36,0.35)",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 10,
  },
  trackingPillReady: {
    backgroundColor: "rgba(34,197,94,0.12)",
    borderColor: "rgba(34,197,94,0.4)",
  },
  trackingPillInstalled: {
    backgroundColor: "rgba(56,189,248,0.12)",
    borderColor: "rgba(56,189,248,0.4)",
  },
  trackingPillError: {
    backgroundColor: "rgba(239,68,68,0.12)",
    borderColor: "rgba(239,68,68,0.45)",
  },
  trackingPillText: {
    color: "#fde68a",
    fontSize: 11,
    fontWeight: "600",
    flex: 1,
  },
  trackingPillTextReady: {
    color: "#86efac",
  },
  trackingPillTextInstalled: {
    color: "#7dd3fc",
  },
  trackingPillTextError: {
    color: "#fca5a5",
  },
  btnRow: {
    flexDirection: "row",
    marginTop: 12,
    gap: 10,
  },
  installBtn: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: "#2563eb",
    borderRadius: 10,
    paddingVertical: 11,
    justifyContent: "center",
    alignItems: "center",
  },
  installBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  claimBtn: {
    flex: 1,
    backgroundColor: "#22c55e",
    borderRadius: 10,
    paddingVertical: 11,
    justifyContent: "center",
    alignItems: "center",
  },
  claimBtnWaiting: {
    backgroundColor: "#334155",
  },
  claimBtnText: { color: "#000", fontSize: 13, fontWeight: "800" },
  claimedBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(34,197,94,0.12)",
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#166534",
  },
  claimedText: { color: "#4ade80", fontSize: 13, fontWeight: "700" },
  bottomBannerWrap: {
    alignItems: "center",
    paddingBottom: 6,
    backgroundColor: "#0a0f1f",
  },
});
