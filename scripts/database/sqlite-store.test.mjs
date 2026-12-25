import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { SQLiteStore } from "./sqlite-store.mjs";

async function fixture() {
  const root = await mkdtemp(join(process.env.TMPDIR || "/tmp", "chlk-store-"));
  const store = new SQLiteStore({ databasePath: join(root, "data", "test.sqlite") });
  await store.open();
  return { root, store };
}

test("SQLite runtime adapter round-trips orders, customers and line items", async () => {
  const f = await fixture();
  try {
    f.store.saveProducts([{ slug:"test-serum", name:"Test Serum", brand:"Test", price:2500 }]);
    const orders = [{
      id:"CHLK-STORE-001", source:"manual", status:"New Order", paymentStatus:"Pending",
      paymentMethod:"Cash on delivery",
      customer:{name:"Test Buyer",phone:"+94770000000",email:"buyer@example.com",city:"Colombo",district:"Western",address:"Test Road"},
      items:[{slug:"test-serum",name:"Test Serum",price:2500,quantity:2}],
      subtotal:5000,delivery:450,discount:0,total:5450,
      createdAt:"2026-12-25T10:00:00.000Z",updatedAt:"2026-12-25T10:00:00.000Z"
    }];
    f.store.saveCollection("orders", orders);
    assert.deepEqual(f.store.loadCollection("orders"), orders);
    assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM customers").get().n, 1);
    assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM order_items WHERE order_id=?").get("CHLK-STORE-001").n, 1);
    assert.equal(f.store.db.prepare("SELECT total FROM orders WHERE id=?").get("CHLK-STORE-001").total, 5450);
  } finally {
    f.store.close();
    await rm(f.root,{recursive:true,force:true});
  }
});

test("order status history records transitions once and audit events", async () => {
  const f = await fixture();
  try {
    const base = {id:"CHLK-HISTORY-001",source:"manual",status:"New Order",items:[{name:"Cleanser",price:1000,quantity:1}],subtotal:1000,delivery:450,discount:0,total:1450};
    f.store.saveCollection("orders", [base]);
    f.store.saveCollection("orders", [{...base,status:"Confirmed",activity:[{text:"Payment verified"}]}]);
    f.store.saveCollection("orders", [{...base,status:"Confirmed",activity:[{text:"Payment verified"}]}]);
    const history = f.store.db.prepare("SELECT previous_status,new_status,actor,note FROM order_status_history WHERE order_id=? ORDER BY id").all("CHLK-HISTORY-001");
    assert.equal(history.length,2);
    assert.equal(history[0].previous_status,"");
    assert.equal(history[0].new_status,"New Order");
    assert.equal(history[1].previous_status,"New Order");
    assert.equal(history[1].new_status,"Confirmed");
    assert.equal(history[1].note,"Payment verified");
    assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id=?").get("CHLK-HISTORY-001").n,2);
  } finally {
    f.store.close();
    await rm(f.root,{recursive:true,force:true});
  }
});
test("legacy collections are transactionally replaced and preserved losslessly", async () => {
  const f = await fixture();
  try {
    const first = [{id:"user-1",contact:"+94770000000",name:"Test Buyer",nested:{verified:true}}];
    f.store.saveCollection("users", first);
    assert.deepEqual(f.store.loadCollection("users"), first);
    f.store.saveCollection("users", [{...first[0],name:"Updated Buyer"}]);
    assert.deepEqual(f.store.loadCollection("users"), [{...first[0],name:"Updated Buyer"}]);
    assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM legacy_records WHERE source='users'").get().n,1);
  } finally {
    f.store.close();
    await rm(f.root,{recursive:true,force:true});
  }
});

test("wishlist keeps separate products for the same customer", async () => {
  const f = await fixture();
  try {
    const wishlist = [
      {contact:"+94770000000",productId:"serum-a"},
      {contact:"+94770000000",productId:"cream-b"}
    ];
    f.store.saveCollection("wishlist", wishlist);
    const saved = f.store.loadCollection("wishlist").sort((a,b)=>a.productId.localeCompare(b.productId));
    assert.deepEqual(saved, wishlist.sort((a,b)=>a.productId.localeCompare(b.productId)));
    assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM legacy_records WHERE source=?").get("wishlist").n,2);
  } finally {
    f.store.close();
    await rm(f.root,{recursive:true,force:true});
  }
});
test("store refuses unknown collections and non-array writes", async () => {
  const f = await fixture();
  try {
    assert.throws(() => f.store.loadCollection("payments"), /Unsupported SQLite collection/);
    assert.throws(() => f.store.saveCollection("users", {}), /must be an array/);
  } finally {
    f.store.close();
    await rm(f.root,{recursive:true,force:true});
  }
});

test("SQLite store persists invoice records linked to an existing order", async () => {
  const f = await fixture();
  try {
    const order = {id:"CHLK-INVOICE-001",source:"manual",status:"Confirmed",
      items:[{name:"Serum",price:2500,quantity:1}],subtotal:2500,delivery:450,discount:0,total:2950};
    f.store.saveCollection("orders",[order]);
    const invoice = {orderId:order.id,invoiceNumber:"CHLK-20261225-ABC123",
      fileName:"invoice_ABC123.pdf",generatedAt:"2026-12-25T10:00:00.000Z",updatedAt:"2026-12-25T10:00:00.000Z"};
    f.store.saveInvoice(invoice);
    const saved=f.store.listInvoices();
    assert.equal(saved.length,1);
    assert.equal(saved[0].orderId,order.id);
    assert.equal(saved[0].invoiceNumber,invoice.invoiceNumber);
    assert.equal(f.store.getInvoice("1").fileName,invoice.fileName);
    assert.throws(()=>f.store.saveInvoice({...invoice,invoiceNumber:"CHLK-20261225-ABC123"}),/UNIQUE/);
  } finally {
    f.store.close();
    await rm(f.root,{recursive:true,force:true});
  }
});

test("SQLite store rejects invoice references to missing orders", async () => {
  const f=await fixture();
  try {
    assert.throws(()=>f.store.saveInvoice({orderId:"missing",invoiceNumber:"CHLK-MISSING",
      fileName:"missing.pdf",generatedAt:new Date().toISOString(),updatedAt:new Date().toISOString()}));
  } finally {
    f.store.close();
    await rm(f.root,{recursive:true,force:true});
  }
});
