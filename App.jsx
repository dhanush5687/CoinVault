

// import React, { useEffect } from "react";
// import { NavigationContainer } from "@react-navigation/native";
// import { createNativeStackNavigator } from "@react-navigation/native-stack";
// import mobileAds from "react-native-google-mobile-ads";
// import { preloadRewardedAds } from "./src/ads/RewardedAdManager";

// import SplashScreen from "./src/screens/SplashScreen";
// import LoginScreen from "./src/screens/LoginScreen";
// import EmailScreen from "./src/screens/EmailScreen";
// import OTPScreen from "./src/screens/OTPScreen";
// import TabNavigator from "./src/navigation/TabNavigator";
// import WatchScreen from "./src/screens/WatchScreen";
// import SpinWheel from "./src/screens/DailyBonusScreen";




// const Stack = createNativeStackNavigator();





// export default function App() {



//   useEffect(() => {
//     const initAds = async () => {
//       await mobileAds().initialize();
//       console.log("AdMob initialized");

//       // Preload all ads at app launch
//       preloadRewardedAds();
//     };

//     initAds();
//   }, []);


//   useEffect(() => {
//     mobileAds().initialize();
//   }, []);

//   return (
//     <NavigationContainer>
//       <Stack.Navigator screenOptions={{ headerShown: false }}>
//         <Stack.Screen name="Splash" component={SplashScreen} />
//         <Stack.Screen name="Login" component={LoginScreen} />
//         <Stack.Screen name="Email" component={EmailScreen} />
//         <Stack.Screen name="OTP" component={OTPScreen} />
//         <Stack.Screen name="Watch" component={WatchScreen} options={{ headerShown: false }}/>
//         <Stack.Screen name="SpinWheel" component={SpinWheel} options={{ headerShown: false }}/>

//         {/* Bottom Tabs Start Here */}
//         <Stack.Screen name="MainTabs" component={TabNavigator} />
//       </Stack.Navigator>
//     </NavigationContainer>
//   );
// }


