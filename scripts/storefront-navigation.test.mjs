import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
const [catalogue, listing, index, script, productFiles] = await Promise.all([
  readFile(new URL("../catalog-data.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("../products.html", import.meta.url), "utf8"),
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../script.js", import.meta.url), "utf8"),
  readdir(new URL("../products/", import.meta.url)),
]);
const slugs = catalogue.map((product) => product.slug);
const pageFiles = new Set(productFiles.filter((file) => file.endsWith(".html")));
const listingSlugs = [...listing.matchAll(/href="products\/([^"]+)\.html"/g)].map((match) => match[1]);

test("every catalogue product appears once in the All Products directory", () => {
  assert.equal(new Set(slugs).size, catalogue.length, "catalogue slugs must be unique");
  assert.equal(new Set(listingSlugs).size, listingSlugs.length, "directory must not contain duplicate product links");
  assert.deepEqual([...listingSlugs].sort(), [...slugs].sort());
});

test("every catalogue product has a dedicated static product page", () => {
  const missing = slugs.filter((slug) => !pageFiles.has(`${slug}.html`));
  assert.deepEqual(missing, []);
});

test("all static product pages return to the matching product detail and the full shop", async () => {
  const failures = [];
  for (const product of catalogue) {
    const html = await readFile(join(new URL("../products/", import.meta.url).pathname, `${product.slug}.html`), "utf8");
    const viewHref = `href="../index.html#product/${encodeURIComponent(product.slug)}"`;
    if (!html.includes(viewHref)) failures.push(`${product.slug}: missing View product route`);
    if (!html.includes('href="../index.html#shop"')) failures.push(`${product.slug}: missing Shop all beauty route`);
    if (!html.includes('href="../index.html#top"') && !html.includes('href="../index.html"')) failures.push(`${product.slug}: missing home route`);
  }
  assert.deepEqual(failures, []);
});

test("storefront cards and search suggestions use dedicated product URLs", () => {
  assert.match(script, /return `products\/\$\{encodeURIComponent\(String\(product\.slug/);
  assert.match(script, /href="\$\{productPageUrl\(product\)\}"/);
  assert.match(script, /function openInitialProductFromHash\(\)/);
  assert.match(script, /decodeURIComponent\(slug\)/);
});

test("Back to shop closes the in-app product view and clears the product hash", () => {
  assert.match(index, /data-product-page hidden/);
  assert.match(index, /data-back-shop/);
  assert.match(script, /document\.querySelector\("\[data-back-shop\]"\)\.addEventListener/);
  assert.match(script, /productPage\.hidden = true/);
  assert.match(script, /document\.body\.classList\.remove\("product-mode"\)/);
  assert.match(script, /history\.replaceState\(null, "", "#top"\)/);
});

test("category and brand links resolve to the live storefront filter instead of missing SEO anchors", () => {
  assert.match(script, /function categoryPageUrl\(category\)[\s\S]*?index\.html\?category=\$\{encodeURIComponent\(category\)\}#shop/);
  assert.match(script, /function brandPageUrl\(brand\)[\s\S]*?index\.html\?brand=\$\{encodeURIComponent\(brand\)\}#shop/);
  assert.match(script, /function applyCatalogRouteFromUrl\(\)/);
  assert.match(script, /params\.get\("category"\)/);
  assert.match(script, /params\.get\("brand"\)/);
  assert.match(script, /applyCatalogRouteFromUrl\(\);/);
});

test("product stickers show real catalogue categories instead of fabricated popularity labels", () => {
  const tagSource = script.match(/function productTag\(product\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(tagSource, "productTag function should exist");
  const productTag = new Function(`${tagSource}; return productTag;`)();
  assert.equal(productTag({ category:"Best Moving", type:"Beauty" }), "Best Moving");
});

test("skincare masks are not incorrectly described as hair-care products", () => {
  const noteSource = script.match(/function productDisplayNote\(product\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(noteSource, "productDisplayNote function should exist");
  const productDisplayNote = new Function(
    "productText",
    `${noteSource}; return productDisplayNote;`,
  )((product) => `${product.name} ${product.category} ${product.type}`.toLowerCase());
  const skincareMask = productDisplayNote({
    name:"Beauty of Joseon Ground Rice and Honey Glow Mask",
    category:"Best Moving",
    type:"Beauty",
    note:"Beauty selected for Cosmetic House LK customers.",
  });
  const hairOil = productDisplayNote({
    name:"Mielle Rosemary Mint Scalp Hair Oil",
    category:"Hair Care",
    type:"Hair",
    note:"Beauty selected for Cosmetic House LK customers.",
  });
  assert.match(skincareMask, /treatment mask/);
  assert.doesNotMatch(skincareMask, /hair-care/);
  assert.match(hairOil, /hair-care/);
});

test("all 386 static product pages match catalogue prices and safe payment messaging", async () => {
  const failures = [];
  for (const product of catalogue) {
    const html = await readFile(join(new URL("../products/", import.meta.url).pathname, `${product.slug}.html`), "utf8");
    const expectedPrice = `LKR ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 }).format(product.price)}`;
    if (!html.includes(`<strong class="seo-price">${expectedPrice}</strong>`)) failures.push(`${product.slug}: visible price mismatch`);
    if (!html.includes("KOKO payments coming soon")) failures.push(`${product.slug}: missing inactive KOKO notice`);
    if (/Or pay in 3\s*x\s*LKR|schema\.org\/InStock/.test(html)) failures.push(`${product.slug}: unverified payment or stock claim`);
    const schemaText = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
    try {
      const schema = JSON.parse(schemaText || "null");
      if (Number(schema?.offers?.price) !== Number(product.price)) failures.push(`${product.slug}: structured price mismatch`);
      if (schema?.offers?.availability) failures.push(`${product.slug}: unverified schema availability`);
    } catch {
      failures.push(`${product.slug}: invalid product structured data`);
    }
  }
  assert.deepEqual(failures, []);
});

test("product URLs preserve trademark symbols through URL encoding", () => {
  const urlSource = script.match(/function productPageUrl\(product\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(urlSource, "productPageUrl function should exist");
  const productPageUrl = new Function(`${urlSource}; return productPageUrl;`)();
  assert.equal(
    productPageUrl({ slug:"sol-de-janeiro-beija-flor™-jet-set" }),
    "products/sol-de-janeiro-beija-flor%E2%84%A2-jet-set.html",
  );
  assert.equal(
    productPageUrl({ slug:"vaseline®-intensive-care-cocoa-radiant-gel-oil-200ml" }),
    "products/vaseline%C2%AE-intensive-care-cocoa-radiant-gel-oil-200ml.html",
  );
});
