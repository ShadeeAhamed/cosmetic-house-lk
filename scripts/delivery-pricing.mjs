export const STANDARD_DELIVERY_FEE = 450;
export const FREE_DELIVERY_THRESHOLD = 20000;

// The threshold is strictly above LKR 20,000, as stated in the store offer.
export function calculateDeliveryFee(subtotal) {
  const amount = Number(subtotal);
  if (!Number.isFinite(amount) || amount < 0) throw new TypeError("Subtotal must be a non-negative number.");
  return amount > FREE_DELIVERY_THRESHOLD ? 0 : STANDARD_DELIVERY_FEE;
}
