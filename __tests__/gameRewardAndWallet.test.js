import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {
  rewardCompletedGame,
  showGameCompletionAdAndReward,
} from '../src/services/gameService';
import WalletScreen from '../src/screens/WalletScreen';

const mockUpdate = jest.fn();
const mockInsert = jest.fn();
const mockSelect = jest.fn();
const mockDbRefUpdate = jest.fn(async () => {});
const mockDbRefOnce = jest.fn();
const mockAtomicRewardCoins = jest.fn();
const mockShowRewardedAd = jest.fn();
const mockIsInterstitialLoaded = jest.fn(() => false);
const mockShowInterstitialAd = jest.fn((cb) => cb && cb(false));
const mockGetSession = jest.fn(async () => ({
  data: { session: { user: { id: 'user-game-1', email: 'player@example.com' } } },
}));
const mockGetUser = jest.fn(async () => ({ data: { user: null } }));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (cb) => {
    const ReactLib = require('react');
    ReactLib.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('../src/ads/AppOpenManager', () => ({
  showAppOpenAd: jest.fn(),
}));

jest.mock('../src/ads/RewardedAdManager', () => ({
  showRewardedAd: (...args) => mockShowRewardedAd(...args),
}));

jest.mock('../src/ads/InterstitialAdManager', () => ({
  isInterstitialLoaded: (...args) => mockIsInterstitialLoaded(...args),
  showInterstitialAd: (...args) => mockShowInterstitialAd(...args),
}));

jest.mock('../src/components/AdmobBannerCard', () => () => null);

jest.mock('@react-native-firebase/database', () => {
  const mockDb = () => ({
    ref: (path) => ({
      once: (ev) => mockDbRefOnce(path, ev),
      update: (payload) => mockDbRefUpdate(path, payload),
    }),
  });
  mockDb.getDatabase = () => mockDb();
  mockDb.ref = (_db, path) => ({ _path: path });
  mockDb.get = async (refObj) => mockDbRefOnce(refObj._path, 'value');
  mockDb.query = (refObj) => refObj;
  mockDb.orderByChild = () => null;
  mockDb.equalTo = () => null;
  mockDb.onValue = () => () => {};
  return mockDb;
});

jest.mock('../src/config/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args) => mockGetSession(...args),
      getUser: (...args) => mockGetUser(...args),
    },
    from: (table) => ({
      // Intentionally return plain Promise-less/thenable PostgREST-like builders WITHOUT .catch()
      // so any chained `.catch(...)` regression immediately throws TypeError here too.
      select: (...args) => {
        const res = mockSelect(table, ...args);
        return {
          eq: () => ({
            single: async () => res,
            order: async () => res,
          }),
        };
      },
      update: (payload) => ({
        eq: (col, val) => ({
          then: (resolve) => Promise.resolve(mockUpdate(table, payload, col, val)).then(resolve),
        }),
      }),
      insert: (rows) => ({
        then: (resolve) => Promise.resolve(mockInsert(table, rows)).then(resolve),
      }),
    }),
  },
}));

jest.mock('../src/services/supabaseService', () => ({
  atomicRewardCoins: (...args) => mockAtomicRewardCoins(...args),
  atomicProcessWithdrawal: jest.fn(),
}));

