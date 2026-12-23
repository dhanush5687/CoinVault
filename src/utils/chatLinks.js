import { Alert, Linking } from "react-native";

export const APP_SHORTCUTS = [
  { key: "home", label: "Home", url: "coinvault://home", route: "MainTabs", params: { screen: "Home" }, icon: "home-outline" },
  { key: "watch", label: "Watch & Earn", url: "coinvault://watch", route: "Watch", icon: "play-circle-outline" },
  { key: "quiz", label: "Quiz", url: "coinvault://quiz", route: "Quiz", icon: "brain" },
  { key: "games", label: "Play Games", url: "coinvault://games", route: "PlayGames", icon: "gamepad-variant-outline" },
  { key: "spin", label: "Spin Wheel", url: "coinvault://spin", route: "SpinWheel", icon: "dharmachakra" },
  { key: "wallet", label: "Wallet", url: "coinvault://wallet", route: "MainTabs", params: { screen: "Wallet" }, icon: "wallet-outline" },
  { key: "profile", label: "Profile", url: "coinvault://profile", route: "MainTabs", params: { screen: "Profile" }, icon: "account-outline" },
];

const BLOCKED_SCHEME_RE = /^(javascript|data|file|content|blob|vbscript):/i;
const ALLOWED_SCHEME_RE = /^(https?|mailto|tel|tg|whatsapp|market|vnd\.youtube|instagram|coinvault|facevault):/i;
const BARE_URL_START_RE = /^(www\.|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/|\?|#|$)/i;

// Matches explicit scheme links, www links, and bare domain links (avoiding email addresses or numbers)
const INLINE_URL_RE =
  /((?:https?:\/\/|coinvault:\/\/|facevault:\/\/|tg:\/\/|whatsapp:\/\/|market:\/\/|vnd\.youtube:\/\/|instagram:\/\/|mailto:|tel:)[^\s<>"']+|(?<![@\w.-])(?:www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|in|io|co|app|me|ly|tv|gg|xyz|ai|dev|info|biz))(?:\/[^\s<>"']*)?)/gi;

const stripTrailingPunctuation = (raw) => {
  let s = String(raw || "").trim();
  while (s.length > 0 && /[.,!?;:)'"\]]$/.test(s)) {
    // Preserve balanced closing parenthesis in URLs (e.g. Wikipedia links)
    if (s.endsWith(")")) {
      const opens = (s.match(/\(/g) || []).length;
      const closes = (s.match(/\)/g) || []).length;
      if (closes <= opens) break;
    }
    s = s.slice(0, -1);
  }
  return s;
};

/**
 * Normalizes a pasted or inline link string to a safe, openable URI.
 * Returns null for empty, malformed, or unsafe URI schemes.
 */
export const normalizeChatUrl = (rawUrl) => {
  const cleaned = stripTrailingPunctuation(rawUrl);
  if (!cleaned) return null;
  if (BLOCKED_SCHEME_RE.test(cleaned)) return null;

  if (ALLOWED_SCHEME_RE.test(cleaned)) {
    // Ensure bare mailto:/tel: has a target
    if (/^mailto:$/i.test(cleaned) || /^tel:$/i.test(cleaned)) return null;
    return cleaned;
  }

  // Reject any unknown scheme like custom-bad:... unless it clearly looks like host:port
  const schemeMatch = cleaned.match(/^([a-z][a-z0-9+.-]*):/i);
  if (schemeMatch && !/^https?$/i.test(schemeMatch[1])) {
    return null;
  }

  if (BARE_URL_START_RE.test(cleaned) && cleaned.includes(".")) {
    return `https://${cleaned}`;
  }

  return null;
};

/**
 * Resolves internal `coinvault://` or `facevault://` deep links to stack routes.
 */
export const resolveInAppRoute = (rawUrl) => {
  const normalized = normalizeChatUrl(rawUrl);
  if (!normalized) return null;
  const match = normalized.match(/^(?:coinvault|facevault):\/\/([a-z0-9_-]+)/i);
  if (!match) return null;

  const target = match[1].toLowerCase();
  const aliasMap = {
    home: APP_SHORTCUTS[0],
    watch: APP_SHORTCUTS[1],
    quiz: APP_SHORTCUTS[2],
    games: APP_SHORTCUTS[3],
    playgames: APP_SHORTCUTS[3],
    spin: APP_SHORTCUTS[4],
    spinwheel: APP_SHORTCUTS[4],
    wallet: APP_SHORTCUTS[5],
    profile: APP_SHORTCUTS[6],
  };

  return aliasMap[target] || APP_SHORTCUTS[0];
};

/**
 * Splits chat message text into plain text and clickable URL segments.
 */
export const parseTextWithLinks = (text) => {
  const raw = typeof text === "string" ? text : String(text || "");
  if (!raw) return [];

  const segments = [];
  let lastIndex = 0;
  INLINE_URL_RE.lastIndex = 0;

  let match;
  while ((match = INLINE_URL_RE.exec(raw)) !== null) {
    const start = match.index;
    const rawMatched = match[0];
    const normalized = normalizeChatUrl(rawMatched);

    if (!normalized) continue;

    // Trim trailing punctuation from visible link text back into following plain text
    const trimmedMatched = stripTrailingPunctuation(rawMatched);
    const end = start + trimmedMatched.length;

    if (start > lastIndex) {
      segments.push({ text: raw.slice(lastIndex, start) });
    }
    segments.push({
      text: trimmedMatched,
      url: normalized,
      isInApp: Boolean(resolveInAppRoute(normalized)),
    });
    lastIndex = end;
    INLINE_URL_RE.lastIndex = end;
  }

  if (lastIndex < raw.length) {
    segments.push({ text: raw.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ text: raw }];
};

/**
 * Opens an in-app screen shortcut (`coinvault://...`) or an external app/website URL.
 */
export const openChatLink = async (rawUrl, navigation) => {
  const normalized = normalizeChatUrl(rawUrl);
  if (!normalized) {
    Alert.alert("Invalid Link", "This link format cannot be opened.");
    return { ok: false, reason: "invalid_url" };
  }

  const inApp = resolveInAppRoute(normalized);
  if (inApp) {
    if (navigation && typeof navigation.navigate === "function") {
      if (inApp.params) {
        navigation.navigate(inApp.route, inApp.params);
      } else {
        navigation.navigate(inApp.route);
      }
      return { ok: true, kind: "app", route: inApp.route };
    }
    Alert.alert("Navigation Unavailable", "Unable to open this app screen right now.");
    return { ok: false, reason: "no_navigation" };
  }

  try {
    await Linking.openURL(normalized);
    return { ok: true, kind: "external", url: normalized };
  } catch (err) {
    Alert.alert(
      "Cannot Open Link",
      `No app or browser could open:\n${normalized}`
    );
    return { ok: false, reason: err?.message || "open_failed" };
  }
};

/**
 * Builds normalized link fields + RTDB-compliant `text` fallback for `type === "link"` messages.
 */
export const buildChatLinkMessagePayload = (content) => {
  const linkUrl = typeof content === "string" ? content.trim() : String(content?.url || "").trim();
  const linkLabel = typeof content === "object" ? String(content?.linkLabel || "").trim() : "";
  const normalizedUrl = normalizeChatUrl(linkUrl) || linkUrl;
  if (!normalizedUrl) return null;

  const text = (linkLabel ? `🔗 ${linkLabel}\n${normalizedUrl}` : `🔗 ${normalizedUrl}`).slice(0, 2000);
  const summary = text.replace(/\n/g, " - ");
  return {
    url: normalizedUrl,
    ...(linkLabel ? { linkLabel } : {}),
    text,
    summary,
  };
};

/**
 * Builds an RTDB update patch when Admin edits a text, caption, or link message.
 */
export const buildEditedChatMessagePatch = (item, editedContent, nowMs = Date.now()) => {
  if (!item || typeof item !== "object" || item.sender !== "admin") return null;
  const isLink = item.type === "link" || Boolean(item.url);

  if (isLink) {
    const linkPayload = buildChatLinkMessagePayload(editedContent);
    if (!linkPayload) return null;
    return {
      url: linkPayload.url,
      linkLabel: linkPayload.linkLabel || null,
      text: linkPayload.text,
      edited: true,
      editedAt: nowMs,
      summary: linkPayload.summary,
    };
  }

  const trimmed = String(editedContent || "").trim().slice(0, 2000);
  if (!trimmed) return null;

  return {
    text: trimmed,
    edited: true,
    editedAt: nowMs,
    summary: trimmed,
  };
};
