import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePayhereNotification } from "./payment-safety.mjs";

const order={id:"CHLK-1",total:1450};
test("only verified successful LKR callbacks with exact amount confirm payment",()=>{
 const result=evaluatePayhereNotification({verified:true,statusCode:"2",amount:"1450.00",currency:"LKR",order});
 assert.equal(result.paid,true);assert.equal(result.reason,"payment_confirmed");
});
test("rejects mismatched amount and currency",()=>{
 assert.equal(evaluatePayhereNotification({verified:true,statusCode:"2",amount:"1450.01",currency:"LKR",order}).paid,false);
 assert.equal(evaluatePayhereNotification({verified:true,statusCode:"2",amount:"1450.00",currency:"USD",order}).paid,false);
});
test("unverified and unknown orders never update",()=>{
 assert.equal(evaluatePayhereNotification({verified:false,statusCode:"2",amount:"1450",currency:"LKR",order}).shouldUpdate,false);
 assert.equal(evaluatePayhereNotification({verified:true,statusCode:"2",amount:"1450",currency:"LKR",order:null}).shouldUpdate,false);
});
test("a later callback cannot downgrade an already paid order",()=>{
 const result=evaluatePayhereNotification({verified:true,statusCode:"-1",amount:"1450",currency:"LKR",order,existingPaymentStatus:"Paid"});
 assert.equal(result.shouldUpdate,false);assert.equal(result.paid,true);
});