describe('Game rewards & Wallet history', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpdate.mockResolvedValue({ error: null });
    mockInsert.mockResolvedValue({ error: null });
    mockDbRefOnce.mockImplementation(async (path) => {
      if (path === '/app_config/games') {
        return {
          exists: () => true,
          val: () => ({ enabled: true, rewardCoins: 5, dailyMaxRewards: 0, games: { sequence: true } }),
        };
      }
      if (path === '/wallets/user-game-1/balance') {
        return { exists: () => true, val: () => 50 };
      }
      if (path === '/wallets/user-game-1') {
        return { exists: () => true, val: () => ({ balance: 55 }) };
      }
      return { exists: () => false, val: () => null };
    });
  });

  test('rewardCompletedGame credits fallback profile + wallet_transactions without throwing on PostgREST builders', async () => {
    mockAtomicRewardCoins.mockResolvedValueOnce({
      success: true,
      newBalance: 55,
      txLogged: false,
    });

    const res = await rewardCompletedGame({ gameId: 'sequence', gameTitle: 'Neon Pattern' });

    expect(res.rewarded).toBe(true);
    expect(res.coinsAdded).toBe(5);
    expect(res.newBalance).toBe(55);
    expect(mockDbRefUpdate).toHaveBeenCalledWith(
      '/wallets/user-game-1',
      expect.objectContaining({ balance: 55 })
    );
    expect(mockInsert).toHaveBeenCalledWith(
      'wallet_transactions',
      [
        expect.objectContaining({
          user_id: 'user-game-1',
          transaction_type: 'Game Reward (+5)',
          amount: 5,
          balance_after: 55,
          description: 'Game Complete: Neon Pattern (+5 Coins)',
        }),
      ]
    );
  });

  test('rewardCompletedGame fails gracefully without direct profile writes when RPC fails', async () => {
    mockAtomicRewardCoins.mockResolvedValueOnce({
      success: false,
      error: 'Server reward verification failed.',
    });

    const res = await rewardCompletedGame({ gameId: 'sequence', gameTitle: 'Neon Pattern' });

    expect(res.rewarded).toBe(false);
    expect(res.reason).toBe('error');
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  test('WalletScreen displays Play Games Reward row from wallet_transactions via cached session', async () => {
    mockSelect.mockImplementation((table) => {
      if (table === 'profiles') {
        return { data: { wallet_balance: 55, display_name: 'Tester', country: 'India' }, error: null };
      }
      if (table === 'wallet_transactions') {
        return {
          data: [
            {
              id: 'tx-game-1',
              transaction_type: 'Reward',
              amount: 5,
              balance_after: 55,
              description: 'Game Complete: Neon Pattern (+5 Coins)',
              created_at: new Date().toISOString(),
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<WalletScreen />);
    });

    const renderedText = renderer.root
      .findAllByType(require('react-native').Text)
      .map((t) => (Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? '')))
      .join(' | ');

    expect(renderedText).toContain('Play Games Reward');
    expect(renderedText).toContain('Game Complete: Neon Pattern (+5 Coins)');
    expect(renderedText).toContain('+5');

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });

  test('showGameCompletionAdAndReward does NOT add coins when no ad is available', async () => {
    mockIsInterstitialLoaded.mockReturnValue(false);
    mockShowRewardedAd.mockImplementationOnce((_onReward, onNoAds) => {
      onNoAds?.();
    });

    const onStatus = jest.fn();
    showGameCompletionAdAndReward({
      gameId: 'memory',
      gameTitle: 'Memory Match',
      onStatus,
    });
    await Promise.resolve();

    expect(mockAtomicRewardCoins).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith(
      expect.stringContaining('No ads available'),
      expect.objectContaining({ rewarded: false, reason: 'no_ad' })
    );
  });

  test('showGameCompletionAdAndReward credits coins only after a real rewarded ad plays', async () => {
    mockAtomicRewardCoins.mockResolvedValueOnce({
      success: true,
      newBalance: 60,
      txLogged: true,
    });
    mockShowRewardedAd.mockImplementationOnce((onReward, _onNoAds, onClosed) => {
      onReward?.({ amount: 1 });
      onClosed?.(true);
    });

    const onStatus = jest.fn();
    showGameCompletionAdAndReward({
      gameId: 'memory',
      gameTitle: 'Memory Match',
      onStatus,
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(mockAtomicRewardCoins).toHaveBeenCalledWith(5, 'Game Complete: Memory Match (+5 Coins)');
    expect(onStatus).toHaveBeenCalledWith(
      '+5 Coins added to your wallet!',
      expect.objectContaining({ rewarded: true, coinsAdded: 5, newBalance: 60 })
    );
  });

  test('WalletScreen renders Quiz Penalty (Wrong) row with Deducted status', async () => {
    mockSelect.mockImplementation((table) => {
      if (table === 'profiles') {
        return { data: { wallet_balance: 72, display_name: 'Tester', country: 'India' }, error: null };
      }
      if (table === 'wallet_transactions') {
        return {
          data: [
            {
              id: 'tx-quiz-pen-1',
              transaction_type: 'Quiz Penalty',
              amount: -1,
              balance_after: 72,
              description: 'Quiz Wrong Answer (-1 Coins) • Genetics',
              created_at: new Date().toISOString(),
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<WalletScreen />);
    });

    const renderedText = renderer.root
      .findAllByType(require('react-native').Text)
      .map((t) => (Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? '')))
      .join(' | ');

    expect(renderedText).toContain('Quiz Penalty (Wrong)');
    expect(renderedText).toContain('Quiz Wrong Answer (-1 Coins) • Genetics');
    expect(renderedText).toContain('Deducted');
    expect(renderedText).toContain('-1');

    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });
});
