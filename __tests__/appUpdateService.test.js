import React from "react";
import ReactTestRenderer from "react-test-renderer";
import ForceUpdateModal from "../src/components/ForceUpdateModal";
import {
  compareVersions,
  evaluateAppVersionStatus,
  saveAppVersionConfig,
} from "../src/services/appUpdateService";

jest.mock("react-native-device-info", () => ({
  getVersion: jest.fn(() => "2.5"),
  getBuildNumber: jest.fn(() => "10"),
  getBundleId: jest.fn(() => "com.facevaultapp"),
}));

const mockOnceValue = jest.fn();
jest.mock("@react-native-firebase/database", () => {
  const fn = () => ({
    ref: () => ({
      once: mockOnceValue,
      on: jest.fn(() => {}),
      off: jest.fn(() => {}),
      update: jest.fn(async () => {}),
    }),
  });
  return fn;
});

jest.mock("../src/config/supabase", () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({
        data: { session: { access_token: "admin-jwt-token" } },
      })),
      onAuthStateChange: jest.fn(() => ({
        data: { subscription: { unsubscribe: jest.fn() } },
      })),
    },
  },
}));

jest.mock("../src/services/adminSessionService", () => ({
  getStoredAdminSession: jest.fn(async () => ({ sessionId: "sess-1", phone: "9876543210" })),
}));

jest.mock("../src/services/supabaseService", () => ({
  ensureAdminSupabaseSession: jest.fn(async () => ({ access_token: "admin-jwt-token" })),
}));

jest.mock("react-native-vector-icons/MaterialCommunityIcons", () => "MaterialCommunityIcons");

describe("appUpdateService & ForceUpdateModal", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn();
  });

  test("evaluateAppVersionStatus catches minRequiredVersion and forceUpdate accurately", () => {
    const installed = { version: "2.5", buildNumber: 10, bundleId: "com.facevaultapp" };

    expect(compareVersions("2.6", "2.5")).toBe(1);
    expect(compareVersions("2.5", "2.5")).toBe(0);

    // Up to date even when forceUpdate toggle is true
    const upToDate = evaluateAppVersionStatus(
      { latestVersion: "2.5", latestVersionCode: 10, minRequiredVersion: "2.5", minRequiredVersionCode: 10, forceUpdate: true },
      installed
    );
    expect(upToDate.isUpdateAvailable).toBe(false);
    expect(upToDate.isForceUpdate).toBe(false);

    // Bumping only minRequiredVersion (or minRequiredVersionCode) MUST trigger Force Update
    const minVerBump = evaluateAppVersionStatus(
      { latestVersion: "2.5", latestVersionCode: 10, minRequiredVersion: "2.6", minRequiredVersionCode: 10, forceUpdate: false },
      installed
    );
    expect(minVerBump.isUpdateAvailable).toBe(true);
    expect(minVerBump.isForceUpdate).toBe(true);
    expect(minVerBump.latestVersion).toBe("2.6");

    // Bumping latestVersionCode with forceUpdate: true triggers Force Update
    const codeBump = evaluateAppVersionStatus(
      { latestVersion: "2.5", latestVersionCode: 11, minRequiredVersion: "2.0", minRequiredVersionCode: 5, forceUpdate: true },
      installed
    );
    expect(codeBump.isUpdateAvailable).toBe(true);
    expect(codeBump.isForceUpdate).toBe(true);
  });

  test("saveAppVersionConfig publishes via Edge Function and triggers push broadcast when sendPush=true", async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ saved: true, pushedCount: 7, totalTokens: 8 }),
    });

    const res = await saveAppVersionConfig(
      {
        latestVersion: "2.6",
        latestVersionCode: 11,
        minRequiredVersion: "2.6",
        minRequiredVersionCode: 11,
        forceUpdate: true,
        title: "Update Required!",
        message: "Update now",
      },
      { sendPush: true }
    );

    expect(res.success).toBe(true);
    expect(res.pushedCount).toBe(7);
    expect(res.totalTokens).toBe(8);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [, reqInit] = global.fetch.mock.calls[0];
    const parsedBody = JSON.parse(reqInit.body);
    expect(parsedBody.action).toBe("publish_version_config");
    expect(parsedBody.sendPush).toBe(true);
    expect(parsedBody.config.forceUpdate).toBe(true);
  });

  test("ForceUpdateModal enforces force update on user routes and stays exempt on AdminPanel", async () => {
    mockOnceValue.mockResolvedValue({
      exists: () => true,
      val: () => ({
        latestVersion: "2.6",
        latestVersionCode: 11,
        minRequiredVersion: "2.6",
        minRequiredVersionCode: 11,
        forceUpdate: true,
        title: "Mandatory Update",
        message: "Please update CoinVault now.",
      }),
    });

    let userRenderer;
    await ReactTestRenderer.act(async () => {
      userRenderer = ReactTestRenderer.create(<ForceUpdateModal currentRoute="Home" />);
    });
    const userJson = JSON.stringify(userRenderer.toJSON());
    expect(userJson).toContain("Mandatory Update");
    expect(userJson).toContain("Update on Google Play");
    await ReactTestRenderer.act(async () => {
      userRenderer.unmount();
    });

    let adminRenderer;
    await ReactTestRenderer.act(async () => {
      adminRenderer = ReactTestRenderer.create(<ForceUpdateModal currentRoute="AdminPanel" />);
    });
    expect(adminRenderer.toJSON()).toBeNull();
    await ReactTestRenderer.act(async () => {
      adminRenderer.unmount();
    });
  });
});
