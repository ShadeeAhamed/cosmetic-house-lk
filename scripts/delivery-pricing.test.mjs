import test from "node:test";
import assert from "node:assert/strict";
import { calculateDeliveryFee } from "./delivery-pricing.mjs";

test("charges standard delivery at and below LKR 20,000", () => {
  assert.equal(calculateDeliveryFee(0), 450);
  assert.equal(calculateDeliveryFee(20000), 450);
  assert.equal(calculateDeliveryFee(19999), 450);
});

test("waives delivery only when subtotal is above LKR 20,000", () => {
  assert.equal(calculateDeliveryFee(20001), 0);
  assert.equal(calculateDeliveryFee(35000), 0);
});

test("rejects invalid subtotals", () => {
  assert.throws(() => calculateDeliveryFee(-1), /non-negative/);
  assert.throws(() => calculateDeliveryFee(Number.NaN), /non-negative/);
});
