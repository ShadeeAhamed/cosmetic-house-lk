import test from "node:test";
import assert from "node:assert/strict";
import { formatRetailPrice, syncProductPageHtml, syncProductListingHtml } from "./sync-product-seo-pages.mjs";

test("formats current catalogue retail prices in LKR", () => {
  assert.equal(formatRetailPrice(11025), "LKR 11,025");
});

test("syncs SEO product price and removes inactive KOKO and unverified stock claims", () => {
  const html = `<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","priceCurrency":"LKR","price":3955,"availability":"https://schema.org/InStock","itemCondition":"https://schema.org/NewCondition"}}</script>
  <strong class="seo-price">LKR 3,955</strong>
  <div class="koko-installment seo-koko"><span>Or pay in 3 x LKR 1,319 with KOKO</span></div>`;
  const updated = syncProductPageHtml(html, { slug:"test-serum", price:5150 });
  assert.match(updated, /"price":5150/);
  assert.match(updated, /LKR 5,150/);
  assert.match(updated, /KOKO payments coming soon/);
  assert.doesNotMatch(updated, /Or pay in 3/);
  assert.doesNotMatch(updated, /schema\.org\/InStock/);
});

test("syncs SEO listing price to the same catalogue value", () => {
  const html = '<a class="seo-list-card" href="products/test-serum.html"><span>Brand</span><strong>Test Serum</strong><small>LKR 3,955 - Serum</small></a>';
  const products = new Map([["test-serum", { price:5150, category:"Serums" }]]);
  const result = syncProductListingHtml(html, products);
  assert.equal(result.matched, 1);
  assert.match(result.html, /LKR 5,150 - Serums/);
});
