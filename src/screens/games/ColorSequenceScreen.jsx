import React, { useState, useEffect, useRef, useCallback } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import AdmobBannerCard from "../../components/AdmobBannerCard";
import {
  getAvailableAdsCount,
  preloadRewardedAds,
  showRewardedAd,
} from "../../ads/RewardedAdManager";
import {
  isInterstitialLoaded,
  loadInterstitialAd,
  showInterstitialAd,
} from "../../ads/InterstitialAdManager";
import { rewardCompletedGame } from "../../services/gameService";
import useGameBackAd from "../../hooks/useGameBackAd";

const PADS = [
  { id: 0, label: "CYAN", icon: "⚡", color: "#38bdf8", dimBg: "rgba(56,189,248,0.16)" },
  { id: 1, label: "GREEN", icon: "💎", color: "#22c55e", dimBg: "rgba(34,197,94,0.16)" },
  { id: 2, label: "AMBER", icon: "🔥", color: "#f59e0b", dimBg: "rgba(245,158,11,0.16)" },
  { id: 3, label: "PINK", icon: "👑", color: "#ec4899", dimBg: "rgba(236,72,153,0.16)" },
];

const TOTAL_ROUNDS = 4;
const MAX_LIVES = 3;
const COMPLETION_AD_COUNT = 4;

const buildSequence = (length) =>
  Array.from({ length }, () => Math.floor(Math.random() * PADS.length));

