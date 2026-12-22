/**
 * Pure PayHere notification decision logic. No I/O and no trust in browser return URLs.
 */
export function evaluatePayhereNotification({ verified, statusCode, amount, currency, order, existingPaymentStatus }) {
  if (!verified || !order) return { shouldUpdate: false, paid: false, reason: "unverified_or_unknown_order" };
  if (String(existingPaymentStatus || "").toLowerCase() === "paid") {
    return { shouldUpdate: false, paid: true, reason: "already_paid" };
  }
  const received = Number(amount);
  const expected = Number(order.total);
  const amountMatches = Number.isFinite(received) && Number.isFinite(expected) &&
    Math.round(received * 100) === Math.round(expected * 100);
  if (!amountMatches || String(currency || "") !== "LKR") {
    return { shouldUpdate: true, paid: false, reason: "amount_or_currency_mismatch" };
  }
  if (String(statusCode) === "2") {
    return { shouldUpdate: true, paid: true, reason: "payment_confirmed" };
  }
  return { shouldUpdate: true, paid: false, reason: "gateway_reported_not_paid" };
}
