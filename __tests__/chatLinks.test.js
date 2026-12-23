import React from 'react';
import { Alert, Linking, Text, TouchableOpacity } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import {
  buildChatLinkMessagePayload,
  buildEditedChatMessagePatch,
  normalizeChatUrl,
  openChatLink,
  parseTextWithLinks,
  resolveInAppRoute,
} from '../src/utils/chatLinks';
import { ChatLinkCard, LinkedChatText } from '../src/components/ChatLinkComponents';

describe('chatLinks utilities & UI', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('normalizeChatUrl supports websites, external app links, and internal app deep links while blocking unsafe schemes', () => {
    expect(normalizeChatUrl('https://coinvault.example.com/promo')).toBe('https://coinvault.example.com/promo');
    expect(normalizeChatUrl('www.google.com')).toBe('https://www.google.com');
    expect(normalizeChatUrl('t.me/Coinvault_sbot')).toBe('https://t.me/Coinvault_sbot');
    expect(normalizeChatUrl('https://example.com/offer.')).toBe('https://example.com/offer');
    expect(normalizeChatUrl('tg://resolve?domain=Coinvault_sbot')).toBe('tg://resolve?domain=Coinvault_sbot');
    expect(normalizeChatUrl('market://details?id=com.facevaultapp')).toBe('market://details?id=com.facevaultapp');
    expect(normalizeChatUrl('coinvault://wallet')).toBe('coinvault://wallet');

    expect(normalizeChatUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeChatUrl('file:///etc/passwd')).toBeNull();
    expect(normalizeChatUrl('data:text/html,hi')).toBeNull();
    expect(normalizeChatUrl('hello world')).toBeNull();
  });

  test('parseTextWithLinks splits inline websites and in-app links cleanly', () => {
    const segs = parseTextWithLinks(
      'Open https://example.com/help or go to coinvault://watch (email: support@example.com).'
    );
    const links = segs.filter((s) => Boolean(s.url));
    expect(links).toEqual([
      { text: 'https://example.com/help', url: 'https://example.com/help', isInApp: false },
      { text: 'coinvault://watch', url: 'coinvault://watch', isInApp: true },
    ]);
  });

  test('openChatLink navigates internally for app shortcuts and calls Linking.openURL for websites/apps', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const navigation = { navigate: jest.fn() };

    const appRes = await openChatLink('coinvault://wallet', navigation);
    expect(appRes).toEqual({ ok: true, kind: 'app', route: 'MainTabs' });
    expect(navigation.navigate).toHaveBeenCalledWith('MainTabs', { screen: 'Wallet' });

    const watchRes = await openChatLink('coinvault://watch', navigation);
    expect(watchRes).toEqual({ ok: true, kind: 'app', route: 'Watch' });
    expect(navigation.navigate).toHaveBeenCalledWith('Watch');

    const webRes = await openChatLink('www.youtube.com/watch?v=123', navigation);
    expect(webRes).toEqual({ ok: true, kind: 'external', url: 'https://www.youtube.com/watch?v=123' });
    expect(openUrlSpy).toHaveBeenCalledWith('https://www.youtube.com/watch?v=123');
  });

  test('buildChatLinkMessagePayload formats link message with fallback text <= 2000 chars', () => {
    const payload = buildChatLinkMessagePayload({
      url: 'coinvault://quiz',
      linkLabel: 'Open Quiz',
    });
    expect(payload).toEqual({
      url: 'coinvault://quiz',
      linkLabel: 'Open Quiz',
      text: '🔗 Open Quiz\ncoinvault://quiz',
      summary: '🔗 Open Quiz - coinvault://quiz',
    });
  });

  test('LinkedChatText and ChatLinkCard trigger links on press', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const navigation = { navigate: jest.fn() };
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <>
          <LinkedChatText text="Check https://example.org now" navigation={navigation} />
          <ChatLinkCard url="coinvault://spin" label="Spin & Win" isOwn={false} navigation={navigation} />
        </>
      );
    });

    const linkTextNode = renderer.root
      .findAllByType(Text)
      .find((t) => typeof t.props.onPress === 'function' && t.props.children === 'https://example.org');
    expect(linkTextNode).toBeTruthy();

    await ReactTestRenderer.act(async () => {
      linkTextNode.props.onPress();
    });
    expect(openUrlSpy).toHaveBeenCalledWith('https://example.org');

    const cardButton = renderer.root.findByType(TouchableOpacity);
    await ReactTestRenderer.act(async () => {
      cardButton.props.onPress();
    });
    expect(navigation.navigate).toHaveBeenCalledWith('SpinWheel');
    expect(resolveInAppRoute('coinvault://spin')?.route).toBe('SpinWheel');

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });

  test('buildEditedChatMessagePatch updates admin text and link messages and rejects non-admin or empty edits', () => {
    const adminText = { id: 'm1', sender: 'admin', type: 'text', text: 'Old text' };
    expect(buildEditedChatMessagePatch(adminText, '  Updated reply  ', 1700000000)).toEqual({
      text: 'Updated reply',
      edited: true,
      editedAt: 1700000000,
      summary: 'Updated reply',
    });
    expect(buildEditedChatMessagePatch(adminText, '   ', 1700000000)).toBeNull();

    const adminLink = { id: 'm2', sender: 'admin', type: 'link', url: 'https://old.com', linkLabel: 'Old' };
    expect(
      buildEditedChatMessagePatch(adminLink, { url: 'www.newsite.com', linkLabel: 'New Site' }, 1700000001)
    ).toEqual({
      url: 'https://www.newsite.com',
      linkLabel: 'New Site',
      text: '🔗 New Site\nhttps://www.newsite.com',
      edited: true,
      editedAt: 1700000001,
      summary: '🔗 New Site - https://www.newsite.com',
    });

    const userMsg = { id: 'm3', sender: 'user', type: 'text', text: 'User msg' };
    expect(buildEditedChatMessagePatch(userMsg, 'Tampered', 1700000002)).toBeNull();
  });

  test('ChatScreen source does not include ShareLinkModal or user link-variant compose button', () => {
    const fs = require('fs');
    const path = require('path');
    const userChatSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/screens/ChatScreen.jsx'),
      'utf8'
    );
    expect(userChatSrc).not.toContain('ShareLinkModal');
    expect(userChatSrc).not.toContain('link-variant');
    expect(userChatSrc).toContain('isAdminLink');
  });
});
