import React from "react";
import { TouchableOpacity } from "react-native";
import ReactTestRenderer from "react-test-renderer";
import AsyncStorage from "@react-native-async-storage/async-storage";
import AdminUserActivityScreen from "../src/screens/AdminUserActivityScreen";
import {
  __resetUserActivityForTests,
  closeActivitySession,
  flushUserActivity,
  recordScreenView,
  recordUserActivity,
  setActivityUserId,
  startActivitySession,
} from "../src/services/userActivityService";

const mockMemStore = {};
const mockRemoteWrites = [];
const mockRemoteData = {
  activitySessions: {},
  activityLogs: {},
};

jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async (k) =>
    Object.prototype.hasOwnProperty.call(mockMemStore, k) ? mockMemStore[k] : null
  ),
  setItem: jest.fn(async (k, v) => {
    mockMemStore[k] = String(v);
  }),
  removeItem: jest.fn(async (k) => {
    delete mockMemStore[k];
  }),
  clear: jest.fn(async () => {
    Object.keys(mockMemStore).forEach((k) => delete mockMemStore[k]);
  }),
}));

jest.mock("../src/config/supabase", () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({
        data: { session: { user: { id: "user-activity-1" } } },
      })),
    },
  },
}));

jest.mock("@react-native-firebase/database", () => {
  const buildRef = (path) => ({
    path,
    once: jest.fn(async () => {
      if (path.endsWith("/activitySessions")) {
        return { exists: () => true, val: () => mockRemoteData.activitySessions };
      }
      if (path.endsWith("/activityLogs")) {
        return { exists: () => true, val: () => mockRemoteData.activityLogs };
      }
      return { exists: () => true, val: () => ({ screenTimeSeconds: 185, currentScreen: "Quiz" }) };
    }),
    on: jest.fn(() => {}),
    off: jest.fn(() => {}),
  });

  const dbFn = () => ({
    ref: buildRef,
  });

  return {
    __esModule: true,
    default: dbFn,
    getDatabase: () => ({}),
    ref: (_db, path) => buildRef(path),
    get: jest.fn(async (r) => {
      if (String(r?.path).endsWith("/deleted")) {
        return { exists: () => false, val: () => false };
      }
      return { exists: () => false, val: () => ({}) };
    }),
    set: jest.fn(async (r, val) => {
      mockRemoteWrites.push({ op: "set", path: r.path, val });
    }),
    update: jest.fn(async (r, val) => {
      mockRemoteWrites.push({ op: "update", path: r.path, val });
    }),
    remove: jest.fn(async () => {}),
  };
});

jest.mock("react-native-vector-icons/MaterialCommunityIcons", () => "MaterialCommunityIcons");

jest.mock("react-native-safe-area-context", () => {
  const { View } = require("react-native");
  return {
    SafeAreaView: ({ children, ...props }) => <View {...props}>{children}</View>,
  };
});

const flattenText = (node) => {
  if (!node) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (typeof node === "object") {
    if (node.children) return flattenText(node.children);
    if (node.props && node.props.children) return flattenText(node.props.children);
  }
  return "";
};

