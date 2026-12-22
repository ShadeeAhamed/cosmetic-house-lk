#!/usr/bin/env node
/**
 * Safe CosmoCosmetic source snapshot.
 *
 * Reads Shopify's publicly exposed products.json feed where permitted and
 * writes a timestamped source snapshot. It deliberately does NOT update
 * catalog-data.json, Cosmetic House retail prices, stock, or Shopify.
 *
 * Usage:
 *   node scripts/sync-cosmo-source.mjs
 *   node scripts/sync-cosmo-source.mjs --output=./tmp/cosmo-source.json
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BASE_URL = "https://cosmocosmetic.lk/products.json?limit=250";
const DEFAULT_OUTPUT = "source-data/cosmocosmetic-latest.json";
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_PAGES = 100;

function parseArgs(argv) {
  const outputArg = argv.find((arg) => arg.startsWith("--output="));
  return { outputPath: outputArg ? outputArg.slice("--output=".length) : DEFAULT_OUTPUT };
}

function normalizeText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

function finitePrice(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function stockForVariant(variant) {
  if (variant?.available === true) return "in_stock";
  if (variant?.available === false) return "sold_out";
  return "unknown";
}

export function normalizeSourceProduct(product) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const images = Array.isArray(product?.images) ? product.images : [];
  const options = Array.isArray(product?.options) ? product.options : [];

  return {
    source: "cosmocosmetic.lk",
    sourceProductId: product?.id == null ? null : String(product.id),
    handle: normalizeText(product?.handle),
    title: normalizeText(product?.title),
    vendor: normalizeText(product?.vendor),
    productType: normalizeText(product?.product_type),
    tags: Array.isArray(product?.tags) ? product.tags.map(normalizeText).filter(Boolean) : [],
    sourceUrl: product?.handle ? `https://cosmocosmetic.lk/products/${encodeURIComponent(product.handle)}` : null,
    options: options.map((option) => ({
      name: normalizeText(option?.name),
      values: Array.isArray(option?.values) ? option.values.map(normalizeText) : [],
    })),
    variants: variants.map((variant) => ({
      sourceVariantId: variant?.id == null ? null : String(variant.id),
      sku: normalizeText(variant?.sku) || null,
      title: normalizeText(variant?.title),
      option1: normalizeText(variant?.option1),
      option2: normalizeText(variant?.option2),
      option3: normalizeText(variant?.option3),
      sourcePrice: finitePrice(variant?.price),
      sourceCompareAtPrice: finitePrice(variant?.compare_at_price),
      currency: "LKR",
      availability: stockForVariant(variant),
      inventoryQuantity: Number.isFinite(Number(variant?.inventory_quantity))
        ? Number(variant.inventory_quantity)
        : null,
      inventoryManagement: normalizeText(variant?.inventory_management) || null,
    })),
    images: images.map((image) => ({
      id: image?.id == null ? null : String(image.id),
      url: normalizeText(image?.src) || null,
      alt: normalizeText(image?.alt) || null,
    })),
    observedAt: new Date().toISOString(),
  };
}

export async function fetchAllSourceProducts({ fetchImpl = fetch, baseUrl = BASE_URL } = {}) {
  const products = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = new URL(baseUrl);
    url.searchParams.set("page", String(page));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { Accept: "application/json", "User-Agent": "CosmeticHouseLK-SourceMonitor/1.0" },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) throw new Error(`CosmoCosmetic source returned HTTP ${response.status} on page ${page}`);
    const payload = await response.json();
    if (!payload || !Array.isArray(payload.products)) {
      throw new Error(`CosmoCosmetic returned an unexpected response on page ${page}`);
    }
    if (payload.products.length === 0) return products;
    products.push(...payload.products);
    if (payload.products.length < 250) return products;
  }
  throw new Error(`Source pagination exceeded safety limit of ${MAX_PAGES} pages`);
}

function readPreviousCatalog(path) {
  return readFile(path, "utf8")
    .then((text) => JSON.parse(text))
    .catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
}

export function conservativeMatch(sourceProduct, cosmeticHouseProducts = []) {
  const sourceVariants = sourceProduct.variants || [];
  for (const local of cosmeticHouseProducts) {
    const localSku = normalizeText(local.sku).toLowerCase();
    if (localSku && sourceVariants.some((variant) => variant.sku?.toLowerCase() === localSku)) {
      return { status: "matched", method: "exact_sku", localId: local.id || local.slug || local.handle };
    }
  }
  for (const local of cosmeticHouseProducts) {
    const localProductId = normalizeText(local.sourceProductId || local.source_product_id);
    const localVariantIds = Array.isArray(local.sourceVariantIds || local.source_variant_ids)
      ? (local.sourceVariantIds || local.source_variant_ids).map((id) => normalizeText(id))
      : [normalizeText(local.sourceVariantId || local.source_variant_id)].filter(Boolean);
    const matchedVariant = sourceVariants.find((variant) =>
      variant.sourceVariantId && localVariantIds.includes(variant.sourceVariantId)
    );
    if (localProductId && localProductId === sourceProduct.sourceProductId) {
      return { status: "matched", method: "exact_source_product_id", localId: local.id || local.slug || local.handle };
    }
    if (matchedVariant) {
      return { status: "matched", method: "exact_source_variant_id", localId: local.id || local.slug || local.handle };
    }
  }
  for (const local of cosmeticHouseProducts) {
    const localHandle = normalizeText(local.sourceHandle || local.source_handle || local.handle).toLowerCase();
    if (localHandle && localHandle === sourceProduct.handle.toLowerCase()) {
      return { status: "matched", method: "exact_handle", localId: local.id || local.slug || local.handle };
    }
  }
  const sourceKey = `${sourceProduct.vendor}| ${sourceProduct.title}`.toLowerCase().replace(/\s+/g, " ").trim();
  const exact = cosmeticHouseProducts.filter((local) => {
    const localBrand = normalizeText(local.brand || local.vendor).toLowerCase();
    const localName = normalizeText(local.name || local.title).toLowerCase();
    const localSize = normalizeText(local.size || local.variant || "").toLowerCase();
    const sourceVariant = normalizeText(sourceVariants[0]?.title).toLowerCase();
    const sourceSize = sourceVariant && sourceVariant !== "default title"
      ? sourceVariant
      : "";
    // Brand + exact name alone is not enough: require an explicitly verified
    // size/variant on both sides before accepting this lower-priority match.
    return Boolean(localSize && sourceSize)
      && localBrand === normalizeText(sourceProduct.vendor).toLowerCase()
      && localName === normalizeText(sourceProduct.title).toLowerCase()
      && localSize === sourceSize;
  });
  if (exact.length === 1) {
    return { status: "matched", method: "exact_brand_name_variant", localId: exact[0].id || exact[0].slug || exact[0].handle };
  }
  return { status: "unmatched", reason: exact.length > 1 ? "ambiguous_local_matches" : "no_verified_match", sourceKey };
}

export function compareSnapshots(previous = [], current = []) {
  const oldById = new Map(previous.map((product) => [product.sourceProductId, product]));
  const changes = [];
  for (const product of current) {
    const old = oldById.get(product.sourceProductId);
    if (!old) {
      changes.push({ type: "new_source_product", sourceProductId: product.sourceProductId, title: product.title });
      continue;
    }
    const oldVariantById = new Map((old.variants || []).map((v) => [v.sourceVariantId, v]));
    for (const variant of product.variants || []) {
      const prior = oldVariantById.get(variant.sourceVariantId);
      if (!prior) continue;
      if (prior.sourcePrice !== variant.sourcePrice) {
        changes.push({ type: "source_price_changed", title: product.title, variant: variant.title, previous: prior.sourcePrice, current: variant.sourcePrice });
      }
      if (prior.sourceCompareAtPrice !== variant.sourceCompareAtPrice) {
        changes.push({ type: "source_compare_at_price_changed", title: product.title, variant: variant.title, previous: prior.sourceCompareAtPrice, current: variant.sourceCompareAtPrice });
      }
      if (prior.availability !== variant.availability && variant.availability !== "unknown") {
        changes.push({ type: variant.availability === "sold_out" ? "source_sold_out" : "source_restocked", title: product.title, variant: variant.title, previous: prior.availability, current: variant.availability });
      }
    }
  }
  return changes;
}

async function main() {
  const { outputPath } = parseArgs(process.argv.slice(2));
  const products = (await fetchAllSourceProducts()).map(normalizeSourceProduct);
  const absoluteOutput = resolve(outputPath);
  const previous = await readPreviousCatalog(absoluteOutput);
  const changes = compareSnapshots(previous, products);
  await mkdir(dirname(absoluteOutput), { recursive: true });
  await writeFile(absoluteOutput, `${JSON.stringify(products, null, 2)}\n`, "utf8");
  const report = {
    source: "https://cosmocosmetic.lk",
    capturedAt: new Date().toISOString(),
    productCount: products.length,
    changesAgainstPreviousSnapshot: changes,
    note: "Source-only snapshot. Cosmetic House retail catalogue, stock, and Shopify were not modified.",
    output: absoluteOutput,
  };
  console.log(JSON.stringify(report, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, source: "https://cosmocosmetic.lk", error: error.message }));
    process.exitCode = 1;
  });
}
