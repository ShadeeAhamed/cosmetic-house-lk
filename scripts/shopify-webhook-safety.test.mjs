import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { isDuplicateShopifyEvent, isSupportedShopifyOrderTopic, shopifyOrderReference, verifyShopifyWebhook } from "./shopify-webhook-safety.mjs";

const secret = "test-shopify-webhook-secret";
const body = JSON.stringify({ id: 123, financial_status: "paid" });
const signature = crypto.createHmac("sha256", secret).update(body, "utf8").digest("base64");

test("accepts a valid Shopify HMAC for the exact raw body", () => {
  assert.equal(verifyShopifyWebhook(body, signature, secret), true);
});

test("rejects a modified body, incorrect signature, or missing secret", () => {
  assert.equal(verifyShopifyWebhook(body + " ", signature, secret), false);
  assert.equal(verifyShopifyWebhook(body, "invalid", secret), false);
  assert.equal(verifyShopifyWebhook(body, signature, ""), false);
});

test("accepts only supported Shopify order topics", () => {
  assert.equal(isSupportedShopifyOrderTopic("orders/create"), true);
  assert.equal(isSupportedShopifyOrderTopic("ORDERS/PAID"), true);
  assert.equal(isSupportedShopifyOrderTopic("orders/updated"), true);
  assert.equal(isSupportedShopifyOrderTopic("orders/cancelled"), false);
  assert.equal(isSupportedShopifyOrderTopic(""), false);
});

test("extracts the Cosmetic House order reference safely", () => {
  assert.equal(shopifyOrderReference([{ name: "other", value: "x" }, { name: "cosmetic_house_order_id", value: "CHLK-123" }]), "CHLK-123");
  assert.equal(shopifyOrderReference(null), "");
  assert.equal(shopifyOrderReference([{ name: "cosmetic_house_order_id", value: "x".repeat(60) }]).length, 48);
});


test("deduplicates repeated Shopify event IDs without treating missing IDs as duplicates", () => {
  const order = { shopifyWebhookEventIds: ["evt-123"] };
  assert.equal(isDuplicateShopifyEvent(order, "evt-123"), true);
  assert.equal(isDuplicateShopifyEvent(order, "evt-456"), false);
  assert.equal(isDuplicateShopifyEvent(order, ""), false);
  assert.equal(isDuplicateShopifyEvent({}, "evt-123"), false);
});
