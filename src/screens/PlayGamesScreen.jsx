import React, { useState, useCallback, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import AdmobBannerCard from "../components/AdmobBannerCard";
import { preloadRewardedAds } from "../ads/RewardedAdManager";
import { loadInterstitialAd } from "../ads/InterstitialAdManager";
import { recordUserActivity } from "../services/userActivityService";
import {
  GAME_DEFINITIONS,
  DEFAULT_GAMES_CONFIG,
  subscribeToGamesConfig,
  getTodayGamesRewardCount,
} from "../services/gameService";

export default function PlayGamesScreen({ navigation }) {
  const [bestScores, setBestScores] = useState({});
  const [gamesConfig, setGamesConfig] = useState(DEFAULT_GAMES_CONFIG);
  const [todayCount, setTodayCount] = useState(0);

  useEffect(() => {
    const unsub = subscribeToGamesConfig(setGamesConfig);
    return () => unsub();
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      preloadRewardedAds();
      loadInterstitialAd();
      const loadScores = async () => {
        const next = {};
        for (const g of GAME_DEFINITIONS) {
          try {
            const val = await AsyncStorage.getItem(g.scoreKey);
            if (val !== null) next[g.id] = val;
          } catch {}
        }
        const count = await getTodayGamesRewardCount();
        if (active) {
          setBestScores(next);
          setTodayCount(count);
        }
      };
      loadScores();
      return () => {
        active = false;
      };
    }, [])
  );

  const handleOpenGame = (game) => {
    if (!gamesConfig.enabled || gamesConfig.games?.[game.id] === false) {
      Alert.alert(
        "Game Unavailable",
        "This game has been temporarily paused by the Admin."
      );
      return;
    }
    recordUserActivity("GAME_OPEN", `Opened Game: ${game.title}`, `Route: ${game.route}`, { screen: game.route });
    navigation.navigate(game.route);
  };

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
          <Text style={styles.headerTitle}>Play Games Hub</Text>
          <Text style={styles.headerSub}>Complete any game to earn wallet coins</Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={[styles.heroCard, !gamesConfig.enabled && styles.heroPausedCard]}>
          <View style={styles.heroIconWrap}>
            <MaterialCommunityIcons name="controller" size={32} color={gamesConfig.enabled ? "#38bdf8" : "#ef4444"} />
          </View>
          <View style={styles.heroTextWrap}>
            <Text style={styles.heroTitle}>
              {gamesConfig.enabled
                ? `Complete Game = +${gamesConfig.rewardCoins} 🪙 Coins`
                : "Games Temporarily Paused"}
            </Text>
            <Text style={styles.heroSub}>
              {gamesConfig.enabled
                ? (gamesConfig.dailyMaxRewards > 0
                    ? `Today's Rewards: ${todayCount}/${gamesConfig.dailyMaxRewards} games completed`
                    : `${GAME_DEFINITIONS.length} games available • Rewards synced directly to your wallet`)
                : "Admin has paused game access. Please check back soon."}
            </Text>
          </View>
        </View>

        <AdmobBannerCard asCard={true} />

        {GAME_DEFINITIONS.map((game) => {
          const best = bestScores[game.id];
          const isGameEnabled = gamesConfig.enabled && gamesConfig.games?.[game.id] !== false;
          return (
            <TouchableOpacity
              key={game.id}
              style={[styles.gameCard, !isGameEnabled && styles.gameCardDisabled]}
              activeOpacity={isGameEnabled ? 0.82 : 1}
              onPress={() => handleOpenGame(game)}
            >
              <View style={[styles.gameIconBox, { backgroundColor: isGameEnabled ? game.color : "#334155" }]}>
                <MaterialCommunityIcons name={game.icon} size={28} color="#fff" />
              </View>
              <View style={styles.gameBody}>
                <View style={styles.gameTitleRow}>
                  <Text style={styles.gameTitle}>{game.title}</Text>
                  <View
                    style={[
                      styles.badge,
                      {
                        borderColor: isGameEnabled ? game.color : "#ef4444",
                        backgroundColor: isGameEnabled ? `${game.color}22` : "rgba(239,68,68,0.16)",
                      },
                    ]}
                  >
                    <Text style={[styles.badgeText, { color: isGameEnabled ? game.color : "#f87171" }]}>
                      {isGameEnabled ? `+${gamesConfig.rewardCoins} 🪙` : "PAUSED"}
                    </Text>
                  </View>
                </View>
                <Text style={styles.gameSub}>{game.subtitle}</Text>
                <Text style={[styles.bestText, { color: isGameEnabled ? game.color : "#94a3b8" }]}>
                  {isGameEnabled
                    ? (best ? `🏆 Best: ${best}${game.scoreSuffix}` : `✨ Complete to earn +${gamesConfig.rewardCoins} coins`)
                    : "Paused by Admin"}
                </Text>
              </View>
              <MaterialCommunityIcons
                name={isGameEnabled ? "chevron-right" : "lock"}
                size={22}
                color={isGameEnabled ? "#64748b" : "#ef4444"}
              />
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <View style={styles.bottomBanner}>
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
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "#020617",
    borderBottomWidth: 1,
    borderBottomColor: "#1e293b",
  },
  backBtn: { padding: 4 },
  headerCenter: { flex: 1, alignItems: "center" },
  headerTitle: { color: "#fff", fontSize: 18, fontWeight: "800" },
  headerSub: { color: "#94a3b8", fontSize: 11, marginTop: 1 },
  headerSpacer: { width: 32 },
  scrollContent: { padding: 15, paddingBottom: 24 },
  heroCard: {
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#1e293b",
    marginBottom: 8,
  },
  heroPausedCard: { borderColor: "rgba(239, 68, 68, 0.5)" },
  heroIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: "rgba(56, 189, 248, 0.14)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  heroTextWrap: { flex: 1 },
  heroTitle: { color: "#fff", fontSize: 16, fontWeight: "800" },
  heroSub: { color: "#94a3b8", fontSize: 12, marginTop: 3, lineHeight: 17 },
  gameCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  gameCardDisabled: { opacity: 0.65, borderColor: "#334155" },
  gameIconBox: {
    width: 54,
    height: 54,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  gameBody: { flex: 1, marginRight: 8 },
  gameTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  gameTitle: { color: "#fff", fontSize: 16, fontWeight: "700" },
  badge: {
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: { fontSize: 10, fontWeight: "800" },
  gameSub: { color: "#94a3b8", fontSize: 12, marginTop: 4, lineHeight: 16 },
  bestText: { fontSize: 11, fontWeight: "700", marginTop: 6 },
  bottomBanner: { alignItems: "center", backgroundColor: "#0a0f1f" },
});