describe("userActivityService & AdminUserActivityScreen", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    mockRemoteWrites.length = 0;
    __resetUserActivityForTests();
  });

  test("records full app open -> screen navigation -> actions -> app close session lifecycle", async () => {
    setActivityUserId("user-activity-1");
    const sess = await startActivitySession({ reason: "app_open", entryScreen: "Home" });
    expect(sess.sessionId).toBeTruthy();
    expect(sess.status).toBe("active");

    await recordScreenView("Quiz");
    await recordUserActivity("QUIZ_ANSWER_CORRECT", "Quiz Answered Correctly", "+2 Coins", {
      screen: "Quiz",
    });
    await recordScreenView("Wallet");
    await recordUserActivity("WALLET_WITHDRAW_REQUEST", "Withdrawal Requested", "500 coins", {
      screen: "Wallet",
    });

    const closed = await closeActivitySession({ reason: "background" });
    expect(closed.status).toBe("closed");
    expect(closed.closeReason).toBe("background");
    expect(closed.events.map((e) => e.type)).toEqual([
      "APP_OPEN",
      "SCREEN_VIEW",
      "QUIZ_ANSWER_CORRECT",
      "SCREEN_VIEW",
      "WALLET_WITHDRAW_REQUEST",
      "APP_CLOSE",
    ]);
    expect(closed.screensVisited.map((s) => s.screen)).toEqual(["Home", "Quiz", "Wallet"]);

    const flushed = await flushUserActivity();
    expect(flushed).toBe(true);
    const sessionWrites = mockRemoteWrites.filter((w) =>
      String(w.path).includes(`/users/user-activity-1/activitySessions/${sess.sessionId}`)
    );
    expect(sessionWrites.length).toBeGreaterThan(0);
    const latestSessionWrite = sessionWrites[sessionWrites.length - 1];
    expect(latestSessionWrite.val.status).toBe("closed");
  });

  test("recovers unclosed session when app was force-closed before next launch", async () => {
    await AsyncStorage.setItem(
      "USER_ACTIVITY_ACTIVE_SESSION_V1",
      JSON.stringify({
        sessionId: "sess_crashed_1",
        uid: "user-activity-1",
        status: "active",
        openedAt: "2026-12-23T05:00:00.000Z",
        openedAtMs: 1798002000000,
        lastEventAt: "2026-12-23T05:02:00.000Z",
        lastEventAtMs: 1798002120000,
        entryScreen: "Home",
        lastScreen: "PlayGames",
        events: [{ id: "e1", type: "APP_OPEN", title: "App Opened", timestampMs: 1798002000000 }],
        eventCount: 1,
      })
    );

    await startActivitySession({ reason: "app_open", entryScreen: "Home" });
    await flushUserActivity();
    const recoveredWrite = mockRemoteWrites.find((w) =>
      String(w.path).includes("/users/user-activity-1/activitySessions/sess_crashed_1")
    );
    expect(recoveredWrite).toBeTruthy();
    expect(recoveredWrite.val.closeReason).toBe("process_closed");
    expect(recoveredWrite.val.durationSeconds).toBe(120);
  });

  test("AdminUserActivityScreen displays Open-to-Close sessions and Full Timeline view", async () => {
    mockRemoteData.activitySessions = {
      sess_1: {
        sessionId: "sess_1",
        status: "closed",
        closeReason: "background",
        openedAtMs: 1798002000000,
        closedAtMs: 1798002180000,
        durationSeconds: 180,
        entryScreen: "Home",
        lastScreen: "Quiz",
        screensVisited: [
          { screen: "Home", durationSeconds: 30 },
          { screen: "Quiz", durationSeconds: 150 },
        ],
        events: [
          {
            id: "ev1",
            type: "APP_OPEN",
            category: "lifecycle",
            title: "App Opened",
            details: "Entry screen: Home",
            screen: "Home",
            timestampMs: 1798002000000,
          },
          {
            id: "ev2",
            type: "APP_CLOSE",
            category: "lifecycle",
            title: "App Closed / Backgrounded",
            details: "Session duration: 180s",
            screen: "Quiz",
            timestampMs: 1798002180000,
          },
        ],
      },
    };
    mockRemoteData.activityLogs = {
      ev1: {
        id: "ev1",
        type: "APP_OPEN",
        category: "lifecycle",
        title: "App Opened",
        details: "Entry screen: Home",
        screen: "Home",
        timestampMs: 1798002000000,
      },
      ev2: {
        id: "ev2",
        type: "QUIZ_50_LOCKED",
        category: "earn",
        title: "Quiz Locked for 10 Minutes",
        details: "Completed 50 questions; locked for 10 minutes",
        screen: "Quiz",
        timestampMs: 1798002120000,
      },
    };

    const navigation = { goBack: jest.fn() };
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <AdminUserActivityScreen
          navigation={navigation}
          route={{ params: { user: { id: "user-activity-1", name: "User 8330" } } }}
        />
      );
    });

    const sessionsText = flattenText(renderer.toJSON());
    expect(sessionsText).toContain("User 8330 • Activity Log");
    expect(sessionsText).toContain("Sessions (Open → Close)");
    expect(sessionsText).toContain("Home (30s)");
    expect(sessionsText).toContain("Quiz (2m 30s)");
    expect(sessionsText).toContain("App Opened");
    expect(sessionsText).toContain("App Closed / Backgrounded");

    const timelineBtn = renderer.root
      .findAllByType(TouchableOpacity)
      .find((b) => flattenText(b.props.children).includes("Full Timeline"));
    await ReactTestRenderer.act(async () => {
      timelineBtn.props.onPress();
    });

    const timelineText = flattenText(renderer.toJSON());
    expect(timelineText).toContain("Quiz Locked for 10 Minutes");
    expect(timelineText).toContain("Completed 50 questions; locked for 10 minutes");
  });
});
