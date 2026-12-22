/**
 * Cosmetic House LK pricing proposals.
 * Pure calculations only: never writes the live catalogue or Shopify.
 */
export function proposeRetailPrice({
  sourceCost,
  method,
  markupPercent = 0,
  fixedMarkup = 0,
  targetMarginPercent = 0,
  minimumMarginPercent = 0,
  roundTo = 1,
}) {
  const cost = Number(sourceCost);
  const increment = Number(roundTo);
  const minimumMargin = Number(minimumMarginPercent);
  if (!Number.isFinite(cost) || cost <= 0) throw new Error("sourceCost must be greater than zero");
  if (!Number.isFinite(increment) || increment <= 0) throw new Error("roundTo must be greater than zero");
  if (!Number.isFinite(minimumMargin) || minimumMargin < 0 || minimumMargin >= 100) {
    throw new Error("minimumMarginPercent must be between 0 and 100");
  }

  let rawPrice;
  if (method === "percentage_markup") {
    const markup = Number(markupPercent);
    if (!Number.isFinite(markup) || markup < 0) throw new Error("markupPercent must be non-negative");
    rawPrice = cost * (1 + markup / 100);
  } else if (method === "fixed_markup") {
    const markup = Number(fixedMarkup);
    if (!Number.isFinite(markup) || markup < 0) throw new Error("fixedMarkup must be non-negative");
    rawPrice = cost + markup;
  } else if (method === "target_margin") {
    const margin = Number(targetMarginPercent);
    if (!Number.isFinite(margin) || margin < 0 || margin >= 100) {
      throw new Error("targetMarginPercent must be between 0 and 100");
    }
    rawPrice = cost / (1 - margin / 100);
  } else {
    throw new Error("Unsupported pricing method");
  }

  const proposedPrice = Math.ceil(rawPrice / increment) * increment;
  const grossMarginPercent = ((proposedPrice - cost) / proposedPrice) * 100;
  if (grossMarginPercent + 1e-9 < minimumMargin) {
    throw new Error("Calculated price is below the required minimum gross margin");
  }
  return {
    currency: "LKR",
    sourceCost: cost,
    method,
    proposedPrice,
    grossProfit: proposedPrice - cost,
    grossMarginPercent: Number(grossMarginPercent.toFixed(2)),
    minimumMarginPercent: minimumMargin,
    status: "needs_owner_approval",
    approved: false,
    writesLiveCatalogue: false,
    writesShopify: false,
  };
}

export function buildPricingProposals(products, rules) {
  if (!Array.isArray(products)) throw new Error("products must be an array");
  return products.map((product) => ({
    productId: product.id ?? product.slug ?? product.handle ?? null,
    name: product.name ?? product.title ?? "Unnamed product",
    ...proposeRetailPrice({ sourceCost: product.sourceCost ?? product.sourcePrice, ...rules }),
  }));
}
