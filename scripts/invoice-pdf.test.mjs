import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createInvoicePdf, InvoiceFileStore } from "./invoice-pdf.mjs";

const sampleOrder = {
  id:"CHLK-PDF-001",
  customer:{name:"Test Customer",phone:"+94770000000",email:"test@example.com",address:"Colombo"},
  items:[{name:"Hydrating Serum",price:2500,quantity:2}],
  subtotal:5000,delivery:450,discount:0,total:5450,
};
const sampleInvoice = {
  id:"1",orderId:sampleOrder.id,invoiceNumber:"CHLK-20261225-ABC123",
  generatedAt:"2026-12-25T10:00:00.000Z",
};

test("creates a readable PDF with Cosmetic House invoice content and magenta accent",()=>{
  const pdf=createInvoicePdf(sampleInvoice,sampleOrder);
  const header=pdf.subarray(0,8).toString("ascii");
  assert.equal(header,"%PDF-1.4");
  const source=pdf.toString("latin1");
  const stream=source.slice(source.indexOf("stream\\n"), source.indexOf("endstream"));
  assert.match(stream,/COSMETIC HOUSE LK/);
  assert.match(stream,/CHLK-20261225-ABC123/);
  assert.match(stream,/Hydrating Serum/);
  assert.match(stream,/5450/);
  assert.match(source,/0\.95 0\.08 0\.55/);
  assert.match(source,/%%EOF/);
});

test("invoice file store writes and retrieves only validated invoice IDs",async()=>{
  const root=await mkdtemp(join(process.env.TMPDIR||"/tmp","chlk-invoices-"));
  try{
    const store=new InvoiceFileStore({directory:join(root,"private","pdfs")});
    const pdf=createInvoicePdf(sampleInvoice,sampleOrder);
    const name=await store.write("ABCDEF1234",pdf);
    assert.equal(name,"ABCDEF1234.pdf");
    assert.deepEqual(await store.read("ABCDEF1234"),pdf);
    await assert.rejects(()=>store.write("../escape",pdf),/Invalid invoice ID/);
    await assert.rejects(()=>store.read("../../etc/passwd"),/Invalid invoice ID/);
    await assert.rejects(()=>store.write("ABCDEF1234",pdf),{code:"EEXIST"});
    assert.equal((await readFile(join(root,"private","pdfs",name))).subarray(0,8).toString("ascii"),"%PDF-1.4");
  } finally { await rm(root,{recursive:true,force:true}); }
});
