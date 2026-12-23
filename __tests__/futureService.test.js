import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ReactTestRenderer from 'react-test-renderer';
import { NativeModules, Platform, TouchableOpacity } from 'react-native';
import {
  DEFAULT_FUTURE_CONFIG,
  DEFAULT_KEEP_DAYS,
  INSTALL_DAY_MS,
  INSTALL_VERIFY_WAIT_MS,
  checkAllTasksInstalledStatus,
  claimInstallAppTaskReward,
  extractPackageNameFromUrl,
  markInstallTaskStarted,
  normalizeFutureConfig,
  recordInstallTaskAwayReturn,
  syncInstallTasksProgress,
} from '../src/services/futureService';
import { atomicRewardCoins } from '../src/services/supabaseService';
import { supabase } from '../src/config/supabase';
import GetFutureScreen from '../src/screens/GetFutureScreen';

const mockAsyncStore = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k) => (Object.prototype.hasOwnProperty.call(mockAsyncStore, k) ? mockAsyncStore[k] : null)),
  setItem: jest.fn(async (k, v) => { mockAsyncStore[k] = String(v); }),
  removeItem: jest.fn(async (k) => { delete mockAsyncStore[k]; }),
  clear: jest.fn(async () => {
    Object.keys(mockAsyncStore).forEach((k) => delete mockAsyncStore[k]);
  }),
}));

jest.mock('../src/components/AdmobBannerCard', () => () => null);

jest.mock('../src/services/supabaseService', () => ({
  atomicRewardCoins: jest.fn(),
}));

jest.mock('../src/config/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({ data: { session: { user: { id: 'user-123' } } } })),
      getUser: jest.fn(async () => ({ data: { user: { id: 'user-123' } } })),
    },
    from: jest.fn(() => ({
      insert: jest.fn(async () => ({ error: null })),
    })),
  },
}));

