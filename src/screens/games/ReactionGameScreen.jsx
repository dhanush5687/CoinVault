import React, { useState, useEffect, useRef } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import AdmobBannerCard from "../../components/AdmobBannerCard";
import { preloadRewardedAds } from "../../ads/RewardedAdManager";
import { showGameCompletionAdAndReward } from "../../services/gameService";
import useGameBackAd from "../../hooks/useGameBackAd";
import useGameTapAd from "../../hooks/useGameTapAd";

const GRID_COUNT = 9;

export default function ReactionGameScreen({ navigation }) {
  const handleBackPress = useGameBackAd(navigation);
  const adPausedRef = useRef(false);
  const { recordGameTap } = useGameTapAd({
    onAdStart: () => {
      adPausedRef.current = true;
    },
    onAdEnd: () => {
      adPausedRef.current = false;
    },
  });
  const [activeIdx, setActiveIdx] = useState(4);
  const [isBonus, setIsBonus] = useState(false);
  const [score, setScore] = useState(0);
  const [timeLeft, setTimeLeft] = useState(30);
  const [bestScore, setBestScore] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [rewardStatus, setRewardStatus] = useState(null);
  const scoreRef = useRef(0);
  const hasClaimedRef = useRef(false);

  useEffect(() => {
    preloadRewardedAds();
    AsyncStorage.getItem("GAME_BEST_REACTION").then((v) => {
      if (v !== null) setBestScore(parseInt(v, 10) || 0);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isPlaying) return undefined;
    const timer = setInterval(() => {
      if (adPausedRef.current) return;
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setIsPlaying(false);
          if (scoreRef.current > bestScore) {
            setBestScore(scoreRef.current);
            AsyncStorage.setItem("GAME_BEST_REACTION", String(scoreRef.current)).catch(() => {});
          }
          if (scoreRef.current > 0 && !hasClaimedRef.current) {
            hasClaimedRef.current = true;
            setRewardStatus("Watch completion ad to claim your coins...");
            showGameCompletionAdAndReward({
              gameId: "reaction",
              gameTitle: "Reflex Tap Rush",
              onStatus: (msg) => setRewardStatus(msg),
            });
          } else if (scoreRef.current <= 0) {
            setRewardStatus("Score at least 1 point to earn wallet coins.");
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isPlaying, bestScore]);

  const spawnNext = () => {
    const next = Math.floor(Math.random() * GRID_COUNT);
    setActiveIdx(next);
    setIsBonus(Math.random() < 0.25);
  };

  const handlePadPress = (idx) => {
    if (!isPlaying) return;
    if (idx === activeIdx) {
      const nextScore = score + (isBonus ? 3 : 1);
      scoreRef.current = nextScore;
      setScore(nextScore);
      spawnNext();
    } else if (score > 0) {
      const nextScore = score - 1;
      scoreRef.current = nextScore;
      setScore(nextScore);
    }
    recordGameTap();
  };

  const restart = () => {
    hasClaimedRef.current = false;
    setRewardStatus(null);
    scoreRef.current = 0;
    setScore(0);
    setTimeLeft(30);
    setIsPlaying(true);
    spawnNext();
    preloadRewardedAds();
  };

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBackPress} style={styles.backBtn}>
          <MaterialCommunityIcons name="arrow-left" size={24} color="#38bdf8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Reflex Tap Rush</Text>
        <TouchableOpacity onPress={restart} style={styles.backBtn}>
          <MaterialCommunityIcons name="refresh" size={22} color="#38bdf8" />
        </TouchableOpacity>
      </View>

      <View style={styles.mainContent}>
        <View style={styles.statsBar}>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Time</Text>
            <Text style={[styles.statVal, timeLeft <= 7 && styles.dangerText]}>{timeLeft}s</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Score</Text>
            <Text style={[styles.statVal, styles.scoreAccent]}>{score}</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Best</Text>
            <Text style={[styles.statVal, styles.bestAccent]}>{bestScore}</Text>
          </View>
        </View>

        {isPlaying ? (
          <>
            <Text style={styles.hint}>
              Tap the glowing pad (+1, or ⭐ +3). Avoid empty pads (-1)!
            </Text>
            <View style={styles.grid}>
              {Array.from({ length: GRID_COUNT }).map((_, idx) => {
                const isActive = idx === activeIdx;
                return (
                  <TouchableOpacity
                    key={idx}
                    activeOpacity={0.7}
                    onPress={() => handlePadPress(idx)}
                    style={[
                      styles.pad,
                      isActive && (isBonus ? styles.padBonus : styles.padActive),
                    ]}
                  >
                    <Text style={styles.padIcon}>
                      {isActive ? (isBonus ? "⭐" : "⚡") : ""}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        ) : (
          <View style={styles.doneCard}>
            <Text style={styles.doneTitle}>Round Complete!</Text>
            <Text style={styles.doneScore}>{score} Points</Text>
            <Text style={styles.doneBest}>Best Score: {Math.max(bestScore, score)} pts</Text>
            {rewardStatus ? <Text style={styles.rewardSub}>{rewardStatus}</Text> : null}
            <TouchableOpacity style={styles.againBtn} onPress={restart}>
              <Text style={styles.againBtnText}>Play Again</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      <View style={styles.bottomBanner}>
        <AdmobBannerCard asCard={false} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0a0f1f" },
  mainContent: { flex: 1 },
  bottomBanner: { alignItems: "center", backgroundColor: "#0a0f1f" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "#020617",
    borderBottomWidth: 1,
    borderBottomColor: "#1e293b",
  },
  backBtn: { padding: 4 },
  headerTitle: { color: "#fff", fontSize: 18, fontWeight: "800" },
  statsBar: { flexDirection: "row", gap: 10, padding: 15 },
  statChip: {
    flex: 1,
    backgroundColor: "#111827",
    borderRadius: 12,
    padding: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  statLabel: { color: "#94a3b8", fontSize: 11, fontWeight: "600" },
  statVal: { color: "#fff", fontSize: 18, fontWeight: "800", marginTop: 2 },
  scoreAccent: { color: "#f59e0b" },
  bestAccent: { color: "#38bdf8" },
  dangerText: { color: "#ef4444" },
  hint: {
    color: "#94a3b8",
    textAlign: "center",
    fontSize: 12,
    marginBottom: 18,
    paddingHorizontal: 20,
  },
  grid: {
    width: 300,
    alignSelf: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  pad: {
    width: 94,
    height: 94,
    borderRadius: 16,
    backgroundColor: "#111827",
    borderWidth: 1.5,
    borderColor: "#1e293b",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 9,
  },
  padActive: {
    backgroundColor: "rgba(56, 189, 248, 0.22)",
    borderColor: "#38bdf8",
  },
  padBonus: {
    backgroundColor: "rgba(245, 158, 11, 0.24)",
    borderColor: "#f59e0b",
  },
  padIcon: { fontSize: 34 },
  doneCard: {
    margin: 20,
    backgroundColor: "#111827",
    borderRadius: 18,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#f59e0b",
  },
  doneTitle: { color: "#fff", fontSize: 22, fontWeight: "900" },
  doneScore: { color: "#f59e0b", fontSize: 24, fontWeight: "900", marginTop: 8 },
  doneBest: { color: "#38bdf8", fontSize: 13, fontWeight: "700", marginTop: 4 },
  rewardSub: { color: "#22c55e", fontSize: 13, fontWeight: "700", marginTop: 8, textAlign: "center" },
  againBtn: {
    marginTop: 18,
    backgroundColor: "#f59e0b",
    paddingHorizontal: 26,
    paddingVertical: 12,
    borderRadius: 12,
  },
  againBtnText: { color: "#000", fontWeight: "800", fontSize: 15 },
});
