import React from 'react';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ReactTestRenderer from 'react-test-renderer';
import TabNavigator from '../src/navigation/TabNavigator';
import { BottomTabItem } from '../node_modules/@react-navigation/bottom-tabs/lib/module/views/BottomTabItem';

const mockHomeScreen = jest.fn(() => null);
const mockWalletScreen = jest.fn(() => null);
const mockProfileScreen = jest.fn(() => null);

jest.mock('../src/screens/HomeScreen', () => (props) => mockHomeScreen(props));
jest.mock('../src/screens/WalletScreen', () => (props) => mockWalletScreen(props));
jest.mock('../src/screens/ProfileScreen', () => (props) => mockProfileScreen(props));

jest.mock('lottie-react-native', () => () => null);
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => () => null);

const INITIAL_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

describe('TabNavigator', () => {
  test('switches tabs without triggering CommonActions.navigate object deprecation warning', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const navRef = createNavigationContainerRef();

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <SafeAreaProvider initialMetrics={INITIAL_METRICS}>
          <NavigationContainer ref={navRef}>
            <TabNavigator />
          </NavigationContainer>
        </SafeAreaProvider>
      );
    });

    const tabItems = renderer.root.findAllByType(BottomTabItem);
    expect(tabItems).toHaveLength(3);
    expect(navRef.getCurrentRoute()?.name).toBe('Home');

    mockWalletScreen.mockClear();
    mockProfileScreen.mockClear();

    // Tap Wallet and Profile tabs
    await ReactTestRenderer.act(async () => {
      tabItems[1].props.onPress();
    });
    expect(navRef.getCurrentRoute()?.name).toBe('Wallet');

    await ReactTestRenderer.act(async () => {
      tabItems[2].props.onPress();
    });
    expect(navRef.getCurrentRoute()?.name).toBe('Profile');

    expect(mockWalletScreen).toHaveBeenCalled();
    expect(mockProfileScreen).toHaveBeenCalled();

    const deprecationWarns = warnSpy.mock.calls
      .map((args) => args.join(' '))
      .filter((msg) => msg.includes("Passing an object as the argument to 'navigate' is deprecated"));

    expect(deprecationWarns).toEqual([]);

    warnSpy.mockRestore();
    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });
});
