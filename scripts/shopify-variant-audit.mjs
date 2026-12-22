/**
 * Read-only audit of Cosmetic House slugs against Shopify variantMap.
 * Does not call Shopify or modify products.
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function auditVariantMap(products, configText) {
  const match = configText.match(/variantMap\s*:\s*(\{[\s\S]*?\})\s*,\s*\n\s*\};/);
  if (!match) throw new Error("Could not locate variantMap object in shopify-config.js");
  const map = JSON.parse(match[1]);
  const seen = new Map();
  const rows = products.map(product => {
    const slug = String(product.slug || "");
    const variantId = map[slug] || product.shopifyVariantId || "";
    if (variantId) seen.set(variantId, [...(seen.get(variantId) || []), slug]);
    return {
      slug,
      name: product.name || product.title || "",
      retailPrice: product.price ?? null,
      mapped: Boolean(variantId),
      variantId: variantId || null,
    };
  });
  const duplicateVariantIds = [...seen.entries()]
    .filter(([, slugs]) => slugs.length > 1)
    .map(([variantId, slugs]) => ({ variantId, slugs }));
  return {
    generatedAt: new Date().toISOString(),
    catalogueCount: rows.length,
    mappedCount: rows.filter(row => row.mapped).length,
    unmappedCount: rows.filter(row => !row.mapped).length,
    duplicateVariantIdCount: duplicateVariantIds.length,
    unmapped: rows.filter(row => !row.mapped),
    duplicateVariantIds,
    rows,
    safety: { shopifyRead: false, shopifyWritten: false, catalogueChanged: false },
  };
}
async function main() {
 const [productsText,configText]=await Promise.all([
  readFile(resolve(process.argv[2]||"catalog-data.json"),"utf8"),
  readFile(resolve(process.argv[3]||"shopify-config.js"),"utf8")
 ]);
 const report=auditVariantMap(JSON.parse(productsText),configText);
 const output=resolve(process.argv[4]||"reports/shopify-variant-audit-latest.json");
 await mkdir(dirname(output),{recursive:true});
 await writeFile(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({output,catalogueCount:report.catalogueCount,mappedCount:report.mappedCount,
  unmappedCount:report.unmappedCount,duplicateVariantIdCount:report.duplicateVariantIdCount,safety:report.safety},null,2));
}
if(import.meta.url===pathToFileURL(process.argv[1]||"").href) main().catch(error=>{console.error(error.message);process.exitCode=1;});
