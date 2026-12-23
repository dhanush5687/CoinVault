import {
  consumePendingPushNavigation,
  resolvePushNavigationTarget,
  sendChatPushNotification,
} from '../src/services/pushNotificationService';
import { supabase } from '../src/config/supabase';

jest.mock('../src/config/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(),
    },
  },
}));

describe('pushNotificationService closed-app navigation & triggers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('resolvePushNavigationTarget handles AdminChat, Chat, and Wallet highlightPaymentId targets', () => {
    expect(
      resolvePushNavigationTarget({ screen: 'AdminChat', userId: 'u-1', userName: 'Alice' })
    ).toEqual({
      screen: 'AdminChat',
      params: { userId: 'u-1', userName: 'Alice' },
    });

    expect(resolvePushNavigationTarget({ screen: 'Chat' })).toEqual({
      screen: 'Chat',
    });

    const walletTarget = resolvePushNavigationTarget({
      screen: 'Wallet',
      highlightPaymentId: 'pay-123',
    });
    expect(walletTarget.screen).toBe('Wallet');
    expect(walletTarget.params.highlightPaymentId).toBe('pay-123');
    expect(typeof walletTarget.params.highlightTimestamp).toBe('number');
    expect(consumePendingPushNavigation()).toBeNull();
  });

  test('sendChatPushNotification sends custom Wallet payment-approved push payload when authenticated', async () => {
    supabase.auth.getSession.mockResolvedValue({
      data: { session: { access_token: 'jwt-token-123' } },
    });
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ sent: true }),
      json: async () => ({ sent: true }),
    });

    await sendChatPushNotification({
      target: 'user',
      userId: '11111111-1111-1111-1111-111111111111',
      userName: 'Rahul',
      title: '✅ Payment Approved!',
      screen: 'Wallet',
      highlightPaymentId: '22222222-2222-2222-2222-222222222222',
      message: '₹20.00 paid! Ref: 40581234',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, reqInit] = fetchMock.mock.calls[0];
    const parsedBody = JSON.parse(reqInit.body);
    expect(parsedBody).toMatchObject({
      target: 'user',
      userId: '11111111-1111-1111-1111-111111111111',
      screen: 'Wallet',
      title: '✅ Payment Approved!',
      highlightPaymentId: '22222222-2222-2222-2222-222222222222',
      message: '₹20.00 paid! Ref: 40581234',
    });

    fetchMock.mockRestore();
  });
});
