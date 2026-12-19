import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import useGameTapAd from '../src/hooks/useGameTapAd';
import {
  markFullscreenAdStarted,
  markFullscreenAdClosed,
  isFullscreenAdRecentlyActive,
} from '../src/ads/adLifecycle';

const mockShowInterstitialAd = jest.fn((cb) => cb && cb(true));
const mockLoadInterstitialAd = jest.fn();
const mockPreloadRewardedAds = jest.fn();

jest.mock('../src/ads/InterstitialAdManager', () => ({
  isInterstitialLoaded: () => true,
  loadInterstitialAd: (...args) => mockLoadInterstitialAd(...args),
  showInterstitialAd: (...args) => mockShowInterstitialAd(...args),
}));

jest.mock('../src/ads/RewardedAdManager', () => ({
  getAvailableAdsCount: () => 0,
  preloadRewardedAds: (...args) => mockPreloadRewardedAds(...args),
  showRewardedAd: jest.fn(),
}));

describe('useGameTapAd', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('plays ad on every 2nd tap and on explicit refresh trigger', async () => {
    let hookApi;
    function Harness() {
      hookApi = useGameTapAd();
      return null;
    }

    await ReactTestRenderer.act(() => {
      ReactTestRenderer.create(<Harness />);
    });

    await ReactTestRenderer.act(() => {
      hookApi.recordGameTap();
    });
    expect(mockShowInterstitialAd).toHaveBeenCalledTimes(0);

    await ReactTestRenderer.act(() => {
      hookApi.recordGameTap();
    });
    expect(mockShowInterstitialAd).toHaveBeenCalledTimes(1);

    await ReactTestRenderer.act(() => {
      hookApi.recordGameTap();
    });
    expect(mockShowInterstitialAd).toHaveBeenCalledTimes(1);

    await ReactTestRenderer.act(() => {
      hookApi.recordGameTap();
    });
    expect(mockShowInterstitialAd).toHaveBeenCalledTimes(2);

    await ReactTestRenderer.act(() => {
      hookApi.showGameAdNow();
    });
    expect(mockShowInterstitialAd).toHaveBeenCalledTimes(3);
  });

  test('adLifecycle suppresses AppOpenAd during and immediately after fullscreen ads', () => {
    markFullscreenAdStarted();
    expect(isFullscreenAdRecentlyActive(15000)).toBe(true);
    markFullscreenAdClosed();
    expect(isFullscreenAdRecentlyActive(15000)).toBe(true);
  });
});
