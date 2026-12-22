import { proposeRetailPrice } from "./pricing-engine.mjs";
const clean = (v) => String(v ?? "").trim().replace(/\s+/g, " ");
export function matchSourceToLocal(source, locals) {
  const variants = source.variants || [];
  for (const local of locals) {
    const sku = clean(local.sku).toLowerCase();
    if (sku && variants.some(v => clean(v.sku).toLowerCase() === sku)) return local;
  }
  for (const local of locals) {
    const pid = clean(local.sourceProductId || local.source_product_id);
    const ids = Array.isArray(local.sourceVariantIds || local.source_variant_ids)
      ? (local.sourceVariantIds || local.source_variant_ids).map(clean)
      : [clean(local.sourceVariantId || local.source_variant_id)].filter(Boolean);
    if (pid && pid === clean(source.sourceProductId)) return local;
    if (variants.some(v => v.sourceVariantId && ids.includes(clean(v.sourceVariantId)))) return local;
  }
  for (const local of locals) {
    const handle = clean(local.sourceHandle || local.source_handle || local.handle || local.slug).toLowerCase();
    if (handle && handle === clean(source.handle).toLowerCase()) return local;
  }
  const matches = locals.filter(local => {
    const v = clean(variants[0]?.title).toLowerCase();
    const size = v && v !== "default title" ? v : "";
    const localSize = clean(local.size || local.variant).toLowerCase();
    return Boolean(size && localSize) &&
      clean(local.brand || local.vendor).toLowerCase() === clean(source.vendor).toLowerCase() &&
      clean(local.name || local.title).toLowerCase() === clean(source.title).toLowerCase() &&
      localSize === size;
  });
  return matches.length === 1 ? matches[0] : null;
}
export function buildReviewRows(sourceProducts, localProducts, rules) {
  return sourceProducts.map(source => {
    const local = matchSourceToLocal(source, localProducts);
    const cost = source.variants?.[0]?.sourcePrice;
    if (!local) return { status:"unmatched", sourceTitle:source.title, sourceProductId:source.sourceProductId, sourceCost:cost ?? null };
    let proposal = null, proposalError = null;
    if (cost !== null && cost !== undefined) {
      try { proposal = proposeRetailPrice({ sourceCost:cost, ...rules }); }
      catch (error) { proposalError = error.message; }
    }
    return {
      status:"matched", sourceTitle:source.title, sourceProductId:source.sourceProductId,
      localId:local.id || local.slug || local.handle || null,
      localName:local.name || local.title || null, currentRetailPrice:local.price ?? null,
      sourceAvailability:source.variants?.[0]?.availability || "unknown", sourceCost:cost ?? null,
      proposal, proposalError
    };
  });
}
