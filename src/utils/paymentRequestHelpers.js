export const FAKE_REQUEST_STATUS = "Fake Request Detected";
export const FAKE_REQUEST_REASON = "Fake request detected";

/**
 * Determines whether a withdrawal/payout item is PayPal or UPI.
 * Explicit `paymentMethod` and `currency` always take priority over address heuristics
 * so real Indian UPI handles (e.g. `@ybl`, `@ibl`, `@axl`, `@icici`) never default to PayPal.
 */
export const isPayPalRequest = (item) => {
  if (!item || typeof item !== "object") return false;

  const method = String(item.paymentMethod || "").trim().toLowerCase();
  if (method === "paypal") return true;
  if (method === "upi") return false;

  const currency = String(item.currency || "").trim().toUpperCase();
  if (currency === "USD") return true;
  if (currency === "INR") return false;

  const handle = String(item.upi || "").trim().toLowerCase();
  if (!handle || handle === "n/a") return false;
  if (handle.includes("paypal")) return true;

  // Legacy fallback (only when both paymentMethod and currency are absent):
  // PayPal accounts are emails with a domain suffix (e.g. user@gmail.com); UPI VPAs do not have a dot after @.
  return /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/i.test(handle);
};

export const isFakeRequestRecord = (item) => {
  if (!item || typeof item !== "object") return false;
  const status = String(item.status || "").trim().toLowerCase();
  return (
    Boolean(item.fakeDetected) ||
    Boolean(item.deletedByAdmin) ||
    status === "fakedetected" ||
    status === "fake request detected" ||
    status === "deleted"
  );
};

/**
 * Resolves the current withdrawal display status from Firebase live state and Supabase metadata.
 */
export const resolveWithdrawalDisplayState = ({
  fbMatch = null,
  metadata = null,
  createdAt = null,
  fbFetchOk = false,
  nowMs = Date.now(),
} = {}) => {
  let status = "Pending";
  let rejectReason = null;
  let utrId = metadata?.utrId || null;
  let paidAt = metadata?.paidAt || null;
  let refundedAt = metadata?.refundedAt || null;
  let deletedAt = metadata?.deletedAt || null;
  let updatedAt = metadata?.updatedAt || metadata?.lastUpdated || null;
  let fakeDetected = false;

  if (fbMatch) {
    if (isFakeRequestRecord(fbMatch)) {
      return {
        status: FAKE_REQUEST_STATUS,
        isFakeRequest: true,
        fakeDetected: true,
        rejectReason: fbMatch.rejectReason || metadata?.rejectReason || FAKE_REQUEST_REASON,
        utrId: fbMatch.utrId || utrId,
        paidAt: fbMatch.paidAt || paidAt,
        refundedAt: fbMatch.refundedAt || refundedAt,
        deletedAt: fbMatch.deletedAt || fbMatch.updatedAt || deletedAt,
        updatedAt: fbMatch.updatedAt || fbMatch.lastUpdated || updatedAt,
      };
    }

    status = fbMatch.status || "Pending";
    rejectReason = fbMatch.rejectReason || null;
    utrId = fbMatch.utrId || utrId;
    paidAt = fbMatch.paidAt || paidAt;
    refundedAt = fbMatch.refundedAt || refundedAt;
    updatedAt = fbMatch.updatedAt || fbMatch.lastUpdated || updatedAt;
    return {
      status,
      isFakeRequest: false,
      fakeDetected: false,
      rejectReason,
      utrId,
      paidAt,
      refundedAt,
      deletedAt,
      updatedAt,
    };
  }

  if (isFakeRequestRecord(metadata)) {
    return {
      status: FAKE_REQUEST_STATUS,
      isFakeRequest: true,
      fakeDetected: true,
      rejectReason: metadata?.rejectReason || FAKE_REQUEST_REASON,
      utrId,
      paidAt,
      refundedAt,
      deletedAt: metadata?.deletedAt || updatedAt,
      updatedAt,
    };
  }

  // Fallback for legacy requests that were hard-removed via `.remove()` before soft-delete tracking:
  // If Firebase query succeeded and the record is older than 15s and was still Pending, treat missing record as admin-deleted.
  const metaStatus = String(metadata?.status || "Pending").trim();
  const createdMs = createdAt ? new Date(createdAt).getTime() : NaN;
  const isOlderThanSyncGrace = !Number.isNaN(createdMs) && nowMs - createdMs > 15000;
  if (fbFetchOk && metaStatus === "Pending" && isOlderThanSyncGrace) {
    fakeDetected = true;
    return {
      status: FAKE_REQUEST_STATUS,
      isFakeRequest: true,
      fakeDetected: true,
      rejectReason: metadata?.rejectReason || FAKE_REQUEST_REASON,
      utrId,
      paidAt,
      refundedAt,
      deletedAt,
      updatedAt,
    };
  }

  return {
    status: metaStatus || "Pending",
    isFakeRequest: false,
    fakeDetected,
    rejectReason: metadata?.rejectReason || null,
    utrId,
    paidAt,
    refundedAt,
    deletedAt,
    updatedAt,
  };
};
