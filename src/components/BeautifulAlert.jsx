import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert as RNAlert,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";

const NATIVE_ALERT_FN = RNAlert.alert.bind(RNAlert);
let activeHostShowFn = null;
const pendingEarlyQueue = [];

export const classifyAlertTheme = (title = "", message = "", buttons = [], options = {}) => {
  if (options?.variant && ALERT_THEMES[options.variant]) {
    return ALERT_THEMES[options.variant];
  }

  const combined = `${String(title)} ${String(message)}`.toLowerCase();
  const hasDestructive = Array.isArray(buttons) && buttons.some((b) => b?.style === "destructive");

  if (
    hasDestructive ||
    /\b(error|failed|invalid|denied|uninstalled|fake|blocked|ban|delete|clear chat|exit app)\b|❌/.test(
      combined
    )
  ) {
    return ALERT_THEMES.error;
  }

  if (
    /\b(coin|coins|credited|won|bonus|reward|jackpot|spin)\b|saved 🎮|saved 🔮|🪙|\+\d+/.test(
      combined
    )
  ) {
    return ALERT_THEMES.coins;
  }

  if (
    /\b(success|verified|paid|unblocked|copied|complete|completed|approved|published)\b|🎉|✅|✓/.test(
      combined
    )
  ) {
    return ALERT_THEMES.success;
  }

  if (
    /\b(notice|warning|waiting|paused|unavailable|already|tracking|limit|insufficient|missing|locked|required|cooldown)\b|⚠️|🔒/.test(
      combined
    )
  ) {
    return ALERT_THEMES.warning;
  }

  if (Array.isArray(buttons) && buttons.length >= 2) {
    return ALERT_THEMES.confirm;
  }

  return ALERT_THEMES.info;
};

const ALERT_THEMES = {
  success: {
    key: "success",
    accent: "#22c55e",
    accentSoft: "rgba(34, 197, 94, 0.16)",
    border: "rgba(34, 197, 94, 0.42)",
    buttonText: "#052e16",
    icon: "check-decagram",
    label: "Success",
  },
  coins: {
    key: "coins",
    accent: "#facc15",
    accentSoft: "rgba(250, 204, 21, 0.18)",
    border: "rgba(250, 204, 21, 0.45)",
    buttonText: "#1c1917",
    icon: "gift",
    label: "Reward",
  },
  error: {
    key: "error",
    accent: "#ef4444",
    accentSoft: "rgba(239, 68, 68, 0.16)",
    border: "rgba(239, 68, 68, 0.42)",
    buttonText: "#ffffff",
    icon: "alert-octagon",
    label: "Alert",
  },
  warning: {
    key: "warning",
    accent: "#f59e0b",
    accentSoft: "rgba(245, 158, 11, 0.16)",
    border: "rgba(245, 158, 11, 0.42)",
    buttonText: "#1c1917",
    icon: "alert-circle",
    label: "Notice",
  },
  confirm: {
    key: "confirm",
    accent: "#38bdf8",
    accentSoft: "rgba(56, 189, 248, 0.16)",
    border: "rgba(56, 189, 248, 0.42)",
    buttonText: "#082f49",
    icon: "help-circle",
    label: "Confirm",
  },
  info: {
    key: "info",
    accent: "#38bdf8",
    accentSoft: "rgba(56, 189, 248, 0.16)",
    border: "rgba(56, 189, 248, 0.40)",
    buttonText: "#082f49",
    icon: "information",
    label: "Info",
  },
};

export const normalizeAlertPayload = (title, message, buttons, options) => {
  let cleanTitle = title !== undefined && title !== null ? String(title).trim() : "Notice";
  let cleanMessage = message !== undefined && message !== null ? String(message).trim() : "";

  if (!cleanTitle && cleanMessage) {
    cleanTitle = "Notice";
  }

  let normalizedButtons = Array.isArray(buttons)
    ? buttons.filter((b) => b && typeof b === "object")
    : [];

  if (normalizedButtons.length === 0) {
    normalizedButtons = [{ text: "OK", style: "default", onPress: undefined }];
  } else {
    normalizedButtons = normalizedButtons.map((b, idx) => ({
      text: String(b.text || (idx === 0 && normalizedButtons.length > 1 ? "Cancel" : "OK")),
      style: b.style || "default",
      onPress: typeof b.onPress === "function" ? b.onPress : undefined,
    }));
  }

  const safeOptions = options && typeof options === "object" ? options : {};

  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: cleanTitle,
    message: cleanMessage,
    buttons: normalizedButtons,
    options: safeOptions,
    theme: classifyAlertTheme(cleanTitle, cleanMessage, normalizedButtons, safeOptions),
  };
};

/**
 * Show a custom dark-glass alert modal programmatically (also automatically invoked by Alert.alert).
 */
export const showBeautifulAlert = (title, message, buttons, options) => {
  const payload = normalizeAlertPayload(title, message, buttons, options);
  if (typeof activeHostShowFn === "function") {
    activeHostShowFn(payload);
    return true;
  }
  pendingEarlyQueue.push(payload);
  return false;
};

