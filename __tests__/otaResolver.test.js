import AsyncStorage from '@react-native-async-storage/async-storage';
import { createResilientOtaResolver } from '../src/services/otaResolver';

const mockStore = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k) => (Object.prototype.hasOwnProperty.call(mockStore, k) ? mockStore[k] : null)),
  setItem: jest.fn(async (k, v) => { mockStore[k] = String(v); }),
  removeItem: jest.fn(async (k) => { delete mockStore[k]; }),
}));

describe('otaResolver loop prevention', () => {
  const baseParams = {
    platform: 'android',
    appVersion: '2.2',
    channel: 'production',
    minBundleId: '00000000-0000-0000-0000-000000000000',
    bundleId: '00000000-0000-0000-0000-000000000000',
    cohort: '1',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    global.fetch = jest.fn();
  });

  test('skips OTA checks in __DEV__ builds so debug APKs never enter HotUpdaterRestartActivity loop', async () => {
    const resolver = createResilientOtaResolver();
    const res = await resolver.checkUpdate(baseParams);
    expect(res).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('skips OTA checks in standalone --dev false debug builds when NetworkSecurityModule.isDebugBuild is true', async () => {
    const { NativeModules } = require('react-native');
    NativeModules.NetworkSecurityModule = { isDebugBuild: true };
    try {
      const resolver = createResilientOtaResolver({ allowInDev: true });
      const res = await resolver.checkUpdate(baseParams);
      expect(res).toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
    } finally {
      delete NativeModules.NetworkSecurityModule;
    }
  });

  test('breaks repeated force-update restart loop in release builds when bundleId fails to advance', async () => {
    const payload = {
      id: '01a28dc4-e12c-7f84-b23c-c890dc48144e',
      status: 'UPDATE',
      shouldForceUpdate: true,
      fileUrl: 'https://uwpnfnwqluxhzlnewcgp.supabase.co/storage/v1/object/sign/bundles/01a28dc4/bundle.zip',
      fileHash: 'abc123',
    };
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => payload,
    });

    const resolver = createResilientOtaResolver({ allowInDev: true });

    // First check triggers the force update normally
    const first = await resolver.checkUpdate(baseParams);
    expect(first?.id).toBe(payload.id);

    // Second check with the exact same unchanged current bundleId breaks the loop
    const second = await resolver.checkUpdate(baseParams);
    expect(second).toBeNull();
  });

  test('returns null if server returns the already-active bundleId', async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: '01a28dc4-e12c-7f84-b23c-c890dc48144e',
        status: 'UPDATE',
        shouldForceUpdate: true,
        fileUrl: 'https://uwpnfnwqluxhzlnewcgp.supabase.co/storage/v1/object/sign/bundles/01a28dc4/bundle.zip',
        fileHash: 'abc123',
      }),
    });

    const resolver = createResilientOtaResolver({ allowInDev: true });
    const res = await resolver.checkUpdate({
      ...baseParams,
      bundleId: '01a28dc4-e12c-7f84-b23c-c890dc48144e',
    });
    expect(res).toBeNull();
  });
});
