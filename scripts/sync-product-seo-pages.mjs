import { readFile, writeFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function formatRetailPrice(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid catalogue retail price.");
  return `LKR ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 }).format(amount)}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function isPlaceholder(value) {
  const text = String(value ?? "").trim();
  return !text || /listed as a (?:Beauty|product|item)|confirm availability, final supplier price|adds more choice to the Cosmetic House catalog|can be paired into a guided routine|supplier-approved product image slot|customers looking for this product type|use according to product label directions|patch test when trying a new cosmetic product|pair with a simple routine and avoid adding too many active product steps at once/i.test(text);
}

function productSummary(product) {
  if (!isPlaceholder(product.description)) return product.description.trim();
  return `Explore ${product.name} by ${product.brand || "this brand"} at Cosmetic House.lk. Contact us to confirm current availability and product details before ordering.`;
}

function detailCopy(product) {
  const benefits = Array.isArray(product.benefits) ? product.benefits.filter((item) => !isPlaceholder(item)) : [];
  const benefitText = benefits.length
    ? benefits.map(escapeHtml).join(", ")
    : "Verified product-specific benefits are not available in our catalogue yet. Please check the product packaging or contact us for confirmed details.";
  const bestFor = isPlaceholder(product.bestFor)
    ? "Check the manufacturer's product information and contact us if you need help choosing for your skin type or routine."
    : product.bestFor;
  const useWith = isPlaceholder(product.useWith)
    ? "Ask us to help check compatibility with your existing routine before combining active ingredients."
    : product.useWith;
  const routine = isPlaceholder(product.routine)
    ? "Follow the directions on the product packaging. Patch test new skincare products and stop use if irritation occurs."
    : product.routine;
  return { benefitText, bestFor, useWith, routine };
}

function replaceElementText(html, tag, className, value) {
  const escapedClass = className.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(<${tag}\\b[^>]*class=["'][^"']*\\b${escapedClass}\\b[^"']*["'][^>]*>)[\\s\\S]*?(</${tag}>)`, "i");
  return html.replace(pattern, (_match, open, close) => `${open}${escapeHtml(value)}${close}`);
}

function replaceMetaContent(html, selector, value) {
  const escaped = escapeHtml(value);
  const pattern = new RegExp(`(<meta\\b(?=[^>]*\\b${selector})[^>]*\\bcontent=["'])[^"']*(["'][^>]*>)`, "i");
  return html.replace(pattern, `$1${escaped}$2`);
}

function replaceJsonLd(html, product, price, canonical, imageUrl, description) {
  return html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/i, (_match, open, raw, close) => {
    let data;
    try { data = JSON.parse(raw); } catch { throw new Error(`Invalid product JSON-LD for ${product.slug}`); }
    data.name = product.name;
    data.brand = { "@type": "Brand", name: product.brand || "Cosmetic House" };
    data.image = [imageUrl];
    data.description = description;
    data.category = product.category || product.type || "Beauty";
    data.sku = product.slug;
    data.url = canonical;
    data.offers = {
      ...(data.offers || {}),
      "@type": "Offer",
      url: canonical,
      priceCurrency: "LKR",
      price,
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Store", name: "Cosmetic House.lk" },
    };
    delete data.offers.availability;
    return open + JSON.stringify(data) + close;
  });
}