describe('futureService, GetFutureScreen & InstallApps tasks', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  test('normalizeFutureConfig enables Get Your Future & 1st Install Apps button while keeping other buttons hidden until Admin enables them', () => {
    const def = normalizeFutureConfig(null);
    expect(def.enabled).toBe(true);
    expect(def.buttons[0].id).toBe('install_apps');
    expect(def.buttons[0].title).toBe('Install Apps');
    expect(def.buttons[0].route).toBe('InstallApps');
    expect(def.buttons[0].enabled).toBe(true);
    expect(def.buttons.slice(1).every((b) => b.enabled === false)).toBe(true);
    expect(def.buttons.length).toBeGreaterThanOrEqual(4);
    expect(def.installTasks.map((t) => t.packageName)).toEqual([
      'com.rappletech.kidslearning',
      'com.aitradio',
      'com.emojibattery',
      'com.nutripulse',
      'com.plantcareai',
      'com.aipdfreaderspeech',
    ]);
    expect(def.installTasks.every((t) => t.keepDaysRequired === DEFAULT_KEEP_DAYS)).toBe(true);
    expect(def.installTasks.every((t) => /^https:\/\/play-lh\.googleusercontent\.com\//.test(t.logoUrl))).toBe(true);
    expect(
      extractPackageNameFromUrl('https://play.google.com/store/apps/details?id=com.coinvault.partner')
    ).toBe('com.coinvault.partner');

    const custom = normalizeFutureConfig({
      enabled: true,
      buttons: [
        { id: 'install_apps', enabled: true },
        { id: 'custom_offer', title: 'Offer Link', url: 'www.example.com', enabled: true },
      ],
      installTasks: [
        { id: 't1', appName: 'My Partner App', installUrl: 'https://play.google.com/store/apps/details?id=com.demo', rewardCoins: 50 },
      ],
    });
    expect(custom.enabled).toBe(true);
    expect(custom.buttons[0]).toMatchObject({ id: 'install_apps', enabled: true });
    expect(custom.buttons[1]).toMatchObject({
      id: 'custom_offer',
      url: 'https://www.example.com',
      enabled: true,
    });
    expect(custom.installTasks[0]).toMatchObject({
      id: 't1',
      appName: 'My Partner App',
      packageName: 'com.demo',
      rewardCoins: 50,
      keepDaysRequired: 7,
    });

    const autoLogo = normalizeFutureConfig({
      enabled: true,
      installTasks: [
        { id: 't_ai', appName: 'PlantCare AI', installUrl: 'https://play.google.com/store/apps/details?id=com.plantcareai', rewardCoins: 50 },
      ],
    });
    expect(autoLogo.installTasks[0].logoUrl).toMatch(/^https:\/\/play-lh\.googleusercontent\.com\//);
  });

  test('claimInstallAppTaskReward enforces 7 daily check-ins while installed & resets if uninstalled early', async () => {
    const origOs = Platform.OS;
    Platform.OS = 'android';
    let mockInstalled = false;
    let mockFirstInstall = 0;
    NativeModules.NetworkSecurityModule = {
      isPackageInstalled: jest.fn(async () => ({
        installed: mockInstalled,
        androidApi: 34,
        firstInstallTime: mockFirstInstall,
        lastUpdateTime: mockFirstInstall,
      })),
    };

    const task = {
      ...DEFAULT_FUTURE_CONFIG.installTasks[0], // Kids: Learn and Play (com.rappletech.kidslearning, 7 days)
      rewardCoins: 50,
    };

    const baseDay = new Date('2026-12-01T12:00:00Z').getTime();

    // Unstarted + not installed -> returns not_started cleanly
    const notStarted = await claimInstallAppTaskReward(task, baseDay);
    expect(notStarted.rewarded).toBe(false);
    expect(notStarted.reason).toBe('not_started');

    // Automatically detects installed vs not installed across tasks
    mockInstalled = true;
    mockFirstInstall = baseDay;
    const detectedMap = await checkAllTasksInstalledStatus([task]);
    expect(detectedMap[task.id]).toBe(true);

    // Day 1 automatic check-in when detected installed
    const autoSynced = await syncInstallTasksProgress([task], [], baseDay + 5000);
    expect(autoSynced[task.id]).toMatchObject({
      status: 'keeping',
      nativeInstalled: true,
      nativeVerified: true,
      daysKept: 1,
      keepDaysRequired: 7,
    });

    // Reset mock to test full 7 daily checks + early uninstall reset
    await AsyncStorage.clear();
    mockInstalled = false;
    await markInstallTaskStarted(task, baseDay);

    // Before installing app from Play Store
    const notInstalledYet = await claimInstallAppTaskReward(task, baseDay + 5000);
    expect(notInstalledYet.rewarded).toBe(false);
    expect(notInstalledYet.reason).toBe('not_installed_on_device');

    // User installs app -> Day 1 check
    mockInstalled = true;
    mockFirstInstall = baseDay + 10000;
    const day1Check = await claimInstallAppTaskReward(task, baseDay + 15000);
    expect(day1Check.rewarded).toBe(false);
    expect(day1Check.reason).toBe('keep_days');
    expect(day1Check.daysKept).toBe(1);

    // Same-day repeat check stays at Day 1/7 (doesn't advance without a new day)
    const sameDayRepeat = await claimInstallAppTaskReward(task, baseDay + 60000);
    expect(sameDayRepeat.rewarded).toBe(false);
    expect(sameDayRepeat.daysKept).toBe(1);

    // Day 2 & Day 3 daily checks advance progress
    const day2Check = await claimInstallAppTaskReward(task, baseDay + INSTALL_DAY_MS);
    expect(day2Check.daysKept).toBe(2);
    const day3Check = await claimInstallAppTaskReward(task, baseDay + 2 * INSTALL_DAY_MS);
    expect(day3Check.daysKept).toBe(3);

    // Early uninstall on Day 4 resets daily check-in streak & blocks claim
    mockInstalled = false;
    const day4Uninstalled = await claimInstallAppTaskReward(task, baseDay + 3 * INSTALL_DAY_MS);
    expect(day4Uninstalled.rewarded).toBe(false);
    expect(day4Uninstalled.reason).toBe('uninstalled');

    // Reinstalled -> complete Days 1 through 6, then Day 7 grants coins!
    mockInstalled = true;
    const restartBase = baseDay + 4 * INSTALL_DAY_MS;
    mockFirstInstall = restartBase;
    for (let d = 0; d < 6; d += 1) {
      const checkRes = await syncInstallTasksProgress([task], [], restartBase + d * INSTALL_DAY_MS);
      expect(checkRes[task.id].daysKept).toBe(d + 1);
    }

    atomicRewardCoins.mockResolvedValue({ success: true, newBalance: 150, txLogged: true });
    const day7Ready = await claimInstallAppTaskReward(
      task,
      restartBase + 6 * INSTALL_DAY_MS + 1000
    );
    expect(day7Ready).toMatchObject({
      rewarded: true,
      coinsAdded: 50,
      newBalance: 150,
      verifiedInstalled: true,
    });
    expect(atomicRewardCoins).toHaveBeenCalledWith(
      50,
      expect.stringContaining('App Install Task (7d Daily Check): Kids: Learn and Play')
    );

    const dup = await claimInstallAppTaskReward(task, restartBase + 7 * INSTALL_DAY_MS);
    expect(dup.rewarded).toBe(false);
    expect(dup.reason).toBe('already_claimed');
    expect(supabase.auth.getSession).toHaveBeenCalled();

    Platform.OS = origOs;
    delete NativeModules.NetworkSecurityModule;
  });

  test('recordInstallTaskAwayReturn unlocks immediate claim when keepDaysRequired is 0', async () => {
    const quickTask = {
      id: 'task_quick_demo',
      appName: 'Quick App',
      packageName: '',
      installUrl: 'https://play.google.com/store/apps',
      rewardCoins: 20,
      keepDaysRequired: 0,
      enabled: true,
    };

    await markInstallTaskStarted(quickTask, 1000);
    await recordInstallTaskAwayReturn(1500, 1500 + INSTALL_VERIFY_WAIT_MS + 1000);
    atomicRewardCoins.mockResolvedValue({ success: true, newBalance: 70, txLogged: true });

    const res = await claimInstallAppTaskReward(quickTask, 20000);
    expect(res).toMatchObject({ rewarded: true, coinsAdded: 20, newBalance: 70 });
  });

  test('GetFutureScreen shows 1st Install Apps button by default and hides other disabled buttons', async () => {
    const futureService = require('../src/services/futureService');
    let listenerCb = null;
    const spy = jest.spyOn(futureService, 'subscribeToFutureConfig').mockImplementation((cb) => {
      listenerCb = cb;
      cb(DEFAULT_FUTURE_CONFIG);
      return () => {};
    });

    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<GetFutureScreen navigation={navigation} />);
    });

    // Back button + 1st enabled Install Apps button (other 3 disabled buttons are hidden)
    let buttons = renderer.root.findAllByType(TouchableOpacity);
    expect(buttons.length).toBe(2);

    await ReactTestRenderer.act(async () => {
      buttons[1].props.onPress();
    });
    expect(navigation.navigate).toHaveBeenCalledWith('InstallApps');

    // When Admin pauses the section, all Future buttons are hidden (only back button remains)
    await ReactTestRenderer.act(async () => {
      listenerCb({
        ...DEFAULT_FUTURE_CONFIG,
        enabled: false,
      });
    });

    buttons = renderer.root.findAllByType(TouchableOpacity);
    expect(buttons.length).toBe(1);

    spy.mockRestore();
    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });
});
