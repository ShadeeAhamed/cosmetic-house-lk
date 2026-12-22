import test from "node:test";
import assert from "node:assert/strict";
import { auditVariantMap } from "./shopify-variant-audit.mjs";
const config = 'window.COSMETIC_HOUSE_SHOPIFY = {\n variantMap: {\n "serum": "gid://shopify/ProductVariant/1",\n "cream": "gid://shopify/ProductVariant/2"\n },\n};';
test("reports mapped and unmapped products without writing to Shopify",()=>{
 const report=auditVariantMap([{slug:"serum",name:"Serum",price:1000},{slug:"new",name:"New"}],config);
 assert.equal(report.mappedCount,1);assert.equal(report.unmappedCount,1);
 assert.equal(report.safety.shopifyWritten,false);
});
test("detects duplicate Shopify variant IDs",()=>{
 const duplicate='window.COSMETIC_HOUSE_SHOPIFY = {\n variantMap: {\n "serum": "gid://shopify/ProductVariant/1",\n "serum-copy": "gid://shopify/ProductVariant/1"\n },\n};';
 const report=auditVariantMap([{slug:"serum"},{slug:"serum-copy"}],duplicate);
 assert.equal(report.duplicateVariantIdCount,1);
});
