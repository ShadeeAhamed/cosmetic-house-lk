import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../script.js", import.meta.url), "utf8");

test("Shopify checkout is selected only when every cart product has a variant mapping", () => {
  assert.match(source, /function shopifyEnabled\\(\\)\\s*\\{[\\s\\S]*?configured && !shopifyCheckoutUnavailable && state\\.cart\\.every\\(\\(product\\) => Boolean\\(shopifyVariantForProduct\\(product\\)\\)\\)/);
});

test("unmapped cart items show the manual COD/bank transfer confirmation path", () => {
  assert.match(source, /Some products need direct order confirmation/);
  assert.match(source, /Choose cash on delivery or bank transfer/);
});

test("Shopify checkout refuses a cart containing an unmapped product instead of silently dropping it", () => {
  assert.match(source, /if \(!lines\.length \|\| lines\.length !== state\.cart\.length\)/);
});

test("Shopify checkout errors reveal a manual payment fallback instead of trapping the customer", () => {
  assert.match(source, /shopifyCheckoutUnavailable = true/);
  assert.match(source, /Shopify checkout is temporarily unavailable/);
  assert.match(source, /COD or bank transfer/);
});
