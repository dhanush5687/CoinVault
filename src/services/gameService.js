import AsyncStorage from "@react-native-async-storage/async-storage";
import database from "@react-native-firebase/database";
import { supabase } from "../config/supabase";
import { atomicRewardCoins } from "./supabaseService";
import { showRewardedAd } from "../ads/RewardedAdManager";
import { isInterstitialLoaded, showInterstitialAd } from "../ads/InterstitialAdManager";

export const GAME_DEFINITIONS = [
  {
    id: "memory",
    route: "MemoryGame",
    scoreKey: "GAME_BEST_MEMORY",
    scoreSuffix: " moves",
    title: "Memory Match",
    subtitle: "Flip cards and match all 8 pairs in the fewest moves",
    icon: "cards",
    color: "#38bdf8",
    badge: "BRAIN",
  },
  {
    id: "tictactoe",
    route: "TicTacToeGame",
    scoreKey: "GAME_BEST_TTT",
    scoreSuffix: " wins",
    title: "Tic-Tac-Toe",
    subtitle: "Win rounds against Smart CPU or 2-Player mode",
    icon: "grid",
    color: "#a855f7",
    badge: "CLASSIC",
  },
  {
    id: "math",
    route: "MathBlitzGame",
    scoreKey: "GAME_BEST_MATH",
    scoreSuffix: " pts",
    title: "Math Blitz 45s",
    subtitle: "Solve rapid equations & build streak combos",
    icon: "calculator-variant",
    color: "#22c55e",
    badge: "SPEED",
  },
  {
    id: "reaction",
    route: "ReactionGame",
    scoreKey: "GAME_BEST_REACTION",
    scoreSuffix: " pts",
    title: "Reflex Tap Rush",
    subtitle: "Tap glowing targets fast before the 30s clock hits 0",
    icon: "lightning-bolt",
    color: "#f59e0b",
    badge: "ARCADE",
  },
  {
    id: "sequence",
    route: "ColorSequenceGame",
    scoreKey: "GAME_BEST_SEQUENCE",
    scoreSuffix: " rounds",
    title: "Neon Pattern",
    subtitle: "Watch the glowing sequence and repeat 4 rounds to win",
    icon: "palette-swatch",
    color: "#ec4899",
    badge: "PATTERN",
  },
];

export const DEFAULT_GAMES_CONFIG = {
  enabled: true,
  rewardCoins: 10,
  dailyMaxRewards: 0, // 0 = unlimited, or Admin can set a daily limit
  games: {
    memory: true,
    tictactoe: true,
    math: true,
    reaction: true,
    sequence: true,
  },
};

const normalizeGamesConfig = (val) => {
  if (!val || typeof val !== "object") {
    return {
      ...DEFAULT_GAMES_CONFIG,
      games: { ...DEFAULT_GAMES_CONFIG.games },
    };
  }
  const rawReward = parseInt(val.rewardCoins, 10);
  const rawDailyMax = parseInt(val.dailyMaxRewards, 10);
  const rawGames = val.games && typeof val.games === "object" ? val.games : {};
  return {
    enabled: val.enabled !== false,
    rewardCoins: !isNaN(rawReward) && rawReward >= 0 ? Math.min(rawReward, 500) : DEFAULT_GAMES_CONFIG.rewardCoins,
    dailyMaxRewards: !isNaN(rawDailyMax) && rawDailyMax >= 0 ? rawDailyMax : DEFAULT_GAMES_CONFIG.dailyMaxRewards,
    games: {
      memory: rawGames.memory !== false,
      tictactoe: rawGames.tictactoe !== false,
      math: rawGames.math !== false,
      reaction: rawGames.reaction !== false,
      sequence: rawGames.sequence !== false,
    },
  };
};

const getTodayGamesKey = () => "GAMES_REWARDED_" + new Date().toISOString().slice(0, 10);

export const getGamesConfig = async () => {
  try {
    const snap = await database().ref("/app_config/games").once("value");
    if (snap.exists()) {
      return normalizeGamesConfig(snap.val());
    }
  } catch (e) {
    console.warn("getGamesConfig note:", e?.message || e);
  }
  return normalizeGamesConfig(null);
};

export const subscribeToGamesConfig = (onChange) => {
  try {
    const ref = database().ref("/app_config/games");
    const handler = (snap) => {
      onChange(normalizeGamesConfig(snap.exists() ? snap.val() : null));
    };
    ref.on("value", handler);
    return () => ref.off("value", handler);
  } catch (e) {
    console.warn("subscribeToGamesConfig note:", e?.message || e);
    return () => {};
  }
};

export const saveGamesConfig = async (config) => {
  try {
    const normalized = normalizeGamesConfig(config);
    await database().ref("/app_config/games").update({
      ...normalized,
      lastUpdated: Date.now(),
    });
    return { success: true, config: normalized };
  } catch (e) {
    console.warn("saveGamesConfig note:", e?.message || e);
    return { success: false, error: e.message };
  }
};

