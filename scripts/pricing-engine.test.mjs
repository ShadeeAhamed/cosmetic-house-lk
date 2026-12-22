import test from "node:test";
import assert from "node:assert/strict";
import { proposeRetailPrice, buildPricingProposals } from "./pricing-engine.mjs";

test("percentage markup creates a proposal and never approves or writes it", () => {
  const result = proposeRetailPrice({ sourceCost: 1000, method: "percentage_markup", markupPercent: 30, roundTo: 50 });
  assert.equal(result.proposedPrice, 1300);
  assert.equal(result.grossProfit, 300);
  assert.equal(result.status, "needs_owner_approval");
  assert.equal(result.approved, false);
  assert.equal(result.writesLiveCatalogue, false);
  assert.equal(result.writesShopify, false);
});

test("fixed markup is rounded upward to the configured increment", () => {
  const result = proposeRetailPrice({ sourceCost: 1000, method: "fixed_markup", fixedMarkup: 225, roundTo: 100 });
  assert.equal(result.proposedPrice, 1300);
});

test("target margin calculates price from margin, not markup", () => {
  const result = proposeRetailPrice({ sourceCost: 1000, method: "target_margin", targetMarginPercent: 25 });
  assert.equal(result.proposedPrice, 1334);
  assert.ok(result.grossMarginPercent >= 25);
});

test("rejects a proposal below the minimum gross margin", () => {
  assert.throws(() => proposeRetailPrice({
    sourceCost: 1000, method: "fixed_markup", fixedMarkup: 100, minimumMarginPercent: 20,
  }), /minimum gross margin/);
});

test("rejects invalid costs and margins", () => {
  assert.throws(() => proposeRetailPrice({ sourceCost: 0, method: "fixed_markup" }), /sourceCost/);
  assert.throws(() => proposeRetailPrice({ sourceCost: 100, method: "target_margin", targetMarginPercent: 100 }), /between 0 and 100/);
});

test("builds proposals without mutating input products", () => {
  const products = [{ slug: "serum", name: "Serum", sourcePrice: 500 }];
  const before = structuredClone(products);
  const result = buildPricingProposals(products, { method: "percentage_markup", markupPercent: 20 });
  assert.equal(result[0].proposedPrice, 600);
  assert.deepEqual(products, before);
});
