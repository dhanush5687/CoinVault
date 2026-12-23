/* eslint-env jest */
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
  multiRemove: jest.fn(async () => undefined),
}));

jest.mock('react-native-encrypted-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
}));

jest.mock('react-native-device-info', () => ({
  getUniqueId: jest.fn(async () => 'test-device-id'),
  getVersion: jest.fn(() => '2.2'),
  getBuildNumber: jest.fn(() => '7'),
  getBundleId: jest.fn(() => 'com.facevaultapp'),
  getModel: jest.fn(() => 'TestDevice'),
  getBrand: jest.fn(() => 'TestBrand'),
  getSystemVersion: jest.fn(() => '14'),
  getCarrier: jest.fn(async () => ''),
}));

jest.mock('@react-native-firebase/database', () => {
  const mockRef = () => ({
    once: jest.fn(async () => ({ exists: () => false, val: () => null })),
    on: jest.fn(() => jest.fn()),
    off: jest.fn(),
    set: jest.fn(async () => undefined),
    update: jest.fn(async () => undefined),
    remove: jest.fn(async () => undefined),
    transaction: jest.fn(async () => ({ committed: true })),
    push: jest.fn(() => ({ set: jest.fn(async () => undefined) })),
  });
  const db = () => ({ ref: mockRef });
  db.ServerValue = { increment: (n) => n };
  return {
    __esModule: true,
    default: db,
    getDatabase: db,
    ref: (_, path) => mockRef(path),
    get: jest.fn(async () => ({ exists: () => false, val: () => null })),
    set: jest.fn(async () => undefined),
    update: jest.fn(async () => undefined),
    remove: jest.fn(async () => undefined),
    onValue: jest.fn(() => jest.fn()),
    increment: (n) => n,
  };
});

jest.mock('@react-native-firebase/messaging', () => () => ({
  requestPermission: jest.fn(async () => 1),
  registerDeviceForRemoteMessages: jest.fn(async () => undefined),
  getToken: jest.fn(async () => 'mock-fcm-token'),
  onTokenRefresh: jest.fn(() => jest.fn()),
  onMessage: jest.fn(() => jest.fn()),
  onNotificationOpenedApp: jest.fn(() => jest.fn()),
  getInitialNotification: jest.fn(async () => null),
  setBackgroundMessageHandler: jest.fn(),
}));

jest.mock('@hot-updater/react-native', () => ({
  HotUpdater: {
    wrap: () => (Comp) => Comp,
    getBundleId: () => '00000000-0000-0000-0000-000000000000',
    reload: jest.fn(),
  },
  useHotUpdaterStore: () => ({ progress: 0, isUpdateDownloaded: false }),
}));

jest.mock('react-native-google-mobile-ads', () => ({
  __esModule: true,
  default: () => ({
    initialize: jest.fn(async () => []),
    setRequestConfiguration: jest.fn(async () => undefined),
    setAppMuted: jest.fn(async () => undefined),
  }),
  MaxAdContentRating: { PG: 'PG' },
  BannerAd: () => null,
  BannerAdSize: { ANCHORED_ADAPTIVE_BANNER: 'ANCHORED_ADAPTIVE_BANNER' },
  RewardedAd: { createForAdRequest: () => ({ load: jest.fn(), show: jest.fn(), addAdEventListener: jest.fn(() => jest.fn()) }) },
  InterstitialAd: { createForAdRequest: () => ({ load: jest.fn(), show: jest.fn(), addAdEventListener: jest.fn(() => jest.fn()) }) },
  AppOpenAd: { createForAdRequest: () => ({ load: jest.fn(), show: jest.fn(), addAdEventListener: jest.fn(() => jest.fn()) }) },
  RewardedAdEventType: { LOADED: 'loaded', EARNED_REWARD: 'earned_reward' },
  AdEventType: { LOADED: 'loaded', CLOSED: 'closed', ERROR: 'error' },
  TestIds: { BANNER: 'test', REWARDED: 'test', INTERSTITIAL: 'test', APP_OPEN: 'test' },
}));

jest.mock('lottie-react-native', () => 'LottieView');
jest.mock('react-native-linear-gradient', () => 'LinearGradient');
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-biometrics', () =>
  jest.fn().mockImplementation(() => ({
    isSensorAvailable: jest.fn(async () => ({ available: false })),
  }))
);
jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
  getString: jest.fn(async () => ''),
}));
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(),
  launchCamera: jest.fn(),
}));
jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/tmp',
  exists: jest.fn(async () => false),
}));
jest.mock('react-native-in-app-review', () => ({
  isAvailable: jest.fn(() => false),
  RequestInAppReview: jest.fn(async () => false),
}));
