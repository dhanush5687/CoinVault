import React from "react";
import { TouchableOpacity } from "react-native";
import ReactTestRenderer from "react-test-renderer";
import Clipboard from "@react-native-clipboard/clipboard";
import AdminUserDetailScreen from "../src/screens/AdminUserDetailScreen";
import {
  classifyAdminTxSource,
  getUserNameColor,
  summarizeCoinSources,
} from "../src/utils/adminUserHelpers";

jest.mock("@react-native-clipboard/clipboard", () => ({
  setString: jest.fn(),
  getString: jest.fn(async () => ""),
}));

jest.mock("@react-native-firebase/database", () => {
  const fn = () => ({
    ref: () => ({
      once: jest.fn(async () => ({ exists: () => false, val: () => ({}) })),
      update: jest.fn(async () => {}),
      set: jest.fn(async () => {}),
      remove: jest.fn(async () => {}),
    }),
  });
  return fn;
});

jest.mock("../src/config/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: jest.fn(async () => ({ data: [], error: null })),
        }),
      }),
      delete: () => ({
        eq: jest.fn(async () => ({ error: null })),
      }),
    }),
  },
}));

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

describe("AdminUserDetailScreen & Admin User Helpers", () => {
  const sampleUser = {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Test User 8330",
    full_name: "Test User 8330",
    email: "user8330@example.com",
    mobile: "+919876548330",
    upi: "8330@upi",
    walletBalance: 145,
    activityTier: 0,
    activityLabel: "Active",
    activityColor: "#f472b6",
    isLoggedIn: true,
    createdAt: "2026-01-10T10:00:00.000Z",
    lastActive: Date.now() - 60000,
    lastLogin: Date.now() - 120000,
    lastLogout: null,
    loginCount: 5,
    logoutCount: 4,
    screenTimeSeconds: 3665,
    todayScreenTimeSeconds: 420,
    lastSessionSeconds: 180,
    currentScreen: "HomeScreen",
    isDeviceBlocked: true,
    phoneMultipleTryCount: 3,
    lastBlockedReason: "Tried 3 different numbers",
    lastAttemptMobile: "+919999999999",
    blockedUntilMs: Date.now() + 86400000,
    isDuplicate: true,
    duplicateReason: "Duplicate phone",
    duplicateOf: "00000000-0000-0000-0000-000000000000",
    deviceInfo: {
      ipAddress: "49.37.10.25",
      city: "Hyderabad",
      region: "Telangana",
      country: "IN",
      postal: "500001",
      networkType: "cellular",
      isp: "Reliance Jio Infocomm",
      latitude: "17.3850",
      longitude: "78.4867",
      model: "Pixel 8",
      brand: "Google",
      systemVersion: "14",
      carrier: "Jio 4G",
    },
    withdrawStats: {
      total: 2,
      paid: 1,
      pending: 1,
      totalPaidCoins: 100,
      totalPendingCoins: 50,
      multiUpiCount: 2,
    },
    coinStats: {
      watchCoins: 200,
      watchCount: 20,
      dailyBonusCoins: 25,
      dailyBonusCount: 5,
      quizCoins: 15,
      quizRewardCoins: 20,
      quizRewardCount: 10,
      quizPenaltyCoins: 5,
      quizPenaltyCount: 5,
      gameCoins: 40,
      gameCount: 4,
      adminCoins: 15,
      lastAdminEditAt: "2026-02-01T12:00:00.000Z",
      totalEarnedCoins: 295,
    },
    transactions: [
      {
        id: "tx-1",
        transaction_type: "Ad Reward",
        description: "Watched rewarded ad",
        amount: 10,
        balance_after: 145,
        created_at: "2026-02-01T12:30:00.000Z",
      },
    ],
    withdrawals: [
      {
        id: "w-1",
        coins: 100,
        rupees: 10,
        upi: "8330@upi",
        status: "Paid",
        utrId: "UTR123456",
        timestamp: 1738413000000,
      },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("helpers preserve status colors and summarize coin sources accurately", () => {
    expect(getUserNameColor({ isDuplicate: true })).toBe("#f97316");
    expect(getUserNameColor({ isDuplicate: false, activityTier: 0 })).toBe("#f472b6");
    expect(getUserNameColor({ isDuplicate: false, activityTier: 3 })).toBe("#ef4444");

    expect(classifyAdminTxSource({ transaction_type: "Play Game", amount: 10 }).key).toBe("game");
    const summary = summarizeCoinSources(sampleUser.transactions, 15, 145, 150);
    expect(summary.totalEarnedCoins).toBe(295);
    expect(summary.adminCoins).toBe(15);
  });

  test("AdminUserDetailScreen displays all user device, activity, fraud, coin & audit info and handles actions", async () => {
    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <AdminUserDetailScreen navigation={navigation} route={{ params: { user: sampleUser } }} />
      );
    });

    const textJoined = flattenText(renderer.toJSON());

    // Core Identity & Contact
    expect(textJoined).toContain("Test User 8330");
    expect(textJoined).toContain("+919876548330");
    expect(textJoined).toContain("8330@upi");
    expect(textJoined).toContain("11111111-1111-1111-1111-111111111111");

    // Device Info
    expect(textJoined).toContain("Device Info:");
    expect(textJoined).toContain("49.37.10.25");
    expect(textJoined).toContain("Hyderabad");
    expect(textJoined).toContain("Telangana");
    expect(textJoined).toContain("Mobile Tower");
    expect(textJoined).toContain("Reliance Jio Infocomm");
    expect(textJoined).toContain("17.3850, 78.4867");
    expect(textJoined).toContain("Pixel 8");
    expect(textJoined).toContain("Google");
    expect(textJoined).toContain("Jio 4G");

    // Activity Info
    expect(textJoined).toContain("Activity Info:");
    expect(textJoined).toContain("Logged In");
    expect(textJoined).toContain("Login Count:");
    expect(textJoined).toContain("Logout Count:");
    expect(textJoined).toContain("Screen Time:");
    expect(textJoined).toContain("Today Time:");
    expect(textJoined).toContain("HomeScreen");
    expect(textJoined).toContain("Blocked (3 tries)");
    expect(textJoined).toContain("Duplicate phone");
    expect(textJoined).toContain("Main Account ID:");

    // Fraud & Coin Earnings
    expect(textJoined).toContain("Fraud Check & Withdrawals");
    expect(textJoined).toContain("How He Got Coins");
    expect(textJoined).toContain("Watch Ads");
    expect(textJoined).toContain("Daily Spin");
    expect(textJoined).toContain("Quiz Net");
    expect(textJoined).toContain("Play Games (4 completed)");
    expect(textJoined).toContain("Admin Added Coins");
    expect(textJoined).toContain("View Full Audit (Watch Coins & Withdrawals)");

    // Action: Direct Message
    const dmBtn = renderer.root
      .findAllByType(TouchableOpacity)
      .find((b) => flattenText(b.props.children).includes("Direct Message"));
    await ReactTestRenderer.act(async () => {
      dmBtn.props.onPress();
    });
    expect(navigation.navigate).toHaveBeenCalledWith("AdminChat", {
      userId: sampleUser.id,
      userName: "Test User 8330",
    });

    // Action: Copy Mobile
    const copyBtns = renderer.root
      .findAllByType(TouchableOpacity)
      .filter((b) => flattenText(b.props.children) === "Copy");
    await ReactTestRenderer.act(async () => {
      copyBtns[0].props.onPress();
    });
    expect(Clipboard.setString).toHaveBeenCalledWith("+919876548330");

    // ISP / Tower details rendered completely
    expect(textJoined).toContain("ISP / Tower: Reliance Jio Infocomm");

    // Activity Info -> View Full Activity navigation
    expect(textJoined).toContain("View Full Activity (App Open → Close)");
    const activityBtn = renderer.root
      .findAllByType(TouchableOpacity)
      .find((b) => flattenText(b.props.children).includes("View Full Activity (App Open → Close)"));
    await ReactTestRenderer.act(async () => {
      activityBtn.props.onPress();
    });
    expect(navigation.navigate).toHaveBeenCalledWith("AdminUserActivity", { user: sampleUser });

    // Action: Open Full Audit Modal
    const auditBtn = renderer.root
      .findAllByType(TouchableOpacity)
      .find((b) => flattenText(b.props.children).includes("View Full Audit"));
    await ReactTestRenderer.act(async () => {
      auditBtn.props.onPress();
    });
    const afterAuditJson = flattenText(renderer.toJSON());
    expect(afterAuditJson).toContain("User Audit & Coin History");
    expect(afterAuditJson).toContain("Coins & Watch History");
    expect(afterAuditJson).toContain("Withdrawals (1)");
  });
});
