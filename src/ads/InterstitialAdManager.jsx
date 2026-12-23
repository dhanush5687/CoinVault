import { AppState } from "react-native";
import {
    InterstitialAd,
    AdEventType,
} from "react-native-google-mobile-ads";
import { ADMOB_INTERSTITIAL_ID } from "@env";
import { markFullscreenAdStarted, markFullscreenAdClosed } from "./adLifecycle";
import { reportAdHostNetworkError } from "../services/adBlockerDetectionService";

// Real production Live Ad Unit ID
const LIVE_INTERSTITIAL_ID = ADMOB_INTERSTITIAL_ID || "ca-app-pub-2490251867268823/2427667725";

let interstitialAd = null;
let isLoaded = false;
let isLoading = false;
let pendingShowOnLoaded = false;
let pendingOnClosed = null;
let showTimeoutId = null;
let retryAttempts = 0;
let retryTimeoutId = null;

export const isInterstitialLoaded = () => Boolean(isLoaded && interstitialAd);

export const cancelPendingInterstitialAd = () => {
    pendingShowOnLoaded = false;
    if (showTimeoutId) {
        clearTimeout(showTimeoutId);
        showTimeoutId = null;
    }
    if (pendingOnClosed) {
        const cb = pendingOnClosed;
        pendingOnClosed = null;
        cb(false);
    }
};

export const recoverInterstitialAdOnNetworkChange = () => {
    retryAttempts = 0;
    if (retryTimeoutId) {
        clearTimeout(retryTimeoutId);
        retryTimeoutId = null;
    }
    loadInterstitialAd();
};

export const loadInterstitialAd = () => {
    if (isLoading || isLoaded) return;

    isLoading = true;
    console.log("📡 AdMob: Loading Live Interstitial Ad (" + LIVE_INTERSTITIAL_ID + ")...");

    try {
        interstitialAd = InterstitialAd.createForAdRequest(LIVE_INTERSTITIAL_ID, {
            requestNonPersonalizedAdsOnly: false,
        });

        interstitialAd.addAdEventListener(AdEventType.LOADED, () => {
            isLoaded = true;
            isLoading = false;
            retryAttempts = 0;
            if (retryTimeoutId) clearTimeout(retryTimeoutId);
            console.log("🚀 AdMob: Live Interstitial Loaded Successfully!");

            // If a show request was waiting for this ad to finish loading
            if (pendingShowOnLoaded) {
                pendingShowOnLoaded = false;
                if (showTimeoutId) clearTimeout(showTimeoutId);
                const callback = pendingOnClosed;
                pendingOnClosed = null;
                showLoadedAd(callback);
            }
        });

        interstitialAd.addAdEventListener(AdEventType.CLOSED, () => {
            isLoaded = false;
            isLoading = false;
            interstitialAd = null;
            retryAttempts = 0;
            // Preload next live ad quickly so back-to-back screens stay ready
            setTimeout(() => {
                loadInterstitialAd();
            }, 500);
        });

        interstitialAd.addAdEventListener(AdEventType.ERROR, (err) => {
            isLoaded = false;
            isLoading = false;
            interstitialAd = null;
            console.log("❌ AdMob: Live Interstitial Error:", err.message);
            reportAdHostNetworkError(err?.message || err);

            if (pendingShowOnLoaded) {
                pendingShowOnLoaded = false;
                if (showTimeoutId) clearTimeout(showTimeoutId);
                if (pendingOnClosed) {
                    const cb = pendingOnClosed;
                    pendingOnClosed = null;
                    cb(false);
                }
            }

            // Exponential backoff to avoid spamming AdMob servers on 403 or no-fill:
            // 1st retry: 20s, 2nd: 40s, 3rd+: 60s (max 4 attempts, then wait for user trigger)
            retryAttempts += 1;
            if (retryAttempts <= 4) {
                const backoffDelay = Math.min(60000, 20000 * retryAttempts);
                if (retryTimeoutId) clearTimeout(retryTimeoutId);
                retryTimeoutId = setTimeout(() => {
                    loadInterstitialAd();
                }, backoffDelay);
            } else {
                console.log("⏸️ AdMob: Interstitial paused after retries. Will retry on next ad trigger.");
            }
        });

        interstitialAd.load();
    } catch (e) {
        isLoading = false;
        console.log("❌ AdMob: Failed to create interstitial:", e.message);
        if (pendingShowOnLoaded) {
            pendingShowOnLoaded = false;
            if (pendingOnClosed) {
                const cb = pendingOnClosed;
                pendingOnClosed = null;
                cb(false);
            }
        }
    }
};

const showLoadedAd = (onClosed) => {
    if (AppState.currentState && AppState.currentState !== "active") {
        if (onClosed) onClosed(false);
        return;
    }
    if (!interstitialAd || !isLoaded) {
        if (onClosed) onClosed(false);
        return;
    }

    try {
        markFullscreenAdStarted();
        const closeListener = interstitialAd.addAdEventListener(AdEventType.CLOSED, () => {
            closeListener();
            markFullscreenAdClosed();
            if (onClosed) onClosed(true);
        });
        interstitialAd.show().catch(e => {
            closeListener();
            markFullscreenAdClosed();
            console.log("❌ AdMob: Interstitial Show Error:", e.message);
            isLoaded = false;
            interstitialAd = null;
            if (onClosed) onClosed(false);
            loadInterstitialAd();
        });
    } catch (e) {
        markFullscreenAdClosed();
        console.log("❌ AdMob: Interstitial Show Catch:", e.message);
        isLoaded = false;
        interstitialAd = null;
        if (onClosed) onClosed(false);
        loadInterstitialAd();
    }
};

export const showInterstitialAd = (onClosed) => {
    retryAttempts = 0;
    if (isLoaded && interstitialAd) {
        showLoadedAd(onClosed);
    } else {
        console.log("⏳ AdMob: Interstitial not yet ready. Loading real ad and preparing to show...");
        pendingShowOnLoaded = true;
        pendingOnClosed = onClosed || null;

        // Safety timeout: if ad doesn't load within 4.5 seconds, don't freeze user flow
        if (showTimeoutId) clearTimeout(showTimeoutId);
        showTimeoutId = setTimeout(() => {
            if (pendingShowOnLoaded) {
                console.log("⏱️ AdMob: Interstitial load timeout reached, continuing flow");
                pendingShowOnLoaded = false;
                if (pendingOnClosed) {
                    const cb = pendingOnClosed;
                    pendingOnClosed = null;
                    cb(false);
                }
            }
        }, 4500);

        loadInterstitialAd();
    }
};
