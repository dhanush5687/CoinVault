import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { rewardCompletedGame } from '../src/services/gameService';
import WalletScreen from '../src/screens/WalletScreen';

const mockUpdate = jest.fn();
const mockInsert = jest.fn();
const mockSelect = jest.fn();
const mockDbRefUpdate = jest.fn(async () => {});
const mockDbRefOnce = jest.fn();
const mockAtomicRewardCoins = jest.fn();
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

  test('rewardCompletedGame syncs profiles when Firebase balance exceeds RPC newBalance without .catch TypeError', async () => {
    mockAtomicRewardCoins.mockResolvedValueOnce({
      success: true,
      newBalance: 52, // slightly behind Firebase 50 + 5 = 55
      txLogged: true,
    });

    const res = await rewardCompletedGame({ gameId: 'sequence', gameTitle: 'Neon Pattern' });

    expect(res.rewarded).toBe(true);
    expect(res.newBalance).toBe(55);
    expect(mockUpdate).toHaveBeenCalledWith('profiles', { wallet_balance: 55 }, 'id', 'user-game-1');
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
});