export function syncProductPageHtml(html, product) {
  const price = Number(product?.price);
  if (!product?.slug || !product?.name || !Number.isFinite(price) || price < 0) {
    throw new Error(`Invalid catalogue product: ${product?.slug || "unknown product"}`);
  }

  const name = String(product.name).trim();
  const brand = String(product.brand || "Cosmetic House").trim();
  const category = String(product.category || product.type || "Beauty").trim();
  const canonical = `https://cosmetichouse.com.lk/products/${encodeURIComponent(product.slug)}.html`;
  const imagePath = String(product.image || `assets/products/${product.slug}.jpg`).replace(/^\/+/, "");
  const imageUrl = `https://cosmetichouse.com.lk/${imagePath}`;
  const description = productSummary(product);
  const details = detailCopy(product);
  const title = `${name} in Sri Lanka | ${brand} | Cosmetic House.lk`;
  let output = html;

  output = output.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  output = output.replace(/(<link rel="canonical" href=")[^"]*(")/i, `$1${canonical}$2`);
  output = replaceMetaContent(output, 'name="description"', description);
  output = replaceMetaContent(output, 'property="og:title"', title);
  output = replaceMetaContent(output, 'property="og:description"', description);
  output = replaceMetaContent(output, 'property="og:image"', imageUrl);
  output = replaceJsonLd(output, product, price, canonical, imageUrl, description);

  output = output.replace(/(<div class="seo-product-image">[\s\S]*?<img\b[^>]*\bsrc=")[^"]*(")/i, (_match, prefix, suffix) => `${prefix}../${imagePath}${suffix}`);
  output = output.replace(/(<div class="seo-product-image">[\s\S]*?<img\b[^>]*\balt=")[^"]*(")/i, (_match, prefix, suffix) => `${prefix}${escapeHtml(name)} at Cosmetic House.lk${suffix}`);
  output = output.replace(/(<nav class="breadcrumb">[\s\S]*?<span>)[^<]*(<\/span>)/i, `$1${escapeHtml(name)}$2`);
  output = output.replace(/(<p class="eyebrow">)[\s\S]*?(<\/p>)/i, `$1${escapeHtml(brand)} / ${escapeHtml(category)}$2`);
  output = output.replace(/(<h1>)[\s\S]*?(<\/h1>)/i, `$1${escapeHtml(name)}$2`);
  output = output.replace(/(<div class="seo-product-copy">[\s\S]*?<h1>[\s\S]*?<\/h1>\s*<p>)[\s\S]*?(<\/p>)/i, `$1${escapeHtml(description)}$2`);
  const viewProductHref = `../index.html#product/${encodeURIComponent(product.slug)}`;
  const viewProductLink = /<a class="button primary" href="[^"]*">View product<\/a>/i;
  const shopAllLink = /<a class="button secondary" href="[^"]*">Shop all beauty<\/a>/i;
  if (!viewProductLink.test(output) || !shopAllLink.test(output)) {
    throw new Error(`Product navigation links are missing for ${product.slug}`);
  }
  output = output.replace(viewProductLink, `<a class="button primary" href="${viewProductHref}">View product</a>`);
  output = output.replace(shopAllLink, '<a class="button secondary" href="../index.html#shop">Shop all beauty</a>');
  output = replaceElementText(output, "strong", "seo-price", formatRetailPrice(price));

  const replacements = [
    ["Why use it", details.benefitText],
    ["Best for", details.bestFor],
    ["How to use", details.routine],
    ["Best to use with", details.useWith],
  ];
  for (const [heading, value] of replacements) {
    const safeHeading = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(<article>\\s*<strong>${safeHeading}</strong>\\s*<p>)[\\s\\S]*?(</p>\\s*</article>)`, "i");
    output = output.replace(pattern, `$1${escapeHtml(value)}$2`);
  }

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
    /(<a class="seo-list-card" href="products\/([^"]+)\.html">[\s\S]*?<span>)[^<]*(<\/span>\s*<strong>)/g,
    (full, prefix, slug, suffix) => {
      const product = productsBySlug.get(slug);
      if (!product) return full;
      matched += 1;
      return `${prefix}${escapeHtml(product.brand || "Cosmetic House")}${suffix}`;
    },
  ).replace(
    /(<a class="seo-list-card" href="products\/([^"]+)\.html">[\s\S]*?<small>)[^<]*(<\/small><\/a>)/g,
    (full, prefix, slug, suffix) => {
      const product = productsBySlug.get(slug);
      if (!product) return full;
      return `${prefix}${formatRetailPrice(product.price)} - ${escapeHtml(product.category || product.type || "Beauty")}${suffix}`;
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
  if (result.matched === 0) throw new Error("No SEO product listing cards matched the catalogue slugs.");
  if (result.html !== listing) await writeFile(listingPath, result.html, "utf8");

  return { products: products.length, pagesChanged, listingCardsUpdated: result.matched };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  syncProductSeoPages()
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
