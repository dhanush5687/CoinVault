import React from 'react';
import { Animated, ScrollView } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import FirebaseMarquee from '../src/components/FirebaseMarquee';

const LONG_MESSAGE =
  'User can ask payment methods to support team like bnb btc usdt or bank transfer anytime in chat!';

jest.mock('@react-native-firebase/database', () => {
  return () => ({
    ref: (path) => ({
      on: (_ev, cb) => {
        if (path.startsWith('/marqueeMessages/')) {
          cb({
            exists: () => true,
            val: () => ({
              m1: { active: true, text: LONG_MESSAGE },
            }),
          });
        } else if (path === '/marqueeConfig/speed') {
          cb({
            exists: () => true,
            val: () => 8000,
          });
        }
        return cb;
      },
      off: jest.fn(),
    }),
  });
});

describe('FirebaseMarquee', () => {
  test('renders complete message inside unbounded horizontal ScrollView and scrolls past full textWidth', async () => {
    const timingSpy = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
      start: jest.fn(),
      stop: jest.fn(),
      reset: jest.fn(),
    }));

    let renderer;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<FirebaseMarquee language="en" />);
    });

    const scrollViews = renderer.root.findAllByType(ScrollView);
    expect(scrollViews).toHaveLength(1);
    expect(scrollViews[0].props.horizontal).toBe(true);

    const animText = renderer.root.findByType(Animated.Text);
    expect(animText.props.children).toBe(LONG_MESSAGE);

    // Simulate container layout (340px) and full measured long text layout (900px)
    const containerView = renderer.root
      .findAllByType(require('react-native').View)
      .find((v) => typeof v.props.onLayout === 'function');
    await ReactTestRenderer.act(async () => {
      containerView.props.onLayout({ nativeEvent: { layout: { width: 340 } } });
      animText.props.onLayout({ nativeEvent: { layout: { width: 900 } } });
    });

    expect(timingSpy).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        toValue: -924, // -(textWidth + 24) so complete long text scrolls fully across screen
        useNativeDriver: true,
      })
    );

    timingSpy.mockRestore();
    await ReactTestRenderer.act(async () => {
      renderer.unmount();
    });
  });
});
