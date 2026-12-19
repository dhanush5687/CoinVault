import React, { useState, useEffect, useCallback, useRef } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import AdmobBannerCard from "../../components/AdmobBannerCard";
import { preloadRewardedAds, showRewardedAd } from "../../ads/RewardedAdManager";
import { rewardCompletedGame } from "../../services/gameService";
import useGameBackAd from "../../hooks/useGameBackAd";
import useGameTapAd from "../../hooks/useGameTapAd";

const SYMBOLS = ["🚀", "💎", "🔥", "⚡", "🎯", "🎲", "🌟", "👑"];

const buildShuffledDeck = () => {
  const doubled = [...SYMBOLS, ...SYMBOLS].map((symbol, idx) => ({
    uid: `${idx}_${symbol}`,
    symbol,
    matched: false,
  }));
  for (let i = doubled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [doubled[i], doubled[j]] = [doubled[j], doubled[i]];
  }
  return doubled;
};

export default function MemoryGameScreen({ navigation }) {
  const handleBackPress = useGameBackAd(navigation);
  const [cards, setCards] = useState(buildShuffledDeck);
  const [flipped, setFlipped] = useState([]);
  const [moves, setMoves] = useState(0);
  const [bestMoves, setBestMoves] = useState(null);
  const [locked, setLocked] = useState(false);
  const [rewardStatus, setRewardStatus] = useState(null);
  const hasClaimedRef = useRef(false);
  const mismatchTimerRef = useRef(null);
  const adDelayTimerRef = useRef(null);
  const flippedRef = useRef(flipped);
  flippedRef.current = flipped;

  const clearPendingTimers = useCallback(() => {
    if (mismatchTimerRef.current) {
      clearTimeout(mismatchTimerRef.current);
      mismatchTimerRef.current = null;
    }
    if (adDelayTimerRef.current) {
      clearTimeout(adDelayTimerRef.current);
      adDelayTimerRef.current = null;
    }
  }, []);

  const scheduleMismatchReset = useCallback((delayMs = 650) => {
    if (mismatchTimerRef.current) clearTimeout(mismatchTimerRef.current);
    setLocked(true);
    mismatchTimerRef.current = setTimeout(() => {
      setFlipped([]);
      setLocked(false);
      mismatchTimerRef.current = null;
    }, delayMs);
  }, []);

  const { recordGameTap } = useGameTapAd({
    onAdStart: () => {
      // Keep flipped cards visible so the player doesn't lose sight of their move behind the ad
      if (mismatchTimerRef.current) {
        clearTimeout(mismatchTimerRef.current);
        mismatchTimerRef.current = null;
      }
    },
    onAdEnd: () => {
      if (flippedRef.current.length >= 2) {
        scheduleMismatchReset(700);
      } else {
        setLocked(false);
      }
    },
  });

  useEffect(() => {
    preloadRewardedAds();
    AsyncStorage.getItem("GAME_BEST_MEMORY").then((val) => {
      if (val !== null) setBestMoves(parseInt(val, 10));
    }).catch(() => {});
    return () => clearPendingTimers();
  }, [clearPendingTimers]);

  const resetGame = useCallback(() => {
    clearPendingTimers();
    hasClaimedRef.current = false;
    setRewardStatus(null);
    setCards(buildShuffledDeck());
    setFlipped([]);
    setMoves(0);
    setLocked(false);
    preloadRewardedAds();
  }, [clearPendingTimers]);

  const matchedCount = cards.filter((c) => c.matched).length;
  const isComplete = matchedCount === cards.length;

  const handleCardPress = (idx) => {
    if (locked || isComplete || flipped.includes(idx) || cards[idx].matched) return;

    const nextFlipped = [...flipped, idx];
    setFlipped(nextFlipped);

    let willComplete = false;
    let didMismatch = false;
    if (nextFlipped.length === 2) {
      const nextMoves = moves + 1;
      setMoves(nextMoves);
      const [first, second] = nextFlipped;

      if (cards[first].symbol === cards[second].symbol) {
        const updated = cards.map((c, i) =>
          i === first || i === second ? { ...c, matched: true } : c
        );
        setCards(updated);
        setFlipped([]);

        if (updated.every((c) => c.matched)) {
          willComplete = true;
          if (bestMoves === null || nextMoves < bestMoves) {
            setBestMoves(nextMoves);
            AsyncStorage.setItem("GAME_BEST_MEMORY", String(nextMoves)).catch(() => {});
          }
          if (!hasClaimedRef.current) {
            hasClaimedRef.current = true;
            rewardCompletedGame({ gameId: "memory", gameTitle: "Memory Match" }).then((res) => {
              setRewardStatus(res.message);
            });
          }
          setTimeout(() => {
            showRewardedAd(() => {}, () => {}, () => {});
          }, 450);
        }
      } else {
        didMismatch = true;
        scheduleMismatchReset(650);
      }
    }

    if (didMismatch) {
      if (adDelayTimerRef.current) clearTimeout(adDelayTimerRef.current);
      adDelayTimerRef.current = setTimeout(() => {
        adDelayTimerRef.current = null;
        recordGameTap({ skipAd: false });
      }, 380);
    } else {
      recordGameTap({ skipAd: willComplete });
    }
  };

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBackPress} style={styles.backBtn}>
          <MaterialCommunityIcons name="arrow-left" size={24} color="#38bdf8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Memory Match</Text>
        <TouchableOpacity onPress={resetGame} style={styles.resetIconBtn}>
          <MaterialCommunityIcons name="refresh" size={22} color="#38bdf8" />
        </TouchableOpacity>
      </View>

      <View style={styles.mainContent}>
        <View style={styles.statsBar}>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Moves</Text>
            <Text style={styles.statVal}>{moves}</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Pairs</Text>
            <Text style={styles.statVal}>{matchedCount / 2} / {SYMBOLS.length}</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Best</Text>
            <Text style={[styles.statVal, styles.bestAccent]}>
              {bestMoves !== null ? bestMoves : "--"}
            </Text>
          </View>
        </View>

        <View style={styles.grid}>
          {cards.map((card, idx) => {
            const isRevealed = card.matched || flipped.includes(idx);
            return (
              <TouchableOpacity
                key={card.uid}
                activeOpacity={0.8}
                onPress={() => handleCardPress(idx)}
                style={[
                  styles.card,
                  isRevealed && styles.cardOpen,
                  card.matched && styles.cardMatched,
                ]}
              >
                <Text style={styles.cardSymbol}>{isRevealed ? card.symbol : "?"}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {isComplete && (
          <View style={styles.winBanner}>
            <Text style={styles.winTitle}>Board Cleared in {moves} Moves!</Text>
            {rewardStatus ? <Text style={styles.rewardSub}>{rewardStatus}</Text> : null}
            <TouchableOpacity style={styles.playAgainBtn} onPress={resetGame}>
              <Text style={styles.playAgainText}>Play Again</Text>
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
  resetIconBtn: { padding: 4 },
  headerTitle: { color: "#fff", fontSize: 18, fontWeight: "800" },
  statsBar: {
    flexDirection: "row",
    gap: 10,
    padding: 15,
  },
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
  bestAccent: { color: "#facc15" },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    paddingHorizontal: 15,
    marginTop: 6,
  },
  card: {
    width: "23%",
    aspectRatio: 1,
    backgroundColor: "#1e293b",
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: "#334155",
  },
  cardOpen: {
    backgroundColor: "#0f172a",
    borderColor: "#38bdf8",
  },
  cardMatched: {
    backgroundColor: "rgba(34, 197, 94, 0.14)",
    borderColor: "#22c55e",
  },
  cardSymbol: { fontSize: 28, color: "#94a3b8", fontWeight: "800" },
  winBanner: {
    margin: 15,
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 16,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#22c55e",
  },
  winTitle: { color: "#22c55e", fontSize: 17, fontWeight: "800" },
  rewardSub: { color: "#facc15", fontSize: 13, fontWeight: "700", marginTop: 4 },
  playAgainBtn: {
    marginTop: 12,
    backgroundColor: "#38bdf8",
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
  },
  playAgainText: { color: "#000", fontWeight: "800", fontSize: 14 },
});
