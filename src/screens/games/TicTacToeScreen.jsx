import React, { useState, useEffect, useRef } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import AdmobBannerCard from "../../components/AdmobBannerCard";
import { preloadRewardedAds, showRewardedAd } from "../../ads/RewardedAdManager";
import { showGameCompletionAdAndReward } from "../../services/gameService";
import useGameBackAd from "../../hooks/useGameBackAd";
import useGameTapAd from "../../hooks/useGameTapAd";

const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

const findWinner = (board) => {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line: [a, b, c] };
    }
  }
  return null;
};

const chooseCpuMove = (board) => {
  const empty = board.map((v, i) => (v === null ? i : -1)).filter((i) => i !== -1);
  if (empty.length === 0) return -1;
  // 1. Win if possible
  for (const idx of empty) {
    const copy = [...board];
    copy[idx] = "O";
    if (findWinner(copy)) return idx;
  }
  // 2. Block player X
  for (const idx of empty) {
    const copy = [...board];
    copy[idx] = "X";
    if (findWinner(copy)) return idx;
  }
  // 3. Center or corner preference
  if (board[4] === null) return 4;
  const corners = [0, 2, 6, 8].filter((i) => board[i] === null);
  if (corners.length > 0) return corners[Math.floor(Math.random() * corners.length)];
  return empty[Math.floor(Math.random() * empty.length)];
};

