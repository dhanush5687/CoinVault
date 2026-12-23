import React from "react";
import { Alert, TouchableOpacity } from "react-native";
import ReactTestRenderer from "react-test-renderer";
import Clipboard from "@react-native-clipboard/clipboard";
import {
  ChatMessageActionsModal,
  ReplyInputBanner,
  ReplyQuoteBlock,
  buildDeletedMetadataUpdate,
  buildReplyPayload,
  copyChatMessageToClipboard,
  getCopyableMessageText,
} from "../src/components/ChatMessageWidgets";

jest.mock("@react-native-clipboard/clipboard", () => ({
  setString: jest.fn(),
  getString: jest.fn(async () => ""),
}));

describe("ChatMessageWidgets (Reply, Copy & Delete)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("getCopyableMessageText & copyChatMessageToClipboard copy text and hyperlinks cleanly", () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});

    expect(getCopyableMessageText({ type: "text", text: "Hello user!" })).toBe("Hello user!");
    expect(
      getCopyableMessageText({ type: "link", url: "https://facevault.app", linkLabel: "Open App" })
    ).toBe("Open App\nhttps://facevault.app");
    expect(getCopyableMessageText({ type: "image", text: "📷 Image", imageUrl: "data:..." })).toBe("");
    expect(getCopyableMessageText({ type: "audio", text: "🎤 Voice Message", audioUrl: "data:..." })).toBe("");

    const ok = copyChatMessageToClipboard({ type: "text", text: "Copy me" });
    expect(ok).toBe(true);
    expect(Clipboard.setString).toHaveBeenCalledWith("Copy me");
    expect(alertSpy).toHaveBeenCalledWith("Copied", "Message copied to clipboard!");

    const empty = copyChatMessageToClipboard({ type: "image", text: "📷 Image" });
    expect(empty).toBe(false);

    alertSpy.mockRestore();
  });

  test("buildReplyPayload and buildDeletedMetadataUpdate format metadata cleanly", () => {
    const quote = buildReplyPayload(
      { id: "m1", sender: "admin", text: "Your payout is approved!", type: "text" },
      "Alice"
    );
    expect(quote).toEqual({
      id: "m1",
      sender: "admin",
      senderLabel: "Support Admin",
      text: "Your payout is approved!",
      type: "text",
    });

    expect(buildDeletedMetadataUpdate([])).toMatchObject({ lastMessage: "" });
    expect(
      buildDeletedMetadataUpdate([{ id: "m0", text: "Earlier", timestamp: 12345 }])
    ).toEqual({
      lastMessage: "Earlier",
      lastTimestamp: 12345,
    });
  });

  test("ChatMessageActionsModal invokes Reply, Copy, Edit (when enabled), and Delete callbacks", async () => {
    const onClose = jest.fn();
    const onReply = jest.fn();
    const onCopy = jest.fn();
    const onEdit = jest.fn();
    const onDelete = jest.fn();

    const sampleItem = {
      id: "msg-1",
      sender: "admin",
      text: "Tap and hold test message",
      type: "text",
      timestamp: Date.now(),
    };

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <ChatMessageActionsModal
          visible={true}
          item={sampleItem}
          viewerRole="admin"
          canEdit={true}
          onClose={onClose}
          onReply={onReply}
          onCopy={onCopy}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      );
    });

    const buttons = renderer.root.findAllByType(TouchableOpacity);
    // buttons: [close X, Reply, Copy, Edit, Delete]
    expect(buttons.length).toBe(5);

    await ReactTestRenderer.act(async () => {
      buttons[1].props.onPress();
      buttons[2].props.onPress();
      buttons[3].props.onPress();
      buttons[4].props.onPress();
    });

    expect(onReply).toHaveBeenCalledWith(sampleItem);
    expect(onCopy).toHaveBeenCalledWith(sampleItem);
    expect(onEdit).toHaveBeenCalledWith(sampleItem);
    expect(onDelete).toHaveBeenCalledWith(sampleItem);

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });

  test("ReplyQuoteBlock and ReplyInputBanner render & handle cancel cleanly", async () => {
    const onCancel = jest.fn();
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <>
          <ReplyQuoteBlock
            replyTo={{ id: "m1", sender: "admin", text: "Quoted reply", senderLabel: "Support Admin" }}
            isOwnMessage={true}
            viewerRole="user"
          />
          <ReplyInputBanner
            replyTo={{ id: "m1", sender: "admin", text: "Quoted reply", senderLabel: "Support Admin" }}
            viewerRole="user"
            onCancel={onCancel}
          />
        </>
      );
    });

    const buttons = renderer.root.findAllByType(TouchableOpacity);
    await ReactTestRenderer.act(async () => {
      buttons[buttons.length - 1].props.onPress();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });
});
