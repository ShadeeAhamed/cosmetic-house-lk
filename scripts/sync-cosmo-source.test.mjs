import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSourceProduct, conservativeMatch, compareSnapshots } from "./sync-cosmo-source.mjs";

test("normalizes source and promotional prices without changing their values", () => {
  const product = normalizeSourceProduct({
    id: 10, handle: "serum", title: "Serum", vendor: "Anua",
    variants: [{ id: 11, sku: "A-1", price: "6525.00", compare_at_price: "7250.00", available: true }],
  });
  assert.equal(product.variants[0].sourcePrice, 6525);
  assert.equal(product.variants[0].sourceCompareAtPrice, 7250);
  assert.equal(product.variants[0].availability, "in_stock");
});

test("does not infer stock status when source does not expose it", () => {
  const product = normalizeSourceProduct({ id: 1, variants: [{ id: 2 }] });
  assert.equal(product.variants[0].availability, "unknown");
});

test("matches exact SKU first and does not guess from fuzzy names", () => {
  const source = normalizeSourceProduct({
    id: 1, handle: "serum", title: "Serum", vendor: "Anua",
    variants: [{ id: 2, sku: "SKU-1", price: "100" }],
  });
  assert.equal(conservativeMatch(source, [{ id: "p1", sku: "SKU-1" }]).method, "exact_sku");
  assert.equal(conservativeMatch(source, [{ id: "p2", sourceProductId: "1" }]).method, "exact_source_product_id");
  assert.equal(conservativeMatch(source, [{ id: "p3", sourceVariantId: "2" }]).method, "exact_source_variant_id");
  assert.equal(conservativeMatch(source, [{ name: "Serum", brand: "Anua", size: "Default Title" }]).status, "unmatched");
  assert.equal(conservativeMatch(source, [{ name: "Serum", brand: "Anua", size: "30ml" }]).status, "unmatched");
  assert.equal(conservativeMatch(source, [{ name: "Serum Plus", brand: "Anua", size: "Default Title" }]).status, "unmatched");
});

test("reports source price, compare-at and stock transitions", () => {
  const oldProduct = normalizeSourceProduct({
    id: 1, handle: "serum", title: "Serum", vendor: "Anua",
    variants: [{ id: 2, price: "100", compare_at_price: "120", available: true }],
  });
  const currentProduct = normalizeSourceProduct({
    id: 1, handle: "serum", title: "Serum", vendor: "Anua",
    variants: [{ id: 2, price: "90", compare_at_price: "120", available: false }],
  });
  const changes = compareSnapshots([oldProduct], [currentProduct]);
  assert.deepEqual(changes.map((change) => change.type), ["source_price_changed", "source_sold_out"]);
});
