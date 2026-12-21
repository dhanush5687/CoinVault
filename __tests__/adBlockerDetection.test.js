import React from 'react';
import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import AdBlockerModal from '../src/components/AdBlockerModal';
import {
  checkAdBlockerStatus,
  isAdHostBlockError,
  reportAdHostNetworkError,
  resetAdBlockerDetectionStateForTests,
} from '../src/services/adBlockerDetectionService';

describe('adBlockerDetectionService & AdBlockerModal', () => {
  const originalFetch = global.fetch;
  const originalPlatformOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    resetAdBlockerDetectionStateForTests();
    Platform.OS = 'android';
    NativeModules.NetworkSecurityModule = {
      checkStatus: jest.fn(async () => ({
        hasInternet: true,
        vpnActive: false,
        privateDnsActive: false,
        privateDnsServer: '',
        adblockDnsMatch: false,
        adHostsBlocked: false,
      })),
      openNetworkSettings: jest.fn(async () => true),
    };
    global.fetch = jest.fn(async () => ({ ok: true, status: 204 }));
  });

  afterEach(() => {
    delete NativeModules.NetworkSecurityModule;
    global.fetch = originalFetch;
    Platform.OS = originalPlatformOs;
  });

  test('detects active VPN and blocks access', async () => {
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValueOnce({
      hasInternet: true,
      vpnActive: true,
      privateDnsActive: false,
      privateDnsServer: '',
      adblockDnsMatch: false,
      adHostsBlocked: false,
    });

    const status = await checkAdBlockerStatus();
    expect(status.blocked).toBe(true);
    expect(status.vpnActive).toBe(true);
    expect(status.reasons).toContain('VPN active');
  });

  test('detects ad-blocking Private DNS while allowing standard DNS like dns.google', async () => {
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValueOnce({
      hasInternet: true,
      vpnActive: false,
      privateDnsActive: true,
      privateDnsServer: 'dns.adguard.com',
      adblockDnsMatch: true,
      adHostsBlocked: true,
    });

    const blockedStatus = await checkAdBlockerStatus();
    expect(blockedStatus.blocked).toBe(true);
    expect(blockedStatus.reasons.some((r) => r.includes('dns.adguard.com'))).toBe(true);

    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValueOnce({
      hasInternet: true,
      vpnActive: false,
      privateDnsActive: true,
      privateDnsServer: 'dns.google',
      adblockDnsMatch: false,
      adHostsBlocked: false,
    });

    const allowedStatus = await checkAdBlockerStatus();
    expect(allowedStatus.blocked).toBe(false);
  });

  test('fallback probe detects ad-host blocking only when device is online', async () => {
    delete NativeModules.NetworkSecurityModule;

    // Online control succeeds, doubleclick ad probe fails -> blocked
    global.fetch.mockImplementation(async (url) => {
      if (url.includes('clients3.google.com')) return { ok: true, status: 204 };
      throw new TypeError('Network request failed');
    });

    const blockedStatus = await checkAdBlockerStatus({ forceProbe: true });
    expect(blockedStatus.blocked).toBe(true);
    expect(blockedStatus.isOffline).toBe(false);

    // Partial failure (e.g. only doubleclick fails while pagead2 is reachable & no VPN/DNS) -> not blocked
    global.fetch.mockImplementation(async (url) => {
      if (url.includes('clients3.google.com') || url.includes('pagead2.googlesyndication.com')) {
        return { ok: true, status: 204 };
      }
      throw new TypeError('Network request failed');
    });

    const partialStatus = await checkAdBlockerStatus({ forceProbe: true });
    expect(partialStatus.blocked).toBe(false);

    // Offline (control probe also fails) -> do not accuse user of ad blocker
    global.fetch.mockImplementation(async () => {
      throw new TypeError('Network request failed');
    });

    const offlineStatus = await checkAdBlockerStatus({ forceProbe: true });
    expect(offlineStatus.blocked).toBe(false);
    expect(offlineStatus.isOffline).toBe(true);
  });

  test('isAdHostBlockError matches DNS errors but ignores HTTP 403 no-fill', () => {
    expect(
      isAdHostBlockError(
        '[googleMobileAds/internal-error] Unable to resolve host "googleads.g.doubleclick.net": No address associated with hostname'
      )
    ).toBe(true);
    expect(
      isAdHostBlockError('[googleMobileAds/no-fill] Received error HTTP response code: 403')
    ).toBe(false);
  });

  test('AdBlockerModal shows screen when VPN/DNS blocked and dismisses once disabled', async () => {
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValueOnce({
      hasInternet: true,
      vpnActive: true,
      privateDnsActive: true,
      privateDnsServer: 'dns.adguard.com',
      adblockDnsMatch: true,
      adHostsBlocked: true,
    });

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<AdBlockerModal />);
    });

    const textNodes = renderer.root.findAllByType(require('react-native').Text);
    const renderedText = textNodes.map((n) => n.props.children).flat().join(' ');
    expect(renderedText).toContain('Ad Blocker Detected');
    expect(renderedText).toContain('I have disabled it');

    // User disables VPN & DNS and taps "I have disabled it"
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValueOnce({
      hasInternet: true,
      vpnActive: false,
      privateDnsActive: false,
      privateDnsServer: '',
      adblockDnsMatch: false,
      adHostsBlocked: false,
    });

    const buttons = renderer.root.findAllByType(require('react-native').TouchableOpacity);
    await ReactTestRenderer.act(async () => {
      await buttons[0].props.onPress();
    });

    expect(renderer.toJSON()).toBeNull();
  });

  test('allows entry screens freely and only blocks when user enters play/earn routes', async () => {
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValue({
      hasInternet: true,
      vpnActive: true,
      privateDnsActive: false,
      privateDnsServer: '',
      adblockDnsMatch: false,
      adHostsBlocked: false,
    });

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<AdBlockerModal currentRoute="Login" />);
    });
    expect(renderer.toJSON()).toBeNull();

    await ReactTestRenderer.act(async () => {
      renderer.update(<AdBlockerModal currentRoute="Home" />);
    });
    expect(renderer.toJSON()).toBeNull();

    await ReactTestRenderer.act(async () => {
      renderer.update(<AdBlockerModal currentRoute="PlayGames" />);
    });
    const textNodes = renderer.root.findAllByType(require('react-native').Text);
    const renderedText = textNodes.map((n) => n.props.children).flat().join(' ');
    expect(renderedText).toContain('Ad Blocker Detected');
  });

  test('automatically unlocks when NetworkSecurityChanged fires after VPN/DNS turns off', async () => {
    jest.useFakeTimers();
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValueOnce({
      hasInternet: true,
      vpnActive: true,
      privateDnsActive: true,
      privateDnsServer: 'dns.adguard.com',
      adblockDnsMatch: true,
      adHostsBlocked: true,
    });

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<AdBlockerModal currentRoute="PlayGames" />);
    });
    expect(renderer.toJSON()).not.toBeNull();

    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValueOnce({
      hasInternet: true,
      vpnActive: false,
      privateDnsActive: false,
      privateDnsServer: '',
      adblockDnsMatch: false,
      adHostsBlocked: false,
    });

    await ReactTestRenderer.act(async () => {
      DeviceEventEmitter.emit('NetworkSecurityChanged');
      await jest.advanceTimersByTimeAsync(750);
    });

    expect(renderer.toJSON()).toBeNull();
    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
    jest.useRealTimers();
  });

  test('shows specific result when user taps I have disabled it while still on, then stays dismissed once off', async () => {
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValue({
      hasInternet: true,
      vpnActive: true,
      privateDnsActive: true,
      privateDnsServer: 'dns.adguard.com',
      adblockDnsMatch: true,
      adHostsBlocked: true,
    });

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<AdBlockerModal currentRoute="Watch" />);
    });

    // User taps "I have disabled it" while VPN & DNS are still ON
    const buttons = renderer.root.findAllByType(require('react-native').TouchableOpacity);
    await ReactTestRenderer.act(async () => {
      await buttons[0].props.onPress();
    });

    const textAfterFail = renderer.root
      .findAllByType(require('react-native').Text)
      .map((n) => n.props.children)
      .flat()
      .join(' ');
    expect(textAfterFail).toContain('Result:');
    expect(textAfterFail).toContain('VPN active');
    expect(textAfterFail).toContain('dns.adguard.com');

    // Now user actually turns VPN & DNS OFF and taps "I have disabled it"
    NativeModules.NetworkSecurityModule.checkStatus.mockResolvedValue({
      hasInternet: true,
      vpnActive: false,
      privateDnsActive: false,
      privateDnsServer: '',
      adblockDnsMatch: false,
      adHostsBlocked: false,
    });

    await ReactTestRenderer.act(async () => {
      await buttons[0].props.onPress();
    });
    expect(renderer.toJSON()).toBeNull();

    // Stale AdMob error right after disabling must not pop the modal back up
    const spyCheck = NativeModules.NetworkSecurityModule.checkStatus;
    const callsBeforeStale = spyCheck.mock.calls.length;
    reportAdHostNetworkError('Unable to resolve host "googleads.g.doubleclick.net"');
    expect(spyCheck.mock.calls.length).toBe(callsBeforeStale);
    expect(renderer.toJSON()).toBeNull();
  });
});