export default function BeautifulAlertHost() {
  const [queue, setQueue] = useState([]);
  const scaleAnim = useRef(new Animated.Value(0.88)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const activeAlertRef = useRef(null);

  const currentAlert = queue.length > 0 ? queue[0] : null;
  activeAlertRef.current = currentAlert;

  const enqueuePayload = useCallback((payload) => {
    setQueue((prev) => [...prev, payload]);
  }, []);

  useEffect(() => {
    activeHostShowFn = enqueuePayload;

    // Route React Native Alert.alert calls across every screen through BeautifulAlertHost
    RNAlert.alert = (title, message, buttons, options) => {
      showBeautifulAlert(title, message, buttons, options);
    };

    if (pendingEarlyQueue.length > 0) {
      const drained = pendingEarlyQueue.splice(0, pendingEarlyQueue.length);
      setQueue((prev) => [...prev, ...drained]);
    }

    return () => {
      if (activeHostShowFn === enqueuePayload) {
        activeHostShowFn = null;
      }
      RNAlert.alert = NATIVE_ALERT_FN;
    };
  }, [enqueuePayload]);

  useEffect(() => {
    if (!currentAlert) return;
    scaleAnim.setValue(0.88);
    opacityAnim.setValue(0);
    const anim = Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 170,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        tension: 120,
        friction: 11,
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [currentAlert, opacityAnim, scaleAnim]);

  const dismissCurrent = useCallback((callback) => {
    const active = activeAlertRef.current;
    setQueue((prev) => prev.slice(1));
    if (typeof callback === "function") {
      try {
        callback();
      } catch (e) {
        console.warn("Alert button callback error:", e?.message || e);
      }
    }
    if (typeof active?.options?.onDismiss === "function") {
      try {
        active.options.onDismiss();
      } catch (_) {}
    }
  }, []);

  const handleBackdropOrBack = useCallback(() => {
    if (!currentAlert) return;
    if (currentAlert.options?.cancelable === false) return;
    const cancelBtn = currentAlert.buttons.find((b) => b.style === "cancel");
    dismissCurrent(cancelBtn?.onPress);
  }, [currentAlert, dismissCurrent]);

  if (!currentAlert) {
    return null;
  }

  const { title, message, buttons, theme } = currentAlert;
  const isTwoButtons = buttons.length === 2;
  const isMultiLine = message.includes("\n") || message.length > 90;

  return (
    <Modal
      visible={true}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleBackdropOrBack}
    >
      <Animated.View style={[styles.backdrop, { opacity: opacityAnim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleBackdropOrBack} />

        <Animated.View
          style={[
            styles.card,
            {
              borderColor: theme.border,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          {/* Top Accent Glow Bar */}
          <View style={[styles.topBar, { backgroundColor: theme.accent }]} />

          {/* Glowing Icon Halo */}
          <View style={styles.iconContainer}>
            <View style={[styles.iconOuterHalo, { backgroundColor: theme.accentSoft }]}>
              <View style={[styles.iconInnerCircle, { backgroundColor: theme.accent }]}>
                <MaterialCommunityIcons
                  name={theme.icon}
                  size={28}
                  color={theme.buttonText === "#ffffff" ? "#ffffff" : "#0b1120"}
                />
              </View>
            </View>
          </View>

          {/* Title */}
          {title ? <Text style={styles.title}>{title}</Text> : null}

          {/* Scrollable Body for long FAQs / multi-line alerts */}
          {message ? (
            <ScrollView
              style={styles.messageScroll}
              contentContainerStyle={styles.messageScrollContent}
              showsVerticalScrollIndicator={false}
              bounces={false}
            >
              <Text style={[styles.message, isMultiLine && styles.messageLeft]}>
                {message}
              </Text>
            </ScrollView>
          ) : null}

          {/* Action Buttons */}
          <View style={[styles.actionsWrap, isTwoButtons && styles.actionsRow]}>
            {buttons.map((btn, index) => {
              const isCancel = btn.style === "cancel";
              const isDestructive = btn.style === "destructive";
              const isPrimary = !isCancel && (buttons.length === 1 || index === buttons.length - 1 || isDestructive);

              const bgStyle = isDestructive
                ? { backgroundColor: "#ef4444" }
                : isPrimary
                ? { backgroundColor: theme.accent }
                : {
                    backgroundColor: "#1e293b",
                    borderWidth: 1,
                    borderColor: "#334155",
                  };

              const textColor = isDestructive
                ? "#ffffff"
                : isPrimary
                ? theme.buttonText
                : "#cbd5e1";

              return (
                <TouchableOpacity
                  key={`${btn.text}_${index}`}
                  activeOpacity={0.82}
                  style={[
                    styles.actionBtn,
                    isTwoButtons && styles.actionBtnHalf,
                    bgStyle,
                  ]}
                  onPress={() => dismissCurrent(btn.onPress)}
                >
                  <Text style={[styles.actionBtnText, { color: textColor }]} numberOfLines={1}>
                    {btn.text}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.78)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#0f172a",
    borderRadius: 24,
    borderWidth: 1.5,
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 20,
    overflow: "hidden",
    ...Platform.select({
      android: { elevation: 18 },
      ios: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 12 },
        shadowOpacity: 0.45,
        shadowRadius: 24,
      },
    }),
  },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 4,
  },
  iconContainer: {
    alignItems: "center",
    marginTop: 4,
    marginBottom: 14,
  },
  iconOuterHalo: {
    width: 68,
    height: 68,
    borderRadius: 34,
    justifyContent: "center",
    alignItems: "center",
  },
  iconInnerCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: "center",
    alignItems: "center",
  },
  title: {
    color: "#f8fafc",
    fontSize: 19,
    fontWeight: "800",
    textAlign: "center",
    letterSpacing: 0.2,
    marginBottom: 8,
  },
  messageScroll: {
    maxHeight: 260,
    marginBottom: 20,
  },
  messageScrollContent: {
    paddingVertical: 2,
  },
  message: {
    color: "#cbd5e1",
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },
  messageLeft: {
    textAlign: "left",
  },
  actionsWrap: {
    gap: 10,
  },
  actionsRow: {
    flexDirection: "row",
  },
  actionBtn: {
    minHeight: 46,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  actionBtnHalf: {
    flex: 1,
  },
  actionBtnText: {
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
});
