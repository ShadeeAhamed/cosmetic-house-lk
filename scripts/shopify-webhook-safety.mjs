import crypto from "node:crypto";

export function verifyShopifyWebhook(rawBody, signature, secret) {
  if (!secret || typeof rawBody !== "string" || typeof signature !== "string") return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  const actualBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

export function isSupportedShopifyOrderTopic(topic) {
  return ["orders/create", "orders/paid", "orders/updated"].includes(String(topic || "").toLowerCase());
}

export function shopifyOrderReference(noteAttributes) {
  if (!Array.isArray(noteAttributes)) return "";
  const match = noteAttributes.find((item) => item?.name === "cosmetic_house_order_id");
  return String(match?.value || "").trim().slice(0, 48);
}

export function isDuplicateShopifyEvent(existingOrder, eventId) {
  const id = String(eventId || "").trim();
  if (!id) return false;
  return Array.isArray(existingOrder?.shopifyWebhookEventIds) &&
    existingOrder.shopifyWebhookEventIds.includes(id);
}
