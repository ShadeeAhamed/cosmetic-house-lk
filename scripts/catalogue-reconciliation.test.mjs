import test from "node:test";
import assert from "node:assert/strict";
import { reconcileCatalogue } from "./catalogue-reconciliation.mjs";

test("reports exact SKU match and informational price difference only", () => {
  const source = [{
    sourceProductId: "1", title: "Serum", vendor: "Anua",
    variants: [{ sku: "AN-1", sourcePrice: 1000, availability: "in_stock" }],
  }];
  const local = [{ id: "local-1", sku: "AN-1", name: "Serum", price: 1500 }];
  const report = reconcileCatalogue(source, local);
  assert.equal(report.matchedCount, 1);
  assert.equal(report.rows[0].priceDifference, 500);
  assert.equal(report.safety.retailPricesChanged, false);
  assert.equal(report.rows[0].note.includes("informational only"), true);
});

test("unmatched source product remains unmatched without guessing", () => {
  const report = reconcileCatalogue([{
    sourceProductId: "2", title: "Serum", vendor: "Anua",
    variants: [{ sourcePrice: 1000, availability: "unknown" }],
  }], [{ id: "local-2", name: "Serum", brand: "Anua", price: 1200 }]);
  assert.equal(report.unmatchedCount, 1);
  assert.equal(report.rows[0].status, "unmatched");
  assert.equal(report.safety.liveCatalogueChanged, false);
});

test("does not mutate either input catalogue", () => {
  const source = [{ sourceProductId: "3", title: "A", vendor: "B", variants: [] }];
  const local = [{ slug: "a", name: "A", price: 100 }];
  const beforeSource = structuredClone(source);
  const beforeLocal = structuredClone(local);
  reconcileCatalogue(source, local);
  assert.deepEqual(source, beforeSource);
  assert.deepEqual(local, beforeLocal);
});
