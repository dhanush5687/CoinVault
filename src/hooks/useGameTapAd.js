import { useCallback, useEffect, useRef } from "react";
import {
  isInterstitialLoaded,
  loadInterstitialAd,
  showInterstitialAd,
} from "../ads/InterstitialAdManager";
import {
  getAvailableAdsCount,
  preloadRewardedAds,
  showRewardedAd,
} from "../ads/RewardedAdManager";
import { isFullscreenAdActive } from "../ads/adLifecycle";

/**
 * Shared game ad trigger hook:
 * - Plays an ad (Interstitial first, falling back to Rewarded) every 2 valid taps
 * - Exposes `showGameAdNow` for explicit triggers like Tic-Tac-Toe refresh
 * - Notifies `onAdStart` / `onAdEnd` so timers/animations pause cleanly without resetting
 */
export default function useGameTapAd({ onAdStart, onAdEnd } = {}) {
  const tapCountRef = useRef(0);
  const isShowingAdRef = useRef(false);
  const unlockTimerRef = useRef(null);
  const callbacksRef = useRef({ onAdStart, onAdEnd });
  callbacksRef.current = { onAdStart, onAdEnd };

  useEffect(() => {
    loadInterstitialAd();
    preloadRewardedAds();
    return () => {
      if (unlockTimerRef.current) {
        clearTimeout(unlockTimerRef.current);
        unlockTimerRef.current = null;
      }
    };
  }, []);

  const showGameAdNow = useCallback(() => {
    if (isShowingAdRef.current) return;
    isShowingAdRef.current = true;
    try {
      callbacksRef.current.onAdStart?.();
    } catch {}

    const releaseLock = () => {
      if (unlockTimerRef.current) {
        clearTimeout(unlockTimerRef.current);
        unlockTimerRef.current = null;
      }
      if (!isShowingAdRef.current) return;
      isShowingAdRef.current = false;
      try {
        callbacksRef.current.onAdEnd?.();
      } catch {}
      loadInterstitialAd();
      preloadRewardedAds();
    };

    const armFailSafe = () => {
      unlockTimerRef.current = setTimeout(() => {
        if (isFullscreenAdActive()) {
          // A live Rewarded/Interstitial ad is open (often 15-30s); keep game paused until it closes
          unlockTimerRef.current = setTimeout(releaseLock, 75000);
          return;
        }
        releaseLock();
      }, 14000);
    };
    armFailSafe();

    const onInterstitialDone = (didShow) => {
      if (didShow) {
        releaseLock();
        return;
      }
      if (getAvailableAdsCount() > 0) {
        showRewardedAd(() => {}, releaseLock, releaseLock);
        return;
      }
      releaseLock();
    };

    if (isInterstitialLoaded()) {
      showInterstitialAd(onInterstitialDone);
    } else if (getAvailableAdsCount() > 0) {
      showRewardedAd(() => {}, releaseLock, releaseLock);
    } else {
      showInterstitialAd(onInterstitialDone);
    }
  }, []);

  const recordGameTap = useCallback(
    ({ skipAd = false } = {}) => {
      tapCountRef.current += 1;
      if (!skipAd && tapCountRef.current % 2 === 0) {
        showGameAdNow();
      }
    },
    [showGameAdNow]
  );

  return { recordGameTap, showGameAdNow };
}