export default function ColorSequenceScreen({ navigation }) {
  const handleBackPress = useGameBackAd(navigation);

  const [round, setRound] = useState(1);
  const [lives, setLives] = useState(MAX_LIVES);
  const [sequence, setSequence] = useState(() => buildSequence(2));
  const [userStep, setUserStep] = useState(0);
  const [activePad, setActivePad] = useState(null);
  const [wrongPad, setWrongPad] = useState(null);
  const [phase, setPhase] = useState("showing"); // "showing" | "input" | "won" | "lost"
  const [statusText, setStatusText] = useState("Watch the glowing pattern...");
  const [bestRound, setBestRound] = useState(0);
  const [rewardStatus, setRewardStatus] = useState(null);

  const hasClaimedRef = useRef(false);
  const timersRef = useRef([]);
  const isMountedRef = useRef(true);
  const adRunIdRef = useRef(0);

  const clearAllTimers = useCallback(() => {
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];
  }, []);

  const scheduleTimer = useCallback((fn, delay) => {
    const id = setTimeout(fn, delay);
    timersRef.current.push(id);
    return id;
  }, []);

  const playSequence = useCallback(
    (seq) => {
      clearAllTimers();
      setPhase("showing");
      setUserStep(0);
      setWrongPad(null);
      setActivePad(null);
      setStatusText(`Watch carefully (${seq.length} steps)...`);

      seq.forEach((padId, idx) => {
        const startDelay = 450 + idx * 620;
        scheduleTimer(() => setActivePad(padId), startDelay);
        scheduleTimer(() => setActivePad(null), startDelay + 360);
      });

      const doneDelay = 450 + seq.length * 620 + 120;
      scheduleTimer(() => {
        setPhase("input");
        setStatusText(`Your turn! Tap ${seq.length} pads in order.`);
      }, doneDelay);
    },
    [clearAllTimers, scheduleTimer]
  );

  const playCompletionAds = useCallback(
    (count = COMPLETION_AD_COUNT) => {
      const runId = ++adRunIdRef.current;
      let playedCount = 0;
      let rewardCredited = false;

      const tryCreditAfterAd = () => {
        if (rewardCredited || !isMountedRef.current || adRunIdRef.current !== runId) {
          return;
        }
        rewardCredited = true;
        rewardCompletedGame({ gameId: "sequence", gameTitle: "Neon Pattern" }).then((rw) => {
          if (isMountedRef.current) {
            setRewardStatus(rw.message);
          }
        });
      };

      const finishRun = () => {
        if (isMountedRef.current && adRunIdRef.current === runId && playedCount === 0) {
          setRewardStatus("No ads available right now — coins are only added when an ad shows.");
        }
      };

      const showNext = (index) => {
        if (!isMountedRef.current || adRunIdRef.current !== runId || index >= count) {
          finishRun();
          return;
        }

        const advance = () => {
          loadInterstitialAd();
          preloadRewardedAds();
          if (!isMountedRef.current || adRunIdRef.current !== runId || index + 1 >= count) {
            finishRun();
            return;
          }
          scheduleTimer(() => showNext(index + 1), 450);
        };

        const handleInterstitialFallback = () => {
          showInterstitialAd((didShow) => {
            if (didShow) {
              playedCount += 1;
              tryCreditAfterAd();
            }
            advance();
          });
        };

        let rewardEarned = false;
        if (getAvailableAdsCount() > 0) {
          showRewardedAd(
            () => {
              rewardEarned = true;
            },
            () => {
              handleInterstitialFallback();
            },
            (rewardClaimed) => {
              if (rewardEarned || rewardClaimed) {
                playedCount += 1;
                tryCreditAfterAd();
              }
              handleInterstitialFallback();
            }
          );
        } else if (isInterstitialLoaded()) {
          handleInterstitialFallback();
        } else {
          showRewardedAd(
            () => {
              rewardEarned = true;
            },
            () => {
              handleInterstitialFallback();
            },
            (rewardClaimed) => {
              if (rewardEarned || rewardClaimed) {
                playedCount += 1;
                tryCreditAfterAd();
              }
              handleInterstitialFallback();
            }
          );
        }
      };

      showNext(0);
    },
    [scheduleTimer]
  );

  useEffect(() => {
    isMountedRef.current = true;
    loadInterstitialAd();
    preloadRewardedAds();
    AsyncStorage.getItem("GAME_BEST_SEQUENCE")
      .then((val) => {
        if (val !== null) setBestRound(parseInt(val, 10) || 0);
      })
      .catch(() => {});

    const initialSeq = buildSequence(2);
    setSequence(initialSeq);
    playSequence(initialSeq);

    return () => {
      isMountedRef.current = false;
      adRunIdRef.current += 1;
      clearAllTimers();
    };
  }, [clearAllTimers, playSequence]);

  const startFreshGame = () => {
    adRunIdRef.current += 1;
    clearAllTimers();
    hasClaimedRef.current = false;
    setRewardStatus(null);
    setRound(1);
    setLives(MAX_LIVES);
    const seq = buildSequence(2);
    setSequence(seq);
    loadInterstitialAd();
    preloadRewardedAds();
    playSequence(seq);
  };

  const handlePadPress = (padId) => {
    if (phase !== "input") return;

    setActivePad(padId);
    scheduleTimer(() => setActivePad(null), 180);

    if (padId === sequence[userStep]) {
      const nextStep = userStep + 1;
      setUserStep(nextStep);

      if (nextStep === sequence.length) {
        if (round > bestRound) {
          setBestRound(round);
          AsyncStorage.setItem("GAME_BEST_SEQUENCE", String(round)).catch(() => {});
        }

        if (round >= TOTAL_ROUNDS) {
          setPhase("won");
          setStatusText(`Pattern Master! All ${TOTAL_ROUNDS} rounds cleared!`);
          if (!hasClaimedRef.current) {
            hasClaimedRef.current = true;
            setRewardStatus("Watch completion ads to claim your coins...");
          }
          scheduleTimer(() => {
            playCompletionAds(COMPLETION_AD_COUNT);
          }, 400);
        } else {
          const nextRound = round + 1;
          setRound(nextRound);
          const nextSeq = [...sequence, Math.floor(Math.random() * PADS.length)];
          setSequence(nextSeq);
          setPhase("showing");
          setStatusText(`Round ${round} cleared! Get ready for Round ${nextRound}...`);
          scheduleTimer(() => playSequence(nextSeq), 750);
        }
      }
      return;
    }

    // Wrong tap
    setWrongPad(padId);
    const nextLives = lives - 1;
    setLives(nextLives);
    scheduleTimer(() => setWrongPad(null), 350);

    if (nextLives <= 0) {
      setPhase("lost");
      setStatusText("Out of hearts! Watch closely and try again.");
      scheduleTimer(() => {
        showRewardedAd(() => {}, () => {}, () => {});
      }, 400);
    } else {
      setPhase("showing");
      setStatusText(`Oops! ${nextLives} ${nextLives === 1 ? "heart" : "hearts"} left. Replaying pattern...`);
      scheduleTimer(() => playSequence(sequence), 850);
    }
  };

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBackPress} style={styles.backBtn}>
          <MaterialCommunityIcons name="arrow-left" size={24} color="#38bdf8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Neon Pattern</Text>
        <TouchableOpacity onPress={startFreshGame} style={styles.backBtn}>
          <MaterialCommunityIcons name="refresh" size={22} color="#38bdf8" />
        </TouchableOpacity>
      </View>

      <View style={styles.mainContent}>
        <View style={styles.statsBar}>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Round</Text>
            <Text style={styles.statVal}>{round} / {TOTAL_ROUNDS}</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Lives</Text>
            <Text style={styles.statVal}>{"❤️".repeat(Math.max(lives, 0)) || "💔"}</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Best</Text>
            <Text style={[styles.statVal, styles.bestAccent]}>{bestRound} / {TOTAL_ROUNDS}</Text>
          </View>
        </View>

        <View
          style={[
            styles.statusBanner,
            phase === "won" && styles.statusWon,
            phase === "lost" && styles.statusLost,
          ]}
        >
          <Text
            style={[
              styles.statusText,
              phase === "won" && styles.statusTextWon,
              phase === "lost" && styles.statusTextLost,
            ]}
          >
            {statusText}
          </Text>
          {phase === "input" && (
            <Text style={styles.progressSub}>
              Progress: {userStep} / {sequence.length} taps
            </Text>
          )}
        </View>

        {phase === "won" || phase === "lost" ? (
          <View style={styles.resultCard}>
            <Text style={styles.resultEmoji}>{phase === "won" ? "🏆" : "💥"}</Text>
            <Text style={styles.resultTitle}>
              {phase === "won" ? "Challenge Complete!" : "Game Over"}
            </Text>
            <Text style={styles.resultSub}>
              {phase === "won"
                ? `You completed all ${TOTAL_ROUNDS} glowing sequences!`
                : `Reached Round ${round} of ${TOTAL_ROUNDS}`}
            </Text>
            {rewardStatus ? <Text style={styles.rewardSub}>{rewardStatus}</Text> : null}
            <TouchableOpacity style={styles.againBtn} onPress={startFreshGame}>
              <Text style={styles.againBtnText}>Play Again</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.padsGrid}>
            {PADS.map((pad) => {
              const isLit = activePad === pad.id;
              const isWrong = wrongPad === pad.id;
              return (
                <TouchableOpacity
                  key={pad.id}
                  activeOpacity={phase === "input" ? 0.72 : 1}
                  disabled={phase !== "input"}
                  onPress={() => handlePadPress(pad.id)}
                  style={[
                    styles.padTile,
                    {
                      borderColor: isWrong ? "#ef4444" : pad.color,
                      backgroundColor: isWrong
                        ? "rgba(239,68,68,0.45)"
                        : isLit
                          ? pad.color
                          : pad.dimBg,
                    },
                    isLit && styles.padLit,
                  ]}
                >
                  <Text style={styles.padEmoji}>{pad.icon}</Text>
                  <Text style={[styles.padLabel, isLit && styles.padLabelLit]}>
                    {pad.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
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
  mainContent: { flex: 1, padding: 15 },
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
  statsBar: { flexDirection: "row", gap: 10, marginBottom: 14 },
  statChip: {
    flex: 1,
    backgroundColor: "#111827",
    borderRadius: 12,
    padding: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#1f2937",
  },
  statLabel: { color: "#94a3b8", fontSize: 11, fontWeight: "600" },
  statVal: { color: "#fff", fontSize: 16, fontWeight: "900", marginTop: 2 },
  bestAccent: { color: "#ec4899" },
  statusBanner: {
    backgroundColor: "#111827",
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: "#334155",
    alignItems: "center",
    marginBottom: 18,
  },
  statusWon: {
    borderColor: "#22c55e",
    backgroundColor: "rgba(34,197,94,0.12)",
  },
  statusLost: {
    borderColor: "#ef4444",
    backgroundColor: "rgba(239,68,68,0.12)",
  },
  statusText: { color: "#e2e8f0", fontSize: 15, fontWeight: "800", textAlign: "center" },
  statusTextWon: { color: "#4ade80" },
  statusTextLost: { color: "#fca5a5" },
  progressSub: { color: "#38bdf8", fontSize: 12, fontWeight: "700", marginTop: 4 },
  padsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 14,
  },
  padTile: {
    width: "47.5%",
    aspectRatio: 1,
    borderRadius: 22,
    borderWidth: 2,
    justifyContent: "center",
    alignItems: "center",
  },
  padLit: {
    elevation: 10,
  },
  padEmoji: { fontSize: 40, marginBottom: 8 },
  padLabel: { color: "#e2e8f0", fontSize: 14, fontWeight: "900", letterSpacing: 1 },
  padLabelLit: { color: "#020617" },
  resultCard: {
    backgroundColor: "#111827",
    borderRadius: 20,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#334155",
    marginTop: 12,
  },
  resultEmoji: { fontSize: 44, marginBottom: 8 },
  resultTitle: { color: "#fff", fontSize: 22, fontWeight: "900" },
  resultSub: { color: "#94a3b8", fontSize: 14, fontWeight: "600", marginTop: 6, textAlign: "center" },
  rewardSub: { color: "#4ade80", fontSize: 13, fontWeight: "700", marginTop: 12, textAlign: "center" },
  againBtn: {
    marginTop: 18,
    backgroundColor: "#ec4899",
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderRadius: 12,
  },
  againBtnText: { color: "#fff", fontWeight: "800", fontSize: 15 },
});
