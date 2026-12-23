import React from "react";
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Clipboard from "@react-native-clipboard/clipboard";
import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";

export const getCopyableMessageText = (item) => {
  if (!item || typeof item !== "object") return "";
  const isAudio = item.type === "audio" || Boolean(item.audioUrl);
  const isLink = item.type === "link" || Boolean(item.url);

  if (isLink && item.url) {
    const label = String(item.linkLabel || "").trim();
    return label ? `${label}\n${item.url}` : String(item.url).trim();
  }

  const rawText = String(item.text || "").trim();
  if (!rawText || rawText === "📷 Image" || (isAudio && rawText === "🎤 Voice Message")) {
    return "";
  }
  return rawText;
};

export const copyChatMessageToClipboard = (item) => {
  const copyText = getCopyableMessageText(item);
  if (!copyText) {
    Alert.alert("Notice", "No text or link to copy from this message.");
    return false;
  }
  Clipboard.setString(copyText);
  Alert.alert("Copied", "Message copied to clipboard!");
  return true;
};

export const buildReplyPayload = (item, otherPartyLabel = "User") => {
  if (!item || !item.id) return null;
  const isImage = item.type === "image" || Boolean(item.imageUrl);
  const isAudio = item.type === "audio" || Boolean(item.audioUrl);
  const isLink = item.type === "link" || Boolean(item.url);

  let preview = String(item.text || "").trim();
  if (!preview) {
    if (isImage) preview = "📷 Photo";
    else if (isAudio) preview = "🎤 Voice Note";
    else if (isLink) preview = item.linkLabel || item.url || "🔗 Link";
  }

  return {
    id: String(item.id),
    sender: item.sender === "admin" ? "admin" : "user",
    senderLabel: item.sender === "admin" ? "Support Admin" : String(otherPartyLabel || "User"),
    text: preview.slice(0, 120),
    type: String(item.type || "text"),
  };
};

export const buildDeletedMetadataUpdate = (remainingMessages = []) => {
  if (!Array.isArray(remainingMessages) || remainingMessages.length === 0) {
    return {
      lastMessage: "",
      lastTimestamp: Date.now(),
      unreadByAdmin: false,
      unreadByUser: false,
    };
  }
  const latest = remainingMessages[remainingMessages.length - 1];
  const isImage = latest.type === "image" || Boolean(latest.imageUrl);
  const isAudio = latest.type === "audio" || Boolean(latest.audioUrl);
  const summary = isImage
    ? "📷 Image"
    : isAudio
    ? "🎤 Voice Message"
    : String(latest.text || latest.url || "");
  return {
    lastMessage: summary,
    lastTimestamp: Number(latest.timestamp || Date.now()),
  };
};

export function ReplyQuoteBlock({ replyTo, isOwnMessage, viewerRole = "user", onPress }) {
  if (!replyTo || !replyTo.text) return null;

  const isReplyingToSelf =
    (viewerRole === "user" && replyTo.sender === "user") ||
    (viewerRole === "admin" && replyTo.sender === "admin");
  const senderLabel = isReplyingToSelf
    ? "You"
    : replyTo.sender === "admin"
    ? "Support Admin"
    : replyTo.senderLabel || "User";

  return (
    <TouchableOpacity
      activeOpacity={onPress ? 0.75 : 1}
      onPress={onPress}
      disabled={!onPress}
      style={[
        styles.quoteBox,
        isOwnMessage ? styles.quoteBoxOwn : styles.quoteBoxOther,
      ]}
    >
      <Text style={styles.quoteSender} numberOfLines={1}>
        {senderLabel}
      </Text>
      <Text style={styles.quoteText} numberOfLines={2}>
        {replyTo.text}
      </Text>
    </TouchableOpacity>
  );
}

export function ReplyInputBanner({ replyTo, viewerRole = "user", onCancel }) {
  if (!replyTo) return null;
  const isReplyingToSelf =
    (viewerRole === "user" && replyTo.sender === "user") ||
    (viewerRole === "admin" && replyTo.sender === "admin");
  const label = isReplyingToSelf
    ? "You"
    : replyTo.sender === "admin"
    ? "Support Admin"
    : replyTo.senderLabel || "User";

  return (
    <View style={styles.replyBanner}>
      <MaterialCommunityIcons name="reply" size={18} color="#38bdf8" style={{ marginRight: 8 }} />
      <View style={styles.replyBannerBody}>
        <Text style={styles.replyBannerTitle} numberOfLines={1}>
          Replying to {label}
        </Text>
        <Text style={styles.replyBannerPreview} numberOfLines={1}>
          {replyTo.text}
        </Text>
      </View>
      <TouchableOpacity onPress={onCancel} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
        <MaterialCommunityIcons name="close" size={18} color="#94a3b8" />
      </TouchableOpacity>
    </View>
  );
}

