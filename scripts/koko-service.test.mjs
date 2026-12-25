import test from "node:test";
import assert from "node:assert/strict";
import { buildProductFeedItem, buildInventorySyncPayload, splitKokoInstallments, buildKokoInstallmentMessage, verifyKokoWebhook } from "../services/kokoService.js";

test("unknown stock is not advertised as in stock",()=>{
 const item=buildProductFeedItem({name:"Serum",price:1000});
 assert.equal(item.availability,"unknown");
});
test("explicit zero stock is out of stock only when stock is known",()=>{
 assert.equal(buildProductFeedItem({name:"Serum",price:1000,stock:0,stockKnown:true}).availability,"out_of_stock");
 assert.equal(buildProductFeedItem({name:"Serum",price:1000,stock:0}).availability,"unknown");
});
test("installments add up exactly, distributing remainder",()=>{
 assert.deepEqual(splitKokoInstallments(1000,3),[334,333,333]);
 assert.equal(buildKokoInstallmentMessage(1000).includes("LKR"),true);
});
test("inventory sync omits unknown quantity rather than sending fabricated zero",()=>{
 const item=buildInventorySyncPayload([{sku:"A1"}]).inventory[0];
 assert.equal("quantity" in item,false);
 assert.equal(item.availability,"unknown");
});
test("webhook remains fail-closed without official signature specification",()=>{
 assert.equal(verifyKokoWebhook({}, "sig").verified,false);
});
