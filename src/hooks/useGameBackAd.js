import { useCallback, useEffect, useRef } from "react";
import { BackHandler } from "react-native";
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

/**
 * Shows an ad (Interstitial first, falling back to a preloaded Rewarded ad)
 * whenever the user backs out of any game screen via header back, hardware back,
 * or navigation back action.
 */
export default function useGameBackAd(navigation) {
  const isLeavingRef = useRef(false);
  const allowExitRef = useRef(false);
  const isMountedRef = useRef(true);
  const failsafeTimerRef = useRef(null);

  useEffect(() => {
    isMountedRef.current = true;
    loadInterstitialAd();
    preloadRewardedAds();
    return () => {
      isMountedRef.current = false;
      if (failsafeTimerRef.current) clearTimeout(failsafeTimerRef.current);
    };
  }, []);

  const finishExit = useCallback(() => {
    if (failsafeTimerRef.current) {
      clearTimeout(failsafeTimerRef.current);
      failsafeTimerRef.current = null;
    }
    if (allowExitRef.current) return;
    allowExitRef.current = true;
    if (isMountedRef.current) {
      navigation.goBack();
    }
  }, [navigation]);

  const handleBackPress = useCallback(() => {
    if (allowExitRef.current) return false;
    if (isLeavingRef.current) return true;
    isLeavingRef.current = true;

    failsafeTimerRef.current = setTimeout(finishExit, 10000);

    const showFallbackOrExit = (didShowInterstitial) => {
      if (didShowInterstitial) {
        finishExit();
        return;
      }
      if (getAvailableAdsCount() > 0) {
        showRewardedAd(() => {}, finishExit, finishExit);
        return;
      }
      finishExit();
    };

    if (isInterstitialLoaded()) {
      showInterstitialAd(showFallbackOrExit);
    } else if (getAvailableAdsCount() > 0) {
      showRewardedAd(() => {}, finishExit, finishExit);
    } else {
      showInterstitialAd(showFallbackOrExit);
    }
    return true;
  }, [finishExit]);

  useEffect(() => {
    const hwSub = BackHandler.addEventListener("hardwareBackPress", handleBackPress);
    const navSub = navigation.addListener("beforeRemove", (e) => {
      if (allowExitRef.current) return;
      e.preventDefault();
      handleBackPress();
    });
    return () => {
      hwSub.remove();
      navSub();
    };
  }, [navigation, handleBackPress]);

  return handleBackPress;
}
