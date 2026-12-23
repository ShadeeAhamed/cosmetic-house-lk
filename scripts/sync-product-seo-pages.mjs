import { readFile, writeFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function formatRetailPrice(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid catalogue retail price.");
  return `LKR ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 }).format(amount)}`;
}

export function syncProductPageHtml(html, product) {
  const price = Number(product?.price);
  if (!Number.isFinite(price) || price < 0) throw new Error(`Invalid price for ${product?.slug || "product"}`);
  let output = html;
  let schemaPriceUpdated = false;

  output = output.replace(
    /("offers"\s*:\s*\{[^}]*?"price"\s*:\s*)\d+(?:\.\d+)?/,
    (_match, prefix) => { schemaPriceUpdated = true; return `${prefix}${price}`; },
  );
  if (!schemaPriceUpdated) throw new Error(`Product offer price not found for ${product.slug}`);

  output = output.replace(
    /(<strong class="seo-price">)[^<]*(<\/strong>)/,
    `$1${formatRetailPrice(price)}$2`,
  );

  output = output.replace(
    /<div class="koko-installment seo-koko">[\s\S]*?<\/div>/,
    '<div class="koko-installment seo-koko"><span>KOKO payments coming soon</span></div>',
  );

  output = output
    .replace(/,"availability":"https:\/\/schema\.org\/InStock"/g, "")
    .replace(/"availability":"https:\/\/schema\.org\/InStock",/g, "");

  if (/Or pay in 3\s*x\s*LKR|schema\.org\/InStock/.test(output)) {
    throw new Error(`Inactive payment or unverified stock claim remains in ${product.slug}`);
  }
  return output;
}

export function syncProductListingHtml(html, productsBySlug) {
  let matched = 0;
  const output = html.replace(
    /(<a class="seo-list-card" href="products\/([^"]+)\.html">[\s\S]*?<small>)[^<]*(<\/small><\/a>)/g,
    (full, prefix, slug, suffix) => {
      const product = productsBySlug.get(slug);
      if (!product) return full;
      matched += 1;
      return `${prefix}${formatRetailPrice(product.price)} - ${product.category || product.type || "Beauty"}${suffix}`;
    },
  );
  return { html: output, matched };
}

export async function syncProductSeoPages({ root = process.cwd() } = {}) {
  const cataloguePath = resolve(root, "catalog-data.json");
  const productsDir = resolve(root, "products");
  const listingPath = resolve(root, "products.html");
  const products = JSON.parse(await readFile(cataloguePath, "utf8"));
  if (!Array.isArray(products) || !products.length) throw new Error("Product catalogue is empty or invalid.");

  const bySlug = new Map(products.map(product => [String(product.slug || ""), product]));
  if (bySlug.size !== products.length || bySlug.has("")) throw new Error("Product catalogue contains missing or duplicate slugs.");

  const files = (await readdir(productsDir)).filter(file => file.endsWith(".html"));
  const missing = products.filter(product => !files.includes(`${product.slug}.html`));
  if (missing.length) throw new Error(`Missing SEO product pages: ${missing.slice(0, 5).map(p=>p.slug).join(", ")}`);

  let pagesChanged = 0;
  for (const product of products) {
    const path = join(productsDir, `${product.slug}.html`);
    const current = await readFile(path, "utf8");
    const updated = syncProductPageHtml(current, product);
    if (updated !== current) {
      await writeFile(path, updated, "utf8");
      pagesChanged += 1;
    }
  }

  const listing = await readFile(listingPath, "utf8");
  const result = syncProductListingHtml(listing, bySlug);
  if (result.matched !== products.length) {
    throw new Error(`Expected ${products.length} SEO listing cards, matched ${result.matched}.`);
  }
  if (result.html !== listing) await writeFile(listingPath, result.html, "utf8");

  return { products: products.length, pagesChanged, listingCardsUpdated: result.matched };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  syncProductSeoPages()
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
