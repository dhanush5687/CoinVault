import React from "react";
import { TextInput, TouchableOpacity } from "react-native";
import ReactTestRenderer from "react-test-renderer";
import AsyncStorage from "@react-native-async-storage/async-storage";
import EncryptedStorage from "react-native-encrypted-storage";
import ChatScreen from "../src/screens/ChatScreen";
import { getChatUserId, subscribeToSupportChat } from "../src/services/chatService";
import { signOut } from "../src/services/supabaseService";

const mockAuthState = {
  session: null,
  profile: null,
  authListener: null,
  rtdbWrites: [],
  rtdbShouldFail: false,
};

const mockAsyncMap = {};
const mockEncMap = {};

jest.mock("@react-native-async-storage/async-storage", () => {
  const api = {
    getItem: jest.fn(async (k) => (k in mockAsyncMap ? mockAsyncMap[k] : null)),
    setItem: jest.fn(async (k, v) => {
      mockAsyncMap[k] = String(v);
    }),
    removeItem: jest.fn(async (k) => {
      delete mockAsyncMap[k];
    }),
    multiRemove: jest.fn(async (keys) => {
      keys.forEach((k) => delete mockAsyncMap[k]);
    }),
  };
  return { __esModule: true, default: api, ...api };
});

jest.mock("react-native-encrypted-storage", () => {
  const api = {
    getItem: jest.fn(async (k) => (k in mockEncMap ? mockEncMap[k] : null)),
    setItem: jest.fn(async (k, v) => {
      mockEncMap[k] = String(v);
    }),
    removeItem: jest.fn(async (k) => {
      delete mockEncMap[k];
    }),
  };
  return { __esModule: true, default: api, ...api };
});

jest.mock("../src/config/supabase", () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({ data: { session: mockAuthState.session }, error: null })),
      getUser: jest.fn(async () => ({ data: { user: mockAuthState.session?.user || null }, error: null })),
      signOut: jest.fn(async () => ({ error: null })),
      onAuthStateChange: jest.fn((cb) => {
        mockAuthState.authListener = cb;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      }),
    },
    from: jest.fn(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: jest.fn(async () => ({ data: mockAuthState.profile, error: null })),
        }),
      }),
    })),
  },
}));

jest.mock("@react-native-firebase/database", () => {
  const buildRef = (path) => ({
    path,
    on: jest.fn((_ev, cb) => {
      cb({ exists: () => false, val: () => null });
    }),
    off: jest.fn(() => {}),
    push: jest.fn(async (payload) => {
      if (mockAuthState.rtdbShouldFail) {
        throw new Error("Permission denied");
      }
      mockAuthState.rtdbWrites.push({ op: "push", path, payload });
      return { key: "msg-1" };
    }),
    update: jest.fn(async (payload) => {
      if (mockAuthState.rtdbShouldFail) {
        throw new Error("Permission denied");
      }
      mockAuthState.rtdbWrites.push({ op: "update", path, payload });
    }),
    once: jest.fn(async () => ({ exists: () => false, val: () => null })),
    set: jest.fn(async () => {}),
    remove: jest.fn(async () => {}),
  });

  const dbFn = () => ({ ref: buildRef });
  return {
    __esModule: true,
    default: dbFn,
    getDatabase: () => ({}),
    ref: (_db, path) => buildRef(path),
    onValue: jest.fn((_ref, cb) => {
      cb({ exists: () => false, val: () => null });
      return jest.fn();
    }),
    get: jest.fn(async () => ({ exists: () => false, val: () => null })),
    set: jest.fn(async () => {}),
    update: jest.fn(async () => {}),
    remove: jest.fn(async () => {}),
  };
});

jest.mock("../src/services/pushNotificationService", () => ({
  registerUserPushToken: jest.fn(async () => "fcm-token"),
  sendChatPushNotification: jest.fn(async () => {}),
  unregisterUserPushToken: jest.fn(async () => {}),
}));

jest.mock("../src/services/userActivityService", () => ({
  recordUserActivity: jest.fn(async () => {}),
  closeActivitySession: jest.fn(async () => {}),
  flushUserActivity: jest.fn(async () => {}),
  setActivityUserId: jest.fn(),
}));

jest.mock("../src/services/screenTimeService", () => ({
  flushScreenTime: jest.fn(async () => {}),
}));

