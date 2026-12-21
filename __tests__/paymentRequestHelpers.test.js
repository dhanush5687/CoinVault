import {
  FAKE_REQUEST_REASON,
  FAKE_REQUEST_STATUS,
  isFakeRequestRecord,
  isPayPalRequest,
  resolveWithdrawalDisplayState,
} from '../src/utils/paymentRequestHelpers';

describe('paymentRequestHelpers', () => {
  describe('isPayPalRequest', () => {
    test('returns false when user selected UPI regardless of VPA handle format', () => {
      const handles = [
        'rahul@ybl',
        '9876543210@ibl',
        'user@axl',
        'user@icici',
        'user@hdfcbank',
        'user@sbi',
        'user@ptyes',
        'user@okicici',
        'user@gmail.com', // explicit UPI method must still win
      ];

      handles.forEach((upi) => {
        expect(isPayPalRequest({ paymentMethod: 'UPI', currency: 'INR', upi })).toBe(false);
        expect(isPayPalRequest({ paymentMethod: 'UPI', upi })).toBe(false);
      });
    });

    test('returns true when user selected PayPal or currency is USD', () => {
      expect(isPayPalRequest({ paymentMethod: 'PayPal', upi: 'user@gmail.com' })).toBe(true);
      expect(isPayPalRequest({ paymentMethod: 'PayPal', upi: 'custom_handle' })).toBe(true);
      expect(isPayPalRequest({ currency: 'USD', upi: 'payer@outlook.com' })).toBe(true);
    });

    test('legacy requests without paymentMethod distinguish UPI VPA vs PayPal email', () => {
      expect(isPayPalRequest({ upi: 'ravi@ybl' })).toBe(false);
      expect(isPayPalRequest({ upi: 'ravi@icici' })).toBe(false);
      expect(isPayPalRequest({ upi: 'ravi@gmail.com' })).toBe(true);
      expect(isPayPalRequest({ upi: 'mypaypal' })).toBe(true);
      expect(isPayPalRequest({ currency: 'INR', upi: 'ravi@gmail.com' })).toBe(false);
    });
  });

  describe('resolveWithdrawalDisplayState & fake request detection', () => {
    test('flags admin-deleted Firebase record (status FakeDetected / deletedByAdmin) as Fake Request Detected', () => {
      const state = resolveWithdrawalDisplayState({
        fbMatch: {
          status: 'FakeDetected',
          deletedByAdmin: true,
          fakeDetected: true,
          rejectReason: FAKE_REQUEST_REASON,
          deletedAt: '2026-12-21T09:00:00.000Z',
        },
        metadata: { status: 'Pending' },
        fbFetchOk: true,
      });

      expect(state.status).toBe(FAKE_REQUEST_STATUS);
      expect(state.isFakeRequest).toBe(true);
      expect(state.fakeDetected).toBe(true);
      expect(state.rejectReason).toBe(FAKE_REQUEST_REASON);
      expect(isFakeRequestRecord(state)).toBe(true);
    });

    test('flags hard-removed Pending Firebase request after grace window as Fake Request Detected', () => {
      const state = resolveWithdrawalDisplayState({
        fbMatch: null,
        metadata: { status: 'Pending' },
        createdAt: '2026-12-21T08:00:00.000Z',
        fbFetchOk: true,
        nowMs: new Date('2026-12-21T08:05:00.000Z').getTime(),
      });

      expect(state.status).toBe(FAKE_REQUEST_STATUS);
      expect(state.isFakeRequest).toBe(true);
      expect(state.rejectReason).toBe(FAKE_REQUEST_REASON);
    });

    test('keeps Paid and Pending requests intact when active in Firebase', () => {
      const pending = resolveWithdrawalDisplayState({
        fbMatch: { status: 'Pending' },
        metadata: { status: 'Pending' },
        fbFetchOk: true,
      });
      expect(pending.status).toBe('Pending');
      expect(pending.isFakeRequest).toBe(false);

      const paid = resolveWithdrawalDisplayState({
        fbMatch: { status: 'Paid', utrId: '405812345678' },
        metadata: { status: 'Pending' },
        fbFetchOk: true,
      });
      expect(paid.status).toBe('Paid');
      expect(paid.isFakeRequest).toBe(false);
      expect(paid.utrId).toBe('405812345678');
    });
  });
});
