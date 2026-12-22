/**
 * Read-only catalogue reconciliation report.
 * Compares saved Cosmo source snapshot with Cosmetic House catalogue.
 * Does not change retail prices, stock, catalogue files, or Shopify.
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { conservativeMatch } from "./sync-cosmo-source.mjs";

export function reconcileCatalogue(sourceProducts, localProducts) {
  const rows = sourceProducts.map((source) => {
    const match = conservativeMatch(source, localProducts);
    if (match.status !== "matched") {
      return {
        sourceProductId: source.sourceProductId,
        sourceTitle: source.title,
        sourceVendor: source.vendor,
        status: "unmatched",
        reason: match.reason,
        sourcePrice: null,
        localRetailPrice: null,
        priceDifference: null,
      };
    }
    const local = localProducts.find((product) =>
      String(product.id || product.slug || product.handle || "") === String(match.localId || "")
    );
    const sourcePrice = source.variants?.[0]?.sourcePrice ?? null;
    const retailPrice = Number.isFinite(Number(local?.price)) ? Number(local.price) : null;
    return {
      sourceProductId: source.sourceProductId,
      sourceTitle: source.title,
      sourceVendor: source.vendor,
      localId: match.localId,
      localName: local?.name || local?.title || null,
      matchMethod: match.method,
      status: "matched",
      sourceAvailability: source.variants?.[0]?.availability || "unknown",
      sourcePrice,
      localRetailPrice: retailPrice,
      priceDifference: sourcePrice !== null && retailPrice !== null ? retailPrice - sourcePrice : null,
      note: "Difference is informational only; supplier price is not treated as retail price.",
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    sourceCount: sourceProducts.length,
    localCatalogueCount: localProducts.length,
    matchedCount: rows.filter((row) => row.status === "matched").length,
    unmatchedCount: rows.filter((row) => row.status === "unmatched").length,
    rows,
    safety: {
      liveCatalogueChanged: false,
      retailPricesChanged: false,
      stockChanged: false,
      shopifyChanged: false,
    },
  };
}

async function main() {
  const sourcePath = resolve(process.argv[2] || "source-data/cosmocosmetic-latest.json");
  const localPath = resolve(process.argv[3] || "catalog-data.json");
  const outputPath = resolve(process.argv[4] || "reports/catalogue-reconciliation-latest.json");
  const [sourceText, localText] = await Promise.all([
    readFile(sourcePath, "utf8"),
    readFile(localPath, "utf8"),
  ]);
  const report = reconcileCatalogue(JSON.parse(sourceText), JSON.parse(localText));
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    output: outputPath,
    sourceCount: report.sourceCount,
    localCatalogueCount: report.localCatalogueCount,
    matchedCount: report.matchedCount,
    unmatchedCount: report.unmatchedCount,
    safety: report.safety,
  }, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
