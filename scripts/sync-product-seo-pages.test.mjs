import test from "node:test";
import assert from "node:assert/strict";
import { formatRetailPrice, syncProductPageHtml, syncProductListingHtml } from "./sync-product-seo-pages.mjs";

test("formats current catalogue retail prices in LKR", () => {
  assert.equal(formatRetailPrice(11025), "LKR 11,025");
});

test("syncs catalogue data across product page metadata, image, schema, and price", () => {
  const html = `<!doctype html><html><head><title>Old title</title>
  <meta name="description" content="Old description" />
  <link rel="canonical" href="https://cosmetichouse.com.lk/products/test-serum.html" />
  <meta property="og:title" content="Old title" />
  <meta property="og:description" content="Old description" />
  <meta property="og:image" content="https://cosmetichouse.com.lk/old.jpg" />
  <script type="application/ld+json">{"@type":"Product","name":"Old name","offers":{"@type":"Offer","priceCurrency":"LKR","price":3955,"availability":"https://schema.org/InStock"}}</script></head>
  <body><header><img src="../cosmetic-house-logo.jpeg" alt="Cosmetic House logo" /></header><nav class="breadcrumb"><span>Old name</span></nav>
  <div class="seo-product-image"><img src="../old.jpg" alt="Old name" /></div>
  <div class="seo-product-copy"><p class="eyebrow">Old brand / Old category</p><h1>Old name</h1><p>Old summary</p><strong class="seo-price">LKR 3,955</strong>
  <div class="koko-installment seo-koko"><span>Or pay in 3 x LKR 1,319 with KOKO</span></div><div class="seo-actions"><a class="button primary" href="../index.html#product/old">View product</a><a class="button secondary" href="../index.html#shop">Shop all beauty</a></div></div>
  <section><article><strong>Why use it</strong><p>Old benefits</p></article>
  <article><strong>Best for</strong><p>Old best for</p></article>
  <article><strong>How to use</strong><p>Old use</p></article>
  <article><strong>Best to use with</strong><p>Old pairing</p></article></section></body></html>`;
  const product = {
    slug:"test-serum", name:"Test Serum", brand:"Test Brand", category:"Serums",
    image:"assets/products/test-serum.jpg", price:5150,
    description:"A verified lightweight serum description.",
    benefits:["Supports a simple skincare routine"], bestFor:"Normal to combination skin.",
    routine:"Apply as directed on the label.", useWith:"Pair with a gentle moisturiser.",
  };
  const updated = syncProductPageHtml(html, product);
  assert.match(updated, /Test Serum in Sri Lanka/);
  assert.match(updated, /A verified lightweight serum description/);
  assert.match(updated, /assets\/products\/test-serum\.jpg/);
  assert.match(updated, /"price":5150/);
  assert.match(updated, /href="\.\.\/index\.html#product\/test-serum">View product<\/a>/);
  assert.match(updated, /href="\.\.\/index\.html#shop">Shop all beauty<\/a>/);
  assert.match(updated, /LKR 5,150/);
  assert.match(updated, /KOKO payments coming soon/);
  assert.doesNotMatch(updated, /Or pay in 3/);
  assert.doesNotMatch(updated, /schema\.org\/InStock/);
  assert.match(updated, /Supports a simple skincare routine/);
});

test("replaces placeholder catalogue copy with safe, non-invented product guidance", () => {
  const html = `<title>Old</title><meta name="description" content="Old" />
  <link rel="canonical" href="https://cosmetichouse.com.lk/products/test.html" />
  <meta property="og:title" content="Old" /><meta property="og:description" content="Old" />
  <meta property="og:image" content="old" />
  <script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":100}}</script>
  <nav class="breadcrumb"><span>Old</span></nav><img src="../old.jpg" alt="Old" />
  <p class="eyebrow">Old</p><h1>Old</h1><p>Old</p><strong class="seo-price">LKR 100</strong>
  <div class="koko-installment seo-koko"><span>Old</span></div>
  <div class="seo-actions"><a class="button primary" href="../index.html#product/old">View product</a><a class="button secondary" href="../index.html#shop">Shop all beauty</a></div>
  <article><strong>Why use it</strong><p>Old</p></article>
  <article><strong>Best for</strong><p>Old</p></article>
  <article><strong>How to use</strong><p>Old</p></article>
  <article><strong>Best to use with</strong><p>Old</p></article>`;
  const updated = syncProductPageHtml(html, {
    slug:"test", name:"Test Item", brand:"Test Brand", category:"Beauty", price:100,
    description:"Test Item is listed as a Beauty item. Confirm availability, final supplier price, and suitability before accepting payment.",
    benefits:["Adds more choice to the Cosmetic House catalog","Can be paired into a guided routine"],
    bestFor:"Customers looking for this product type. Ask skin type, routine, and concern before recommending.",
    routine:"Use according to product label directions. Patch test when trying a new cosmetic product.",
    useWith:"Pair with a simple routine and avoid adding too many active product steps at once.",
  });
  assert.match(updated, /Contact us to confirm current availability and product details/);
  assert.match(updated, /Verified product-specific benefits are not available/);
  assert.match(updated, /Follow the directions on the product packaging/);
  assert.doesNotMatch(updated, /Adds more choice to the Cosmetic House catalog/);
});

test("syncs SEO listing brand and price to the catalogue", () => {
  const html = '<a class="seo-list-card" href="products/test-serum.html"><span>Old Brand</span><strong>Test Serum</strong><small>LKR 3,955 - Serum</small></a>';
  const products = new Map([["test-serum", { brand:"Test Brand", price:5150, category:"Serums" }]]);
  const result = syncProductListingHtml(html, products);
  assert.equal(result.matched, 1);
  assert.match(result.html, /<span>Test Brand<\/span>/);
  assert.match(result.html, /LKR 5,150 - Serums/);
});