import React, { useEffect } from "react";
import { NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { DeviceEventEmitter, Linking, NativeModules, StatusBar } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { HotUpdater } from '@hot-updater/react-native';
import InAppNotificationBanner from "./src/components/InAppNotificationBanner";
import ErrorBoundary from "./src/components/ErrorBoundary";

// 🔥 Ads
import mobileAds from "react-native-google-mobile-ads";
import { preloadRewardedAds, recoverRewardedAdsOnNetworkChange } from "./src/ads/RewardedAdManager";
import { loadAppOpenAd, recoverAppOpenAdOnNetworkChange, showAppOpenAd } from "./src/ads/AppOpenManager";
import { loadInterstitialAd, recoverInterstitialAdOnNetworkChange, cancelPendingInterstitialAd } from "./src/ads/InterstitialAdManager";

// Screens
import SplashScreen from "./src/screens/SplashScreen";
import LoginScreen from "./src/screens/LoginScreen";
import EmailScreen from "./src/screens/EmailScreen";
import PhoneScreen from "./src/screens/PhoneScreen";
import OTPScreen from "./src/screens/OTPScreen";
import TabNavigator from "./src/navigation/TabNavigator";
import WatchScreen from "./src/screens/WatchScreen";
import SpinWheel from "./src/screens/DailyBonusScreen";
import SignupScreen from "./src/screens/SignupScreen";
import AdminPanelScreen from "./src/screens/AdminPanelScreen";
import AdminUserDetailScreen from "./src/screens/AdminUserDetailScreen";
import AdminUserActivityScreen from "./src/screens/AdminUserActivityScreen";
import ChatScreen from "./src/screens/ChatScreen";
import AdminChatScreen from "./src/screens/AdminChatScreen";
import QuizScreen from "./src/screens/QuizScreen";
import PlayGamesScreen from "./src/screens/PlayGamesScreen";
import MemoryGameScreen from "./src/screens/games/MemoryGameScreen";
import TicTacToeScreen from "./src/screens/games/TicTacToeScreen";
import MathBlitzScreen from "./src/screens/games/MathBlitzScreen";
import ReactionGameScreen from "./src/screens/games/ReactionGameScreen";
import ColorSequenceScreen from "./src/screens/games/ColorSequenceScreen";
import GetFutureScreen from "./src/screens/GetFutureScreen";
import InstallAppsScreen from "./src/screens/InstallAppsScreen";

// Components
import ForceUpdateModal from "./src/components/ForceUpdateModal";
import AdBlockerModal from "./src/components/AdBlockerModal";
import BeautifulAlertHost from "./src/components/BeautifulAlert";
import OnAirUpdateScreen from "./src/components/OnAirUpdateScreen";
import { createResilientOtaResolver } from "./src/services/otaResolver";
import { setActiveScreenName, startScreenTimeTracking } from "./src/services/screenTimeService";
import { initPushNotifications, wasNotificationRecentlyOpened } from "./src/services/pushNotificationService";
import { isFullscreenAdRecentlyActive } from "./src/ads/adLifecycle";

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();
const NON_APP_OPEN_AD_ROUTES = new Set([
    "Splash",
    "Login",
    "Signup",
    "Email",
    "Phone",
    "OTP",
    "AdminPanel",
    "AdminUserDetail",
    "AdminUserActivity",
    "AdminChat",
    "Chat",
]);
const IN_GAME_OR_MEDIA_ROUTES = new Set([
    "PlayGames",
    "MemoryGame",
    "TicTacToeGame",
    "MathBlitzGame",
    "ReactionGame",
    "ColorSequenceGame",
    "Quiz",
    "Watch",
]);

function App() {
    const currentRouteRef = React.useRef("");
    const [currentRoute, setCurrentRoute] = React.useState("");
    const pendingForceReloadRef = React.useRef(false);

    /* ================= ADMOB & APP STATE ================= */
    useEffect(() => {
        const initAds = async () => {
            await mobileAds().setRequestConfiguration({
                // Ensure no test devices are registered so all ad requests are 100% real live production ads
                testDeviceIdentifiers: [],
            });
            await mobileAds().initialize();
            preloadRewardedAds(); // preload rewarded ads
            loadAppOpenAd(); // preload app open ads
            loadInterstitialAd(); // preload interstitial ads

            // Sync user IP/Location/Status
            const { syncUserActivity } = require("./src/services/supabaseService");
            syncUserActivity();

            console.log("✅ AdMob initialized with Live Production Ads");
        };
        initAds();

        // Show AppOpen on App Foreground & check for OTA updates (never interrupt active games or post-ad return)
        let lastOtaCheckMs = Date.now();
        let isCheckingOta = false;
        const { AppState } = require("react-native");
        const subscription = AppState.addEventListener("change", (nextAppState) => {
            if (nextAppState === "background" || nextAppState === "inactive") {
                mobileAds().setAppMuted?.(true)?.catch?.(() => {});
                cancelPendingInterstitialAd();
                return;
            }
            if (nextAppState === "active") {
                mobileAds().setAppMuted?.(false)?.catch?.(() => {});
                const curRoute = currentRouteRef.current;
                const inProtectedFlow =
                    IN_GAME_OR_MEDIA_ROUTES.has(curRoute) ||
                    NON_APP_OPEN_AD_ROUTES.has(curRoute);
                if (
                    !inProtectedFlow &&
                    !wasNotificationRecentlyOpened(25000) &&
                    !isFullscreenAdRecentlyActive(15000)
                ) {
                    showAppOpenAd();
                }
                const now = Date.now();
                const isDebugNative = Boolean(NativeModules?.NetworkSecurityModule?.isDebugBuild);
                if (!__DEV__ && !isDebugNative && !isCheckingOta && now - lastOtaCheckMs > 60000) {
                    lastOtaCheckMs = now;
                    isCheckingOta = true;
                    HotUpdater.checkForUpdate({ updateStrategy: "appVersion" })
                        .then(async (info) => {
                            if (!info) return;
                            const updated = await info.updateBundle();
                            if (updated && info.shouldForceUpdate) {
                                if (IN_GAME_OR_MEDIA_ROUTES.has(currentRouteRef.current)) {
                                    pendingForceReloadRef.current = true;
                                } else {
                                    await HotUpdater.reload();
                                }
                            }
                        })
                        .catch(() => {})
                        .finally(() => {
                            isCheckingOta = false;
                        });
                }
            }
        });

        // 🚀 In-App Review after 10 Minutes
        const reviewTimeout = setTimeout(async () => {
            try {
                const InAppReview = require("react-native-in-app-review").default;
                const { supabase } = require("./src/config/supabase");
                const { data: { session } } = await supabase.auth.getSession();

                if (InAppReview.isAvailable() && session?.user) {
                    console.log("⭐ Triggering In-App Review...");
                    InAppReview.RequestInAppReview()
                        .then((hasFlowFinishedSuccessfully) => {
                            console.log("✅ Review flow finished:", hasFlowFinishedSuccessfully);
                        })
                        .catch((error) => {
                            console.log("❌ Review Error:", error);
                        });
                }
            } catch (e) {
                console.log("❌ Review service error:", e);
            }
        }, 10 * 60 * 1000); // 10 Minutes

        // Track active foreground screen time for signed-in users
        const stopScreenTime = startScreenTimeTracking();

        // Register FCM push notifications (background/killed & foreground tap navigation)
        const stopPushNotifications = initPushNotifications(navigationRef);

        // Immediately clear ad retry backoffs and preload when network changes (e.g. Wi-Fi <-> Mobile Data)
        let networkRecoverTimer = null;
        const networkSub = DeviceEventEmitter.addListener("NetworkSecurityChanged", () => {
            if (networkRecoverTimer) clearTimeout(networkRecoverTimer);
            networkRecoverTimer = setTimeout(() => {
                recoverRewardedAdsOnNetworkChange();
                recoverInterstitialAdOnNetworkChange();
                recoverAppOpenAdOnNetworkChange();
            }, 800);
        });

        return () => {
            subscription.remove();
            networkSub.remove();
            if (networkRecoverTimer) clearTimeout(networkRecoverTimer);
            clearTimeout(reviewTimeout);
            stopScreenTime();
            stopPushNotifications();
        };
    }, []);

    return (
        <ErrorBoundary>
            <SafeAreaProvider>
                <StatusBar barStyle="light-content" backgroundColor="#0a0f1f" translucent={false} />
                <NavigationContainer
                    ref={navigationRef}
                    onReady={() => {
                        const route = navigationRef.getCurrentRoute();
                        if (route?.name) {
                            currentRouteRef.current = route.name;
                            setCurrentRoute(route.name);
                            setActiveScreenName(route.name);
                        }
                    }}
                    onStateChange={() => {
                        const route = navigationRef.getCurrentRoute();
                        if (route?.name) {
                            currentRouteRef.current = route.name;
                            setCurrentRoute(route.name);
                            setActiveScreenName(route.name);
                            if (
                                pendingForceReloadRef.current &&
                                !IN_GAME_OR_MEDIA_ROUTES.has(route.name)
                            ) {
                                pendingForceReloadRef.current = false;
                                HotUpdater.reload().catch(() => {});
                            }
                        }
                    }}
                >
                    <Stack.Navigator screenOptions={{ headerShown: false }}>
                        <Stack.Screen name="Splash" component={SplashScreen} />
                        <Stack.Screen name="Login" component={LoginScreen} />
                        <Stack.Screen name="Signup" component={SignupScreen} />
                        <Stack.Screen name="Email" component={EmailScreen} />
                        <Stack.Screen name="Phone" component={PhoneScreen} />
                        <Stack.Screen name="OTP" component={OTPScreen} />

                        <Stack.Screen name="AdminPanel" component={AdminPanelScreen} />
                        <Stack.Screen name="AdminUserDetail" component={AdminUserDetailScreen} />
                        <Stack.Screen name="AdminUserActivity" component={AdminUserActivityScreen} />

                        <Stack.Screen name="Watch" component={WatchScreen} />
                        <Stack.Screen name="SpinWheel" component={SpinWheel} />
                        <Stack.Screen name="Chat" component={ChatScreen} />
                        <Stack.Screen name="AdminChat" component={AdminChatScreen} />
                        <Stack.Screen name="Quiz" component={QuizScreen} />
                        <Stack.Screen name="PlayGames" component={PlayGamesScreen} />
                        <Stack.Screen name="MemoryGame" component={MemoryGameScreen} options={{ gestureEnabled: false }} />
                        <Stack.Screen name="TicTacToeGame" component={TicTacToeScreen} options={{ gestureEnabled: false }} />
                        <Stack.Screen name="MathBlitzGame" component={MathBlitzScreen} options={{ gestureEnabled: false }} />
                        <Stack.Screen name="ReactionGame" component={ReactionGameScreen} options={{ gestureEnabled: false }} />
                        <Stack.Screen name="ColorSequenceGame" component={ColorSequenceScreen} options={{ gestureEnabled: false }} />
                        <Stack.Screen name="GetFuture" component={GetFutureScreen} />
                        <Stack.Screen name="InstallApps" component={InstallAppsScreen} />

                        {/* MAIN APP */}
                        <Stack.Screen name="MainTabs" component={TabNavigator} />
                    </Stack.Navigator>
                </NavigationContainer>
                <InAppNotificationBanner navigationRef={navigationRef} />
                <ForceUpdateModal currentRoute={currentRoute} />
                <AdBlockerModal
                    currentRoute={currentRoute}
                    onExitPlay={() => {
                        if (navigationRef.isReady() && navigationRef.canGoBack()) {
                            navigationRef.goBack();
                        }
                    }}
                />
                <BeautifulAlertHost />
            </SafeAreaProvider>
        </ErrorBoundary>
    );
}

const otaResolver = createResilientOtaResolver();
const isDebugRuntime =
    (typeof __DEV__ !== "undefined" && __DEV__) ||
    Boolean(NativeModules?.NetworkSecurityModule?.isDebugBuild);
const RootApp = isDebugRuntime
    ? App
    : HotUpdater.wrap({
          resolver: otaResolver,
          updateStrategy: "appVersion",
          fallbackComponent: OnAirUpdateScreen,
      })(App);

export default RootApp;