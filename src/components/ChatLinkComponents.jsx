import React, { useState, useEffect } from "react";
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Alert,
} from "react-native";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import {
  APP_SHORTCUTS,
  normalizeChatUrl,
  openChatLink,
  parseTextWithLinks,
  resolveInAppRoute,
} from "../utils/chatLinks";

/**
 * Renders chat text with highlighted, tappable inline URLs and deep links.
 */
export function LinkedChatText({ text, style, linkStyle, navigation }) {
  const segments = parseTextWithLinks(text);
  if (segments.length === 0) return null;

  return (
    <Text style={style}>
      {segments.map((seg, idx) =>
        seg.url ? (
          <Text
            key={`${idx}-${seg.url}`}
            style={[styles.inlineLink, linkStyle]}
            onPress={() => openChatLink(seg.url, navigation)}
          >
            {seg.text}
          </Text>
        ) : (
          <React.Fragment key={`${idx}-plain`}>{seg.text}</React.Fragment>
        )
      )}
    </Text>
  );
}

/**
 * Renders a rich clickable hyperlink card inside `type === "link"` chat bubbles.
 */
export function ChatLinkCard({ url, label, isOwn, navigation, onLongPress }) {
  const normalized = normalizeChatUrl(url) || url;
  const inApp = resolveInAppRoute(normalized);
  const title = (label && String(label).trim()) || (inApp ? `Open ${inApp.label}` : normalized);

  return (
    <TouchableOpacity
      activeOpacity={0.82}
      onPress={() => openChatLink(normalized, navigation)}
      onLongPress={onLongPress}
      delayLongPress={240}
      style={[styles.linkCard, isOwn ? styles.linkCardOwn : styles.linkCardOther]}
    >
      <View style={[styles.linkIconWrap, inApp && styles.linkIconWrapApp]}>
        <MaterialCommunityIcons
          name={inApp ? inApp.icon : "web"}
          size={20}
          color={inApp ? "#38bdf8" : "#60a5fa"}
        />
      </View>
      <View style={styles.linkCardBody}>
        <Text style={styles.linkCardTitle} numberOfLines={2}>
          {title}
        </Text>
        <Text style={styles.linkCardUrl} numberOfLines={1}>
          {normalized}
        </Text>
        <View style={styles.linkActionRow}>
          <Text style={styles.linkActionText}>
            {inApp ? "Tap to open in app" : "Tap to open website / app"}
          </Text>
          <MaterialCommunityIcons name="open-in-new" size={13} color="#38bdf8" style={{ marginLeft: 4 }} />
        </View>
      </View>
    </TouchableOpacity>
  );
}

/**
 * Modal for sharing a website URL, external app deep link, or CoinVault screen shortcut in chat.
 */
