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

const createQuestion = () => {
  const ops = ["+", "-", "×"];
  const op = ops[Math.floor(Math.random() * ops.length)];
  let a = Math.floor(Math.random() * 18) + 2;
  let b = Math.floor(Math.random() * 15) + 2;
  if (op === "-" && b > a) [a, b] = [b, a];
  if (op === "×") {
    a = Math.floor(Math.random() * 11) + 2;
    b = Math.floor(Math.random() * 9) + 2;
  }
  const ans = op === "+" ? a + b : op === "-" ? a - b : a * b;
  const wrongSet = new Set([ans]);
  while (wrongSet.size < 4) {
    const delta = Math.floor(Math.random() * 9) - 4;
    const candidate = ans + (delta === 0 ? 5 : delta);
    if (candidate >= 0) wrongSet.add(candidate);
  }
  const options = Array.from(wrongSet).sort(() => Math.random() - 0.5);
  return { text: `${a} ${op} ${b} = ?`, answer: ans, options };
};

export default function MathBlitzScreen({ navigation }) {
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
  const [question, setQuestion] = useState(createQuestion);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [timeLeft, setTimeLeft] = useState(45);
  const [bestScore, setBestScore] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [rewardStatus, setRewardStatus] = useState(null);
  const scoreRef = useRef(0);
  const hasClaimedRef = useRef(false);

  useEffect(() => {
    preloadRewardedAds();
    AsyncStorage.getItem("GAME_BEST_MATH").then((v) => {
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
            AsyncStorage.setItem("GAME_BEST_MATH", String(scoreRef.current)).catch(() => {});
          }
          if (scoreRef.current > 0 && !hasClaimedRef.current) {
            hasClaimedRef.current = true;
            setRewardStatus("Watch completion ad to claim your coins...");
            showGameCompletionAdAndReward({
              gameId: "math",
              gameTitle: "Math Blitz 45s",
              onStatus: (msg) => setRewardStatus(msg),
            });
          } else if (scoreRef.current <= 0) {
            setRewardStatus("Answer at least 1 question correctly to earn wallet coins.");
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isPlaying, bestScore]);

  const startAgain = () => {
    hasClaimedRef.current = false;
    setRewardStatus(null);
    scoreRef.current = 0;
    setScore(0);
    setStreak(0);
    setTimeLeft(45);
    setQuestion(createQuestion());
    setIsPlaying(true);
    preloadRewardedAds();
  };

  const handleOption = (val) => {
    if (!isPlaying) return;
    if (val === question.answer) {
      const nextStreak = streak + 1;
      const gain = nextStreak >= 3 ? 2 : 1;
      const nextScore = score + gain;
      scoreRef.current = nextScore;
      setScore(nextScore);
      setStreak(nextStreak);
    } else {
      setStreak(0);
    }
    setQuestion(createQuestion());
    recordGameTap();
  };

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBackPress} style={styles.backBtn}>
          <MaterialCommunityIcons name="arrow-left" size={24} color="#38bdf8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Math Blitz 45s</Text>
        <TouchableOpacity onPress={startAgain} style={styles.backBtn}>
          <MaterialCommunityIcons name="refresh" size={22} color="#38bdf8" />
        </TouchableOpacity>
      </View>

      <View style={styles.mainContent}>
        <View style={styles.statsBar}>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Time</Text>
            <Text style={[styles.statVal, timeLeft <= 10 && styles.dangerText]}>{timeLeft}s</Text>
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
          <View style={styles.playArea}>
            <Text style={styles.streakText}>
              {streak >= 3 ? `🔥 Combo x2! (${streak} streak)` : `Streak: ${streak}`}
            </Text>
            <View style={styles.promptCard}>
              <Text style={styles.promptText}>{question.text}</Text>
            </View>
            <View style={styles.optionsGrid}>
              {question.options.map((opt) => (
                <TouchableOpacity
                  key={opt}
                  style={styles.optBtn}
                  activeOpacity={0.8}
                  onPress={() => handleOption(opt)}
                >
                  <Text style={styles.optText}>{opt}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : (
          <View style={styles.doneCard}>
            <Text style={styles.doneTitle}>Time Up!</Text>
            <Text style={styles.doneScore}>Final Score: {score} pts</Text>
            <Text style={styles.doneBest}>Best Record: {Math.max(bestScore, score)} pts</Text>
            {rewardStatus ? <Text style={styles.rewardSub}>{rewardStatus}</Text> : null}
            <TouchableOpacity style={styles.againBtn} onPress={startAgain}>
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
  scoreAccent: { color: "#22c55e" },
  bestAccent: { color: "#facc15" },
  dangerText: { color: "#ef4444" },
  playArea: { paddingHorizontal: 15, marginTop: 10 },
  streakText: { color: "#38bdf8", textAlign: "center", fontWeight: "700", marginBottom: 12 },
  promptCard: {
    backgroundColor: "#111827",
    borderRadius: 18,
    paddingVertical: 32,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#1e293b",
    marginBottom: 18,
  },
  promptText: { color: "#fff", fontSize: 34, fontWeight: "900" },
  optionsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  optBtn: {
    width: "48%",
    backgroundColor: "#1e293b",
    borderRadius: 14,
    paddingVertical: 18,
    alignItems: "center",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#334155",
  },
  optText: { color: "#fff", fontSize: 22, fontWeight: "800" },
  doneCard: {
    margin: 20,
    backgroundColor: "#111827",
    borderRadius: 18,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#22c55e",
  },
  doneTitle: { color: "#fff", fontSize: 24, fontWeight: "900" },
  doneScore: { color: "#22c55e", fontSize: 20, fontWeight: "800", marginTop: 10 },
  doneBest: { color: "#facc15", fontSize: 14, fontWeight: "700", marginTop: 4 },
  rewardSub: { color: "#38bdf8", fontSize: 13, fontWeight: "700", marginTop: 8, textAlign: "center" },
  againBtn: {
    marginTop: 18,
    backgroundColor: "#22c55e",
    paddingHorizontal: 26,
    paddingVertical: 12,
    borderRadius: 12,
  },
  againBtnText: { color: "#000", fontWeight: "800", fontSize: 15 },
});
