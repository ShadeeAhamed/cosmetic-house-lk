import { mkdir, stat, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

// Image-only legacy utility. It intentionally does not generate or overwrite
// catalog-data.json: source prices are not Cosmetic House retail prices.
const feedBaseUrl = "https://cosmocosmetic.lk/products.json?limit=250";
const outputDir = "assets/products";

function imageUrlFor(product) {
  const image = product.images?.[0];
  if (!image?.src) return "";
  return image.src.startsWith("//") ? `https:${image.src}` : image.src;
}

async function download(url, filePath) {
  try {
    const existing = await stat(filePath);
    if (existing.size > 0) return "exists";
  } catch {
    // File is not there yet.
  }
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed ${response.status}: ${url}`);
  await mkdir(dirname(filePath), { recursive: true });
  await pipeline(response.body, createWriteStream(filePath));
  return "downloaded";
}

async function fetchAllProducts() {
  const all = [];
  for (let page = 1; page <= 20; page += 1) {
    const feedUrl = `${feedBaseUrl}&page=${page}`;
    const response = await fetch(feedUrl);
    if (!response.ok) throw new Error(`Feed failed ${response.status}: ${feedUrl}`);
    const feed = await response.json();
    const pageProducts = feed.products || [];
    if (!pageProducts.length) break;
    all.push(...pageProducts);
  }
  return all;
}

const feedProducts = await fetchAllProducts();
let downloaded = 0;
let existing = 0;
let skipped = 0;
await mkdir(outputDir, { recursive: true });

for (const product of feedProducts) {
  const remoteImage = imageUrlFor(product);
  if (!remoteImage) {
    skipped += 1;
    continue;
  }
  try {
    const result = await download(remoteImage, join(process.cwd(), outputDir, `${product.handle}.jpg`));
    if (result === "exists") existing += 1;
    if (result === "downloaded") downloaded += 1;
  } catch (error) {
    skipped += 1;
    console.warn(error.message);
  }
}

const report = {
  feed: feedBaseUrl,
  sourceProductsSeen: feedProducts.length,
  downloaded,
  existing,
  skipped,
  outputDir,
  catalogueWritten: false,
  note: "Images only. Source prices were not converted into retail prices and catalog-data.json was not modified.",
};
await writeFile("image-download-report.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