export function ShareLinkModal({
  visible,
  onClose,
  onSend,
  showAppShortcuts = true,
  initialUrl = "",
  initialLabel = "",
  titleText = "Share Hyperlink",
  submitLabel = "Send Link",
}) {
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [labelInput, setLabelInput] = useState(initialLabel);

  useEffect(() => {
    if (visible) {
      setUrlInput(initialUrl || "");
      setLabelInput(initialLabel || "");
    } else {
      setUrlInput("");
      setLabelInput("");
    }
  }, [visible, initialUrl, initialLabel]);

  const handleShortcutPress = (shortcut) => {
    setUrlInput(shortcut.url);
    setLabelInput(`Open ${shortcut.label}`);
  };

  const handleSubmit = () => {
    const normalized = normalizeChatUrl(urlInput);
    if (!normalized) {
      Alert.alert(
        "Invalid Link",
        "Enter a valid website or app link (e.g. https://example.com, t.me/channel, or coinvault://wallet)."
      );
      return;
    }
    const cleanLabel = labelInput.trim().slice(0, 120);
    onSend({ url: normalized, linkLabel: cleanLabel });
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalBox}>
          <View style={styles.modalHeader}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <MaterialCommunityIcons name="link-variant" size={22} color="#38bdf8" style={{ marginRight: 8 }} />
              <Text style={styles.modalTitle}>{titleText}</Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <MaterialCommunityIcons name="close" size={22} color="#94a3b8" />
            </TouchableOpacity>
          </View>

          <Text style={styles.fieldLabel}>Website or App Link URL</Text>
          <TextInput
            style={styles.modalInput}
            placeholder="https://example.com or coinvault://wallet"
            placeholderTextColor="#64748b"
            value={urlInput}
            onChangeText={setUrlInput}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />

          <Text style={styles.fieldLabel}>Link Title (Optional)</Text>
          <TextInput
            style={styles.modalInput}
            placeholder="e.g. Open Website / Join Telegram"
            placeholderTextColor="#64748b"
            value={labelInput}
            onChangeText={setLabelInput}
          />

          {showAppShortcuts ? (
            <View style={{ marginTop: 6 }}>
              <Text style={styles.fieldLabel}>Quick In-App Screen Links</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.shortcutRow}
              >
                {APP_SHORTCUTS.map((sc) => {
                  const selected = urlInput.trim().toLowerCase() === sc.url;
                  return (
                    <TouchableOpacity
                      key={sc.key}
                      style={[styles.shortcutChip, selected && styles.shortcutChipActive]}
                      onPress={() => handleShortcutPress(sc)}
                      activeOpacity={0.75}
                    >
                      <MaterialCommunityIcons
                        name={sc.icon}
                        size={14}
                        color={selected ? "#0f172a" : "#38bdf8"}
                        style={{ marginRight: 5 }}
                      />
                      <Text style={[styles.shortcutText, selected && styles.shortcutTextActive]}>
                        {sc.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          <View style={styles.modalBtnRow}>
            <TouchableOpacity style={styles.cancelModalBtn} onPress={onClose}>
              <Text style={styles.cancelModalText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sendLinkBtn, !urlInput.trim() && { opacity: 0.5 }]}
              onPress={handleSubmit}
              disabled={!urlInput.trim()}
            >
              <MaterialCommunityIcons name="send" size={16} color="#fff" style={{ marginRight: 6 }} />
              <Text style={styles.sendLinkText}>{submitLabel}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  inlineLink: {
    color: "#7dd3fc",
    textDecorationLine: "underline",
    fontWeight: "600",
  },
  linkCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    minWidth: 210,
  },
  linkCardOwn: {
    backgroundColor: "rgba(15, 23, 42, 0.35)",
    borderColor: "rgba(147, 197, 253, 0.35)",
  },
  linkCardOther: {
    backgroundColor: "rgba(15, 23, 42, 0.6)",
    borderColor: "rgba(56, 189, 248, 0.35)",
  },
  linkIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(56, 189, 248, 0.14)",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  linkIconWrapApp: {
    backgroundColor: "rgba(56, 189, 248, 0.22)",
  },
  linkCardBody: {
    flex: 1,
  },
  linkCardTitle: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  linkCardUrl: {
    color: "#93c5fd",
    fontSize: 11,
    marginTop: 2,
  },
  linkActionRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4,
  },
  linkActionText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.78)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalBox: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#111827",
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  modalTitle: {
    color: "#fff",
    fontSize: 17,
    fontWeight: "700",
  },
  fieldLabel: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 6,
    marginTop: 6,
  },
  modalInput: {
    backgroundColor: "#0f172a",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#fff",
    fontSize: 14,
    marginBottom: 6,
  },
  shortcutRow: {
    paddingVertical: 4,
    gap: 8,
  },
  shortcutChip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0f172a",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 8,
  },
  shortcutChipActive: {
    backgroundColor: "#38bdf8",
    borderColor: "#38bdf8",
  },
  shortcutText: {
    color: "#e2e8f0",
    fontSize: 12,
    fontWeight: "600",
  },
  shortcutTextActive: {
    color: "#0f172a",
    fontWeight: "700",
  },
  modalBtnRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: 16,
    gap: 10,
  },
  cancelModalBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: "#1e293b",
  },
  cancelModalText: {
    color: "#cbd5e1",
    fontWeight: "600",
  },
  sendLinkBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: "#2563eb",
  },
  sendLinkText: {
    color: "#fff",
    fontWeight: "700",
  },
});