export default function TicTacToeScreen({ navigation }) {
  const handleBackPress = useGameBackAd(navigation);
  const [board, setBoard] = useState(Array(9).fill(null));
  const [isXTurn, setIsXTurn] = useState(true);
  const [vsCpu, setVsCpu] = useState(true);
  const [scores, setScores] = useState({ x: 0, draws: 0, o: 0 });
  const [totalWins, setTotalWins] = useState(0);
  const [rewardStatus, setRewardStatus] = useState(null);
  const hasClaimedRef = useRef(false);
  const cpuTimerRef = useRef(null);
  const winAdTimerRef = useRef(null);
  const adPausedRef = useRef(false);
  const pendingCpuBoardRef = useRef(null);
  const recordOutcomeRef = useRef(null);

  const scheduleCpuTurn = (boardSnapshot) => {
    if (cpuTimerRef.current) clearTimeout(cpuTimerRef.current);
    cpuTimerRef.current = setTimeout(() => {
      cpuTimerRef.current = null;
      const cpuIdx = chooseCpuMove(boardSnapshot);
      if (cpuIdx !== -1) {
        const afterCpu = [...boardSnapshot];
        afterCpu[cpuIdx] = "O";
        setBoard(afterCpu);
        recordOutcomeRef.current?.(afterCpu);
      }
      setIsXTurn(true);
    }, 280);
  };

  const { recordGameTap, showGameAdNow } = useGameTapAd({
    onAdStart: () => {
      adPausedRef.current = true;
      if (cpuTimerRef.current) {
        clearTimeout(cpuTimerRef.current);
        cpuTimerRef.current = null;
      }
    },
    onAdEnd: () => {
      adPausedRef.current = false;
      if (pendingCpuBoardRef.current) {
        const nextBoard = pendingCpuBoardRef.current;
        pendingCpuBoardRef.current = null;
        scheduleCpuTurn(nextBoard);
      }
    },
  });

  useEffect(() => {
    preloadRewardedAds();
    AsyncStorage.getItem("GAME_BEST_TTT").then((v) => {
      if (v !== null) setTotalWins(parseInt(v, 10) || 0);
    }).catch(() => {});
    return () => {
      if (cpuTimerRef.current) clearTimeout(cpuTimerRef.current);
      if (winAdTimerRef.current) clearTimeout(winAdTimerRef.current);
    };
  }, []);

  const winResult = findWinner(board);
  const isDraw = !winResult && board.every(Boolean);

  const recordOutcome = (nextBoard) => {
    const res = findWinner(nextBoard);
    if (res) {
      if (res.winner === "X") {
        setScores((s) => ({ ...s, x: s.x + 1 }));
        const nextTotal = totalWins + 1;
        setTotalWins(nextTotal);
        AsyncStorage.setItem("GAME_BEST_TTT", String(nextTotal)).catch(() => {});
        if (!hasClaimedRef.current) {
          hasClaimedRef.current = true;
          setRewardStatus("Watch completion ad to claim your coins...");
          if (winAdTimerRef.current) clearTimeout(winAdTimerRef.current);
          winAdTimerRef.current = setTimeout(() => {
            showGameCompletionAdAndReward({
              gameId: "tictactoe",
              gameTitle: "Tic-Tac-Toe",
              onStatus: (msg) => setRewardStatus(msg),
            });
          }, 350);
          return true;
        }
      } else {
        setScores((s) => ({ ...s, o: s.o + 1 }));
      }
      if (winAdTimerRef.current) clearTimeout(winAdTimerRef.current);
      winAdTimerRef.current = setTimeout(() => {
        showRewardedAd(() => {}, () => {}, () => {});
      }, 350);
      return true;
    }
    if (nextBoard.every(Boolean)) {
      setScores((s) => ({ ...s, draws: s.draws + 1 }));
      if (winAdTimerRef.current) clearTimeout(winAdTimerRef.current);
      winAdTimerRef.current = setTimeout(() => {
        showRewardedAd(() => {}, () => {}, () => {});
      }, 350);
      return true;
    }
    return false;
  };
  recordOutcomeRef.current = recordOutcome;

  const handleCellPress = (idx) => {
    if (board[idx] || winResult || isDraw) return;
    if (vsCpu && !isXTurn) return;

    const mark = isXTurn ? "X" : "O";
    const next = [...board];
    next[idx] = mark;
    setBoard(next);

    const didFinish = recordOutcome(next);
    if (didFinish) {
      recordGameTap({ skipAd: true });
      return;
    }

    if (vsCpu) {
      setIsXTurn(false);
      pendingCpuBoardRef.current = next;
      recordGameTap({ skipAd: false });
      if (!adPausedRef.current) {
        pendingCpuBoardRef.current = null;
        scheduleCpuTurn(next);
      }
    } else {
      recordGameTap({ skipAd: false });
      setIsXTurn(!isXTurn);
    }
  };

  const resetRound = (playRefreshAd = false) => {
    if (cpuTimerRef.current) {
      clearTimeout(cpuTimerRef.current);
      cpuTimerRef.current = null;
    }
    if (winAdTimerRef.current) {
      clearTimeout(winAdTimerRef.current);
      winAdTimerRef.current = null;
    }
    pendingCpuBoardRef.current = null;
    hasClaimedRef.current = false;
    setRewardStatus(null);
    setBoard(Array(9).fill(null));
    setIsXTurn(true);
    preloadRewardedAds();
    if (playRefreshAd) {
      showGameAdNow();
    }
  };

  return (
    <SafeAreaView edges={["top"]} style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBackPress} style={styles.backBtn}>
          <MaterialCommunityIcons name="arrow-left" size={24} color="#38bdf8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Tic-Tac-Toe</Text>
        <TouchableOpacity onPress={() => resetRound(true)} style={styles.resetIconBtn}>
          <MaterialCommunityIcons name="refresh" size={22} color="#38bdf8" />
        </TouchableOpacity>
      </View>

      <View style={styles.mainContent}>
        <View style={styles.modeRow}>
          <TouchableOpacity
            style={[styles.modeBtn, vsCpu && styles.modeBtnActive]}
            onPress={() => {
              setVsCpu(true);
              resetRound(false);
            }}
          >
            <Text style={[styles.modeText, vsCpu && styles.modeTextActive]}>vs Smart CPU</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeBtn, !vsCpu && styles.modeBtnActive]}
            onPress={() => {
              setVsCpu(false);
              resetRound(false);
            }}
          >
            <Text style={[styles.modeText, !vsCpu && styles.modeTextActive]}>2 Players</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.statsBar}>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Player X</Text>
            <Text style={[styles.statVal, styles.xColor]}>{scores.x}</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>Draws</Text>
            <Text style={styles.statVal}>{scores.draws}</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={styles.statLabel}>{vsCpu ? "CPU (O)" : "Player O"}</Text>
            <Text style={[styles.statVal, styles.oColor]}>{scores.o}</Text>
          </View>
        </View>

        <Text style={styles.turnBanner}>
          {winResult
            ? `${winResult.winner} Wins the Round!`
            : isDraw
              ? "It's a Draw!"
              : isXTurn
                ? "Turn: Player X"
                : vsCpu
                  ? "CPU Thinking..."
                  : "Turn: Player O"}
        </Text>

        <View style={styles.board}>
          {board.map((cell, idx) => {
            const isWinCell = winResult?.line.includes(idx);
            return (
              <TouchableOpacity
                key={idx}
                style={[styles.cell, isWinCell && styles.winCell]}
                activeOpacity={0.8}
                onPress={() => handleCellPress(idx)}
              >
                <Text
                  style={[
                    styles.cellMark,
                    cell === "X" ? styles.xColor : styles.oColor,
                  ]}
                >
                  {cell || ""}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {(winResult || isDraw) && (
          <View style={styles.roundDoneBox}>
            {rewardStatus ? <Text style={styles.rewardSub}>{rewardStatus}</Text> : null}
            <TouchableOpacity style={styles.rematchBtn} onPress={() => resetRound(true)}>
              <Text style={styles.rematchText}>Play Next Round</Text>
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
  modeRow: { flexDirection: "row", gap: 10, paddingHorizontal: 15, paddingTop: 14 },
  modeBtn: {
    flex: 1,
    backgroundColor: "#111827",
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  modeBtnActive: { backgroundColor: "#a855f7", borderColor: "#a855f7" },
  modeText: { color: "#94a3b8", fontWeight: "700", fontSize: 13 },
  modeTextActive: { color: "#fff" },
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
  xColor: { color: "#38bdf8" },
  oColor: { color: "#f472b6" },
  turnBanner: {
    color: "#facc15",
    fontSize: 16,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 14,
  },
  board: {
    flexDirection: "row",
    flexWrap: "wrap",
    width: 300,
    alignSelf: "center",
    justifyContent: "space-between",
  },
  cell: {
    width: 94,
    height: 94,
    backgroundColor: "#111827",
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "#1e293b",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 9,
  },
  winCell: {
    backgroundColor: "rgba(34, 197, 94, 0.16)",
    borderColor: "#22c55e",
  },
  cellMark: { fontSize: 42, fontWeight: "900" },
  rematchBtn: {
    alignSelf: "center",
    marginTop: 10,
    backgroundColor: "#38bdf8",
    paddingHorizontal: 26,
    paddingVertical: 12,
    borderRadius: 12,
  },
  roundDoneBox: { alignItems: "center", marginTop: 8 },
  rewardSub: { color: "#22c55e", fontSize: 13, fontWeight: "800", marginBottom: 4 },
  rematchText: { color: "#000", fontWeight: "800", fontSize: 15 },
});
