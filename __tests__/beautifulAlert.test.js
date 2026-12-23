import React from "react";
import { Alert, Text, TouchableOpacity } from "react-native";
import ReactTestRenderer from "react-test-renderer";
import BeautifulAlertHost, {
  classifyAlertTheme,
  normalizeAlertPayload,
} from "../src/components/BeautifulAlert";

describe("BeautifulAlert global dark-glass alert modal", () => {
  test("classifyAlertTheme chooses themed icons & accents automatically", () => {
    expect(classifyAlertTheme("Coins Credited! 🎉", "+50 coins added to your wallet.").key).toBe("coins");
    expect(classifyAlertTheme("Success", "User unblocked cleanly.").key).toBe("success");
    expect(classifyAlertTheme("Error", "Operation failed due to network.").key).toBe("error");
    expect(classifyAlertTheme("Install Tracking", "Keep the app installed for 7 days.").key).toBe("warning");
    expect(
      classifyAlertTheme("Exit App", "Are you sure you want to exit FaceVault?", [
        { text: "Cancel", style: "cancel" },
        { text: "Exit", onPress: jest.fn() },
      ]).key
    ).toBe("error");
    expect(
      classifyAlertTheme("Proceed", "Continue to next screen?", [
        { text: "Cancel", style: "cancel" },
        { text: "Yes", onPress: jest.fn() },
      ]).key
    ).toBe("confirm");
    expect(classifyAlertTheme("F.A.Q", "Answer details").key).toBe("info");
  });

  test("normalizeAlertPayload supplies safe fallback OK button & trims strings", () => {
    const p = normalizeAlertPayload("  Saved  ", "  Settings updated  ");
    expect(p.title).toBe("Saved");
    expect(p.message).toBe("Settings updated");
    expect(p.buttons).toEqual([{ text: "OK", style: "default", onPress: undefined }]);
  });

  test("BeautifulAlertHost intercepts Alert.alert, renders custom modal UI, runs button callback & queues alerts", async () => {
    const onConfirm = jest.fn();
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<BeautifulAlertHost />);
    });

    await ReactTestRenderer.act(async () => {
      Alert.alert("Coins Credited! 🎉", "+50 coins added to your wallet.", [
        { text: "Later", style: "cancel" },
        { text: "View Wallet", onPress: onConfirm },
      ]);
      Alert.alert("Second Queued", "Queued alert message");
    });

    const texts = renderer.root.findAllByType(Text).map((n) => n.props.children);
    expect(texts).toContain("Coins Credited! 🎉");
    expect(texts).toContain("+50 coins added to your wallet.");

    const actionButtons = renderer.root.findAllByType(TouchableOpacity);
    expect(actionButtons.length).toBe(2);

    await ReactTestRenderer.act(async () => {
      actionButtons[1].props.onPress();
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);

    // Second queued alert now appears automatically
    const nextTexts = renderer.root.findAllByType(Text).map((n) => n.props.children);
    expect(nextTexts).toContain("Second Queued");

    const okBtn = renderer.root.findAllByType(TouchableOpacity)[0];
    await ReactTestRenderer.act(async () => {
      okBtn.props.onPress();
    });

    expect(renderer.root.findAllByType(Text)).toHaveLength(0);

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });
});
