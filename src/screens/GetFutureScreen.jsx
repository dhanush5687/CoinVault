import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  RefreshControl,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import AdmobBannerCard from "../components/AdmobBannerCard";
import {
  DEFAULT_FUTURE_CONFIG,
  getFutureConfig,
  subscribeToFutureConfig,
} from "../services/futureService";
import { openChatLink } from "../utils/chatLinks";

const ALLOWED_IN_APP_ROUTES = new Set([
  "InstallApps",
  "SpinWheel",
  "PlayGames",
  "Quiz",
  "Watch",
  "Chat",
  "Wallet",
  "Profile",
  "Home",
]);

export default function GetFutureScreen({ navigation }) {
  const [futureConfig, setFutureConfig] = useState(DEFAULT_FUTURE_CONFIG);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const unsub = subscribeToFutureConfig(setFutureConfig);
    return () => unsub();
  }, []);

  const handlePullRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const latest = await getFutureConfig();
      setFutureConfig(latest);
    } finally {
      setRefreshing(false);
    }
  };

  const handlePressButton = (btn) => {
    const isEnabled = futureConfig.enabled && btn.enabled !== false;
    if (!isEnabled) {
      Alert.alert(
        "Unavailable",
        "This option has been temporarily paused by the Admin."
      );
      return;
    }

    if (btn.url) {
      openChatLink(btn.url, navigation);
      return;
    }

    if (btn.route && ALLOWED_IN_APP_ROUTES.has(btn.route)) {
      if (btn.route === "Wallet" || btn.route === "Profile" || btn.route === "Home") {
        navigation.navigate("MainTabs", { screen: btn.route });
      } else {
        navigation.navigate(btn.route);
      }
      return;
    }

    if (btn.id === "install_apps") {
      navigation.navigate("InstallApps");
      return;
    }

    Alert.alert(btn.title || "Info", btn.subtitle || "Configured by Admin.");
  };

  const activeTasksCount = (futureConfig.installTasks || []).filter(
    (t) => t.enabled !== false
  ).length;
  const visibleButtons = futureConfig.enabled
    ? (futureConfig.buttons || []).filter((btn) => btn.enabled === true)
    : [];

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
          <Text style={styles.headerTitle}>Get Your Future</Text>
          <Text style={styles.headerSub}>Explore tasks & bonus opportunities</Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handlePullRefresh}
            tintColor="#38bdf8"
            colors={["#38bdf8", "#c084fc"]}
            progressBackgroundColor="#111827"
          />
        }
      >
        <View style={[styles.heroCard, !futureConfig.enabled && styles.heroPausedCard]}>
          <View style={styles.heroIconWrap}>
            <MaterialCommunityIcons
              name="crystal-ball"
              size={32}
              color={futureConfig.enabled ? "#c084fc" : "#ef4444"}
            />
          </View>
          <View style={styles.heroTextWrap}>
            <Text style={styles.heroTitle}>
              {futureConfig.enabled ? "Future Tasks & Rewards" : "Section Paused by Admin"}
            </Text>
            <Text style={styles.heroSub}>
              {futureConfig.enabled
                ? `${activeTasksCount} App Install ${activeTasksCount === 1 ? "task" : "tasks"} active • Managed live by Admin`
                : "Admin has temporarily paused this section. Check back soon."}
            </Text>
          </View>
        </View>

        <AdmobBannerCard asCard={true} />

        {visibleButtons.length === 0 ? (
          <View style={styles.emptyCard}>
            <MaterialCommunityIcons
              name={futureConfig.enabled ? "eye-off-outline" : "lock-outline"}
              size={36}
              color={futureConfig.enabled ? "#64748b" : "#ef4444"}
            />
            <Text style={styles.emptyTitle}>
              {futureConfig.enabled ? "No Buttons Enabled" : "Section Paused by Admin"}
            </Text>
            <Text style={styles.emptySub}>
              {futureConfig.enabled
                ? "Admin has not enabled any buttons in Get Your Future yet."
                : "Admin has temporarily paused this section. Check back soon."}
            </Text>
          </View>
        ) : (
          visibleButtons.map((btn, index) => {
            const isFirstInstallApps = btn.id === "install_apps";
            return (
              <TouchableOpacity
                key={btn.id || index}
                style={[
                  styles.actionCard,
                  isFirstInstallApps && styles.primaryActionCard,
                ]}
                activeOpacity={0.82}
                onPress={() => handlePressButton(btn)}
              >
                <View
                  style={[
                    styles.iconBox,
                    { backgroundColor: btn.color || "#38bdf8" },
                  ]}
                >
                  <MaterialCommunityIcons name={btn.icon || "star-four-points"} size={28} color="#fff" />
                </View>
                <View style={styles.cardBody}>
                  <View style={styles.cardTitleRow}>
                    <Text style={styles.cardTitle}>{btn.title}</Text>
                    <View
                      style={[
                        styles.badge,
                        {
                          borderColor: btn.color || "#38bdf8",
                          backgroundColor: `${btn.color || "#38bdf8"}22`,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.badgeText,
                          { color: btn.color || "#38bdf8" },
                        ]}
                      >
                        {btn.badge || "OPEN"}
                      </Text>
                    </View>
                  </View>
                  {btn.subtitle ? (
                    <Text style={styles.cardSub}>{btn.subtitle}</Text>
                  ) : null}
                  {isFirstInstallApps ? (
                    <Text style={styles.taskCountHint}>
                      {activeTasksCount > 0
                        ? `📲 ${activeTasksCount} app install ${activeTasksCount === 1 ? "task" : "tasks"} available`
                        : "📲 Open Install Apps tasks"}
                    </Text>
                  ) : null}
                </View>
                <MaterialCommunityIcons
                  name="chevron-right"
                  size={22}
                  color="#94a3b8"
                />
              </TouchableOpacity>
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
  heroCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1e1b4b",
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#7c3aed",
  },
  heroPausedCard: {
    backgroundColor: "#1f1215",
    borderColor: "#7f1d1d",
  },
  heroIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(192,132,252,0.16)",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 14,
  },
  heroTextWrap: { flex: 1 },
  heroTitle: { color: "#fff", fontSize: 16, fontWeight: "800" },
  heroSub: { color: "#cbd5e1", fontSize: 12, marginTop: 4, lineHeight: 17 },
  actionCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  primaryActionCard: {
    borderColor: "#22c55e",
    backgroundColor: "#0f2419",
  },
  actionCardDisabled: {
    opacity: 0.6,
    borderColor: "#334155",
  },
  iconBox: {
    width: 54,
    height: 54,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
  },
  cardBody: { flex: 1, marginLeft: 14, marginRight: 8 },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cardTitle: { color: "#fff", fontSize: 16, fontWeight: "800", flexShrink: 1, marginRight: 8 },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
  },
  badgeText: { fontSize: 10, fontWeight: "800" },
  cardSub: { color: "#94a3b8", fontSize: 12, marginTop: 4 },
  taskCountHint: { color: "#4ade80", fontSize: 11, fontWeight: "700", marginTop: 5 },
  emptyCard: {
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 24,
    marginTop: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  emptyTitle: { color: "#fff", fontSize: 16, fontWeight: "800", marginTop: 10 },
  emptySub: {
    color: "#94a3b8",
    fontSize: 13,
    textAlign: "center",
    marginTop: 6,
    lineHeight: 19,
  },
  bottomBannerWrap: {
    alignItems: "center",
    paddingBottom: 6,
    backgroundColor: "#0a0f1f",
  },
});