jest.mock("../src/services/voiceService", () => ({
  startVoiceRecording: jest.fn(async () => ({ success: false })),
  stopVoiceRecording: jest.fn(async () => ({ success: false })),
  cancelVoiceRecording: jest.fn(async () => {}),
  playVoiceAudio: jest.fn(async () => ({ success: false })),
  stopVoiceAudio: jest.fn(async () => {}),
}));

jest.mock("react-native-vector-icons/MaterialCommunityIcons", () => "MaterialCommunityIcons");

jest.mock("react-native-safe-area-context", () => {
  const { View } = require("react-native");
  return {
    SafeAreaView: ({ children, ...props }) => <View {...props}>{children}</View>,
  };
});

describe("Chat Identity Isolation & No Message Leak", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockAsyncMap).forEach((k) => delete mockAsyncMap[k]);
    Object.keys(mockEncMap).forEach((k) => delete mockEncMap[k]);
    mockAuthState.session = null;
    mockAuthState.profile = null;
    mockAuthState.authListener = null;
    mockAuthState.rtdbWrites = [];
    mockAuthState.rtdbShouldFail = false;
    global.fetch = jest.fn();
  });

  test("getChatUserId never falls back to stale USER_PROFILE (nanil5687@gmail.com) or deviceId", async () => {
    await AsyncStorage.setItem(
      "USER_PROFILE",
      JSON.stringify({ id: "admin-stale-id", email: "nanil5687@gmail.com" })
    );

    expect(await getChatUserId()).toBeNull();

    mockAuthState.session = {
      access_token: "user-jwt",
      user: { id: "user-uuid-8330", email: "phone.919876548330@coinvault.com" },
    };
    expect(await getChatUserId()).toBe("user-uuid-8330");
  });

  test("signOut clears stale USER_PROFILE, USER_UID, and ADMIN_ACTIVE_SESSION", async () => {
    await AsyncStorage.setItem("USER_PROFILE", JSON.stringify({ email: "nanil5687@gmail.com" }));
    await AsyncStorage.setItem("USER_UID", "admin-stale-id");
    await EncryptedStorage.setItem(
      "ADMIN_ACTIVE_SESSION",
      JSON.stringify({ sessionId: "adm_1", phone: "9876543210" })
    );

    const res = await signOut();
    expect(res.success).toBe(true);
    expect(await AsyncStorage.getItem("USER_PROFILE")).toBeNull();
    expect(await AsyncStorage.getItem("USER_UID")).toBeNull();
    expect(await EncryptedStorage.getItem("ADMIN_ACTIVE_SESSION")).toBeNull();
  });

  test("ChatScreen sends user messages to active user UID only and falls back to Edge relay when RTDB blocks", async () => {
    mockAuthState.session = {
      access_token: "user-jwt-8330",
      user: {
        id: "user-uuid-8330",
        email: "phone.919876548330@coinvault.com",
        phone: "+919876548330",
        user_metadata: { display_name: "User 8330" },
      },
    };
    mockAuthState.profile = {
      display_name: "User 8330",
      mobile: "9876548330",
      email: "phone.919876548330@coinvault.com",
    };
    mockAuthState.rtdbShouldFail = true;
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ saved: true, sent: true, userId: "user-uuid-8330" }),
    });

    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<ChatScreen navigation={navigation} />);
    });

    const input = renderer.root.findByType(TextInput);
    await ReactTestRenderer.act(async () => {
      input.props.onChangeText("Hello admin from 8330");
    });

    const sendBtn = renderer.root.findByProps({ testID: "chat-send-button" });

    await ReactTestRenderer.act(async () => {
      sendBtn.props.onPress();
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [, reqInit] = global.fetch.mock.calls[0];
    const body = JSON.parse(reqInit.body);
    expect(body.action).toBe("send_user_chat_message");
    expect(body.userName).toBe("User 8330");
    expect(body.userName).not.toContain("nanil5687@gmail.com");
    expect(body.summary).toBe("Hello admin from 8330");
    expect(body.message.senderId).toBe("user-uuid-8330");
  });

  test("subscribeToSupportChat resets cleanly on SIGNED_OUT", async () => {
    mockAuthState.session = { user: { id: "user-1" } };
    const updates = [];
    const unsub = subscribeToSupportChat((val) => updates.push(val));

    await Promise.resolve();
    mockAuthState.authListener("SIGNED_OUT", null);
    expect(updates[updates.length - 1]).toMatchObject({ hasUnread: false, lastMessage: "" });
    unsub();
  });
});
