import { KOKO_CONFIG } from "../config/koko.config.js";

export function calculateKokoInstallment(amount, installments = KOKO_CONFIG.installments) {
  const numericAmount = Number(amount);
  const count = Number(installments);
  if (!Number.isFinite(numericAmount) || numericAmount < 0) throw new Error("Amount must be a non-negative number.");
  if (!Number.isInteger(count) || count < 1 || count > 36) throw new Error("Installment count must be between 1 and 36.");
  return Math.ceil(numericAmount / count);
}

export function splitKokoInstallments(amount, installments = KOKO_CONFIG.installments) {
  const total = Number(amount);
  const count = Number(installments);
  if (!Number.isSafeInteger(total) || total < 0) throw new Error("Amount must be a non-negative whole LKR amount.");
  if (!Number.isInteger(count) || count < 1 || count > 36) throw new Error("Installment count must be between 1 and 36.");
  const base = Math.floor(total / count);
  const remainder = total % count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

export function formatLkr(amount) {
  return \`LKR \${Number(amount || 0).toLocaleString("en-LK")}\`;
}

export function buildKokoInstallmentMessage(amount) {
  const parts = splitKokoInstallments(Number(amount), KOKO_CONFIG.installments);
  return \`Pay in \${parts.length} interest-free installments with KOKO: \${parts.map(formatLkr).join(" + ")}\`;
}

function knownAvailability(product) {
  if (product.availability === "in_stock" || product.availability === "out_of_stock" || product.availability === "available_to_order") {
    return product.availability;
  }
  if (Number.isFinite(Number(product.stock)) && product.stock > 0) return "in_stock";
  if (Number.isFinite(Number(product.stock)) && product.stock === 0 && product.stockKnown === true) return "out_of_stock";
  return "unknown";
}

export function buildProductFeedItem(product) {
  const price = Number(product.price_lkr ?? product.price ?? 0);
  if (!Number.isFinite(price) || price < 0) throw new Error("Product price must be a non-negative number.");
  return {
    sku: product.sku || product.slug || product.id,
    title: product.title || product.name,
    brand: product.brand || "Cosmetic House LK",
    category: product.category || "Beauty",
    price_lkr: price,
    koko_installment_lkr: calculateKokoInstallment(price),
    image: product.image,
    url: product.url,
    availability: knownAvailability(product),
    currency: KOKO_CONFIG.currency,
  };
}

export function buildMerchantFeed(products = []) {
  const feedProducts = products.map(buildProductFeedItem);
  return {
    merchant: "Cosmetic House LK",
    currency: KOKO_CONFIG.currency,
    country: KOKO_CONFIG.country,
    installment_count: KOKO_CONFIG.installments,
    generated_at: new Date().toISOString(),
    products: feedProducts,
    inventory_sync: feedProducts.map(product => ({
      sku: product.sku,
      availability: product.availability,
      product_url: product.url,
    })),
  };
}

export function buildInventorySyncPayload(products = []) {
  return {
    merchant_id: KOKO_CONFIG.merchantId,
    generated_at: new Date().toISOString(),
    inventory: products.map(product => {
      const stockKnown = Number.isFinite(Number(product.stock)) && product.stockKnown === true;
      return {
        sku: product.sku || product.slug || product.id,
        ...(stockKnown ? { quantity: Number(product.stock) } : {}),
        availability: knownAvailability(product),
      };
    }),
  };
}

export function buildKokoCheckoutPayload({ orderId, total, items = [], customer = {} }) {
  const amount = Number(total);
  if (!orderId || !Number.isFinite(amount) || amount <= 0) throw new Error("A valid order ID and positive total are required.");
  return {
    merchant_id: KOKO_CONFIG.merchantId,
    order_id: orderId,
    amount,
    currency: KOKO_CONFIG.currency,
    installments: KOKO_CONFIG.installments,
    success_url: \`https://cosmetichouse.com.lk/payment-success.html?order=\${encodeURIComponent(orderId)}\`,
    cancel_url: \`https://cosmetichouse.com.lk/payment-failed.html?order=\${encodeURIComponent(orderId)}\`,
    webhook_url: KOKO_CONFIG.webhook,
    customer,
    items: items.map(buildProductFeedItem),
  };
}

export async function createKokoCheckoutSession(order) {
  if (KOKO_CONFIG.status !== "LIVE" || !KOKO_CONFIG.apiKey || !KOKO_CONFIG.merchantId) {
    throw new Error("KOKO checkout is prepared but waiting for live merchant API activation.");
  }
  const response = await fetch(KOKO_CONFIG.endpoints.createSession, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: \`Bearer \${KOKO_CONFIG.apiKey}\` },
    body: JSON.stringify(buildKokoCheckoutPayload(order)),
  });
  if (!response.ok) throw new Error("Could not create KOKO checkout session.");
  return response.json();
}

export function verifyKokoWebhook(_payload, _signature) {
  return {
    verified: false,
    status: "disabled_until_official_koko_signature_verification_is_implemented",
  };
}
