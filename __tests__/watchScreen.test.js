import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import WatchScreen from '../src/screens/WatchScreen';

const mockShowRewardedAd = jest.fn((onReward, _onNoAds, onClosed) => {
  Promise.resolve(onReward?.()).then(() => onClosed?.(true));
});
const mockAtomicRewardCoins = jest.fn(async () => ({
  success: true,
  newBalance: 10,
  txLogged: true,
}));
const mockGetSession = jest.fn(async () => ({
  data: { session: { user: { id: 'user-123', email: 'test@example.com' } } },
}));
const mockGetUser = jest.fn(async () => ({ data: { user: null } }));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (cb) => {
    const ReactLib = require('react');
    ReactLib.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('../src/ads/RewardedAdManager', () => ({
  preloadRewardedAds: jest.fn(),
  showRewardedAd: (...args) => mockShowRewardedAd(...args),
}));

jest.mock('../src/config/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args) => mockGetSession(...args),
      getUser: (...args) => mockGetUser(...args),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: { wallet_balance: 0 } }),
        }),
      }),
    }),
  },
}));

jest.mock('../src/services/supabaseService', () => ({
  atomicRewardCoins: (...args) => mockAtomicRewardCoins(...args),
}));

describe('WatchScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('credits +10 coins after watching rewarded ad even when getUser returns null and session is cached', async () => {
    const navigation = { goBack: jest.fn() };
    let renderer;

    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<WatchScreen navigation={navigation} />);
    });

    const buttons = renderer.root.findAllByType(require('react-native').TouchableOpacity);
    // Watch Real Ad & Earn 10 Coins button (second TouchableOpacity after back arrow)
    const watchBtn = buttons.find((btn) => {
      const texts = btn.findAllByType(require('react-native').Text)
        .map((t) => t.props.children)
        .flat()
        .join(' ');
      return texts.includes('Watch Real Ad');
    });

    expect(watchBtn).toBeDefined();

    await ReactTestRenderer.act(async () => {
      watchBtn.props.onPress();
    });

    expect(mockAtomicRewardCoins).toHaveBeenCalledWith(10, 'Watched rewarded ad');

    const renderedText = renderer.root
      .findAllByType(require('react-native').Text)
      .map((t) => t.props.children)
      .flat()
      .join(' ');
    expect(renderedText).toContain('10');
    expect(renderedText).toContain('19');
  });
});
