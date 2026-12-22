import test from "node:test";
import assert from "node:assert/strict";
import { matchSourceToLocal, buildReviewRows } from "./catalogue-review-core.mjs";
test("exact SKU creates an unapproved pricing proposal",()=>{
 const source=[{sourceProductId:"s1",title:"Serum",vendor:"Anua",variants:[{sku:"A1",sourcePrice:1000,availability:"in_stock"}]}];
 const local=[{id:"l1",sku:"A1",name:"Serum",price:1500}];
 const rows=buildReviewRows(source,local,{method:"percentage_markup",markupPercent:30});
 assert.equal(rows[0].status,"matched");assert.equal(rows[0].proposal.proposedPrice,1300);assert.equal(rows[0].proposal.approved,false);
});
test("does not guess name-only matches without verified size",()=>{
 const source={sourceProductId:"s2",title:"Serum",vendor:"Anua",variants:[{title:"Default Title",sourcePrice:900}]};
 assert.equal(matchSourceToLocal(source,[{name:"Serum",brand:"Anua",price:1000}]),null);
});
test("unmatched source items remain visible without proposal",()=>{
 const rows=buildReviewRows([{title:"New product",variants:[{sourcePrice:500}]}],[],{method:"fixed_markup",fixedMarkup:100});
 assert.equal(rows[0].status,"unmatched");assert.equal(rows[0].proposal,undefined);
});