export function ChatMessageActionsModal({
  visible,
  item,
  viewerRole = "user",
  canEdit = false,
  onClose,
  onReply,
  onCopy,
  onEdit,
  onDelete,
}) {
  if (!visible || !item) return null;

  const copyText = getCopyableMessageText(item);
  const showCopy = Boolean(copyText);
  const showEdit = Boolean(canEdit && onEdit);
  const canDelete = Boolean(onDelete);
  const isReplyLast = !showCopy && !showEdit && !canDelete;
  const isCopyLast = showCopy && !showEdit && !canDelete;
  const isEditLast = showEdit && !canDelete;
  const senderLabel =
    item.sender === viewerRole
      ? "You"
      : item.sender === "admin"
      ? "Support Admin"
      : "User";
  const previewText =
    copyText ||
    (item.imageUrl ? "📷 Image message" : item.audioUrl ? "🎤 Voice message" : "Message");

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheetCard}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>Message Options</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <MaterialCommunityIcons name="close" size={20} color="#94a3b8" />
            </TouchableOpacity>
          </View>

          <View style={styles.sheetPreviewBox}>
            <Text style={styles.sheetPreviewSender}>{senderLabel}</Text>
            <Text style={styles.sheetPreviewText} numberOfLines={3}>
              {previewText}
            </Text>
          </View>

          <TouchableOpacity
            style={[styles.optionRow, isReplyLast && styles.optionRowLast]}
            activeOpacity={0.8}
            onPress={() => {
              onClose();
              onReply?.(item);
            }}
          >
            <View style={[styles.optionIconWrap, { backgroundColor: "rgba(56,189,248,0.16)" }]}>
              <MaterialCommunityIcons name="reply" size={20} color="#38bdf8" />
            </View>
            <Text style={styles.optionLabel}>Reply</Text>
          </TouchableOpacity>

          {showCopy ? (
            <TouchableOpacity
              style={[styles.optionRow, isCopyLast && styles.optionRowLast]}
              activeOpacity={0.8}
              onPress={() => {
                onClose();
                if (onCopy) onCopy(item);
                else copyChatMessageToClipboard(item);
              }}
            >
              <View style={[styles.optionIconWrap, { backgroundColor: "rgba(34,197,94,0.16)" }]}>
                <MaterialCommunityIcons name="content-copy" size={20} color="#4ade80" />
              </View>
              <Text style={styles.optionLabel}>Copy</Text>
            </TouchableOpacity>
          ) : null}

          {showEdit ? (
            <TouchableOpacity
              style={[styles.optionRow, isEditLast && styles.optionRowLast]}
              activeOpacity={0.8}
              onPress={() => {
                onClose();
                onEdit(item);
              }}
            >
              <View style={[styles.optionIconWrap, { backgroundColor: "rgba(245,158,11,0.16)" }]}>
                <MaterialCommunityIcons name="pencil-outline" size={20} color="#fbbf24" />
              </View>
              <Text style={styles.optionLabel}>Edit Message</Text>
            </TouchableOpacity>
          ) : null}

          {canDelete ? (
            <TouchableOpacity
              style={[styles.optionRow, styles.optionRowLast]}
              activeOpacity={0.8}
              onPress={() => {
                onClose();
                onDelete(item);
              }}
            >
              <View style={[styles.optionIconWrap, { backgroundColor: "rgba(239,68,68,0.16)" }]}>
                <MaterialCommunityIcons name="trash-can-outline" size={20} color="#f87171" />
              </View>
              <Text style={[styles.optionLabel, { color: "#f87171" }]}>Delete</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  quoteBox: {
    borderLeftWidth: 3,
    borderLeftColor: "#38bdf8",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginBottom: 6,
  },
  quoteBoxOwn: {
    backgroundColor: "rgba(15, 23, 42, 0.35)",
  },
  quoteBoxOther: {
    backgroundColor: "rgba(15, 23, 42, 0.45)",
  },
  quoteSender: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "800",
    marginBottom: 2,
  },
  quoteText: {
    color: "rgba(241, 245, 249, 0.85)",
    fontSize: 12,
    lineHeight: 16,
  },
  replyBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0f172a",
    borderTopWidth: 1,
    borderTopColor: "#38bdf8",
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  replyBannerBody: {
    flex: 1,
    marginRight: 8,
  },
  replyBannerTitle: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "800",
  },
  replyBannerPreview: {
    color: "#cbd5e1",
    fontSize: 12,
    marginTop: 1,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.78)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  sheetCard: {
    width: "100%",
    maxWidth: 340,
    backgroundColor: "#0f172a",
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#1e293b",
    padding: 16,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  sheetTitle: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "800",
  },
  sheetPreviewBox: {
    backgroundColor: "#111827",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#1e293b",
    padding: 10,
    marginBottom: 12,
  },
  sheetPreviewSender: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
    marginBottom: 3,
  },
  sheetPreviewText: {
    color: "#cbd5e1",
    fontSize: 13,
    lineHeight: 18,
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#1e293b",
  },
  optionRowLast: {
    borderBottomWidth: 0,
  },
  optionIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  optionLabel: {
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "700",
  },
});