export const getTodayGamesRewardCount = async () => {
  try {
    const raw = await AsyncStorage.getItem(getTodayGamesKey());
    return Math.max(0, parseInt(raw || "0", 10) || 0);
  } catch {
    return 0;
  }
};

/**
 * Credits Admin-configured coins (default 10) to the user's wallet on completing a game.
 * Respects Admin global enable, per-game enable, reward amount, and optional daily limit.
 */
export const rewardCompletedGame = async ({ gameId, gameTitle }) => {
  try {
    const config = await getGamesConfig();
    if (!config.enabled || config.games?.[gameId] === false) {
      return {
        rewarded: false,
        reason: "disabled",
        message: "Game rewards are currently paused by Admin.",
      };
    }

    const reward = parseInt(config.rewardCoins, 10) || 0;
    if (reward <= 0) {
      return {
        rewarded: false,
        reason: "zero_reward",
        message: "Game completion recorded (reward set to 0 by Admin).",
      };
    }

    const todayKey = getTodayGamesKey();
    const todayCount = await getTodayGamesRewardCount();
    if (config.dailyMaxRewards > 0 && todayCount >= config.dailyMaxRewards) {
      return {
        rewarded: false,
        reason: "limit",
        dailyCount: todayCount,
        dailyMax: config.dailyMaxRewards,
        message: `Daily game reward limit (${config.dailyMaxRewards}) reached today.`,
      };
    }

    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const user =
      sessionData?.session?.user ||
      (await supabase.auth.getUser().catch(() => ({ data: { user: null } }))).data?.user;

    if (!user) {
      return {
        rewarded: false,
        reason: "no_user",
        message: "Please sign in to earn wallet coins.",
      };
    }

    const reasonText = `Game Complete: ${gameTitle} (+${reward} Coins)`;
    const rewardRes = await atomicRewardCoins(reward, reasonText);
    if (!rewardRes.success) {
      return {
        rewarded: false,
        reason: "error",
        message: rewardRes.error || "Could not credit coins right now.",
      };
    }

    const parsedRpcBal = parseFloat(rewardRes.newBalance);
    const newBalance = Number.isFinite(parsedRpcBal) ? parsedRpcBal : reward;

    try {
      await database().ref(`/wallets/${user.id}`).update({
        balance: newBalance,
        lastUpdated: Date.now(),
      });
    } catch (fbErr) {
      console.warn("Game Firebase wallet sync note:", fbErr?.message || fbErr);
    }

    if (!rewardRes.txLogged) {
      try {
        const { error: txErr } = await supabase
          .from("wallet_transactions")
          .insert([{
            user_id: user.id,
            transaction_type: `Game Reward (+${reward})`,
            amount: reward,
            balance_after: newBalance,
            description: reasonText,
          }]);
        if (txErr) {
          console.warn("Game tx insert note:", txErr.message || txErr);
        }
      } catch (txCatchErr) {
        console.warn("Game tx insert note:", txCatchErr?.message || txCatchErr);
      }
    }

    const nextCount = todayCount + 1;
    await AsyncStorage.setItem(todayKey, String(nextCount)).catch(() => {});

    return {
      rewarded: true,
      coinsAdded: reward,
      newBalance,
      dailyCount: nextCount,
      dailyMax: config.dailyMaxRewards,
      message: `+${reward} Coins added to your wallet!`,
    };
  } catch (e) {
    console.warn("rewardCompletedGame note:", e?.message || e);
    return {
      rewarded: false,
      reason: "error",
      message: "Could not credit coins right now.",
    };
  }
};

/**
 * Plays a completion ad (Rewarded first, Interstitial fallback) and ONLY credits
 * game coins if a real ad actually plays. If no ads show, no coins are added.
 */
export const showGameCompletionAdAndReward = ({ gameId, gameTitle, onStatus }) => {
  let settled = false;
  let rewardEarned = false;

  const creditAfterVerifiedAd = async () => {
    const rw = await rewardCompletedGame({ gameId, gameTitle });
    onStatus?.(rw.message, rw);
  };

  const handleNoAdAvailable = () => {
    if (isInterstitialLoaded()) {
      showInterstitialAd((didShow) => {
        if (didShow) {
          void creditAfterVerifiedAd();
        } else {
          onStatus?.("No ads available right now — coins are only added when an ad shows.", {
            rewarded: false,
            reason: "no_ad",
          });
        }
      });
      return;
    }
    onStatus?.("No ads available right now — coins are only added when an ad shows.", {
      rewarded: false,
      reason: "no_ad",
    });
  };

  showRewardedAd(
    () => {
      rewardEarned = true;
    },
    () => {
      if (settled) return;
      settled = true;
      handleNoAdAvailable();
    },
    (rewardClaimed) => {
      if (settled) return;
      settled = true;
      if (rewardEarned || rewardClaimed) {
        void creditAfterVerifiedAd();
      } else {
        onStatus?.("Finish the ad to earn coins for completing this game.", {
          rewarded: false,
          reason: "ad_skipped",
        });
      }
    }
  );
};
