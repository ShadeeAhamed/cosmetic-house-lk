import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrateJsonToSqlite } from "./migrate-json-to-sqlite.mjs";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cosmetic-house-sqlite-"));
  const data = join(root, "data");
  await mkdir(data, { recursive: true });
  const files = {};
  const rows = {
    orders: [{
      id: "CHLK-TEST-001", source: "manual", status: "Confirmed", paymentStatus: "Pending",
      paymentMethod: "Cash on delivery", customer: {name:"Test Buyer",phone:"+94770000000",email:"test@example.com",city:"Colombo",district:"Western",address:"Test Road"},
      items:[{name:"Test Serum",slug:"test-serum",price:2500,quantity:2}], subtotal:5000, delivery:450, discount:0, total:5450,
      createdAt:"2026-12-20T10:00:00.000Z", updatedAt:"2026-12-20T10:00:00.000Z"
    }],
    users: [{id:"u1",contact:"+94770000000",name:"Test Buyer"}],
    visits: [{id:"v1",page:"/",createdAt:"2026-12-20T10:00:00.000Z"}],
    carts: [{id:"c1",contact:"+94770000000",items:[]}],
    wishlist: [{id:"w1",contact:"+94770000000",productId:"test-serum"},{id:"w2",contact:"+94770000000",productId:"test-cream"}]
  };
  for (const [name, value] of Object.entries(rows)) {
    files[name] = join(data, `${name}.json`);
    await writeFile(files[name], JSON.stringify(value, null, 2));
  }
  return {root,files,rows,dbPath:join(root,"cosmetic-house.sqlite")};
}

test("dry-run reports counts without creating a database or backups", async () => {
  const f = await fixture();
  try {
    const result = await migrateJsonToSqlite({ dbPath:f.dbPath, files:f.files, dryRun:true });
    assert.equal(result.dryRun,true);
    assert.equal(result.counts.orders,1);
    await assert.rejects(access(f.dbPath));
    await assert.rejects(access(`${f.files.orders}.pre-sqlite-backup`));
  } finally { await rm(f.root,{recursive:true,force:true}); }
});

test("migration backs up JSON, imports order/customer/items, and can run twice", async () => {
  const f = await fixture();
  try {
    const first = await migrateJsonToSqlite({ dbPath:f.dbPath, files:f.files });
    assert.equal(first.imported,true);
    await access(`${f.files.orders}.pre-sqlite-backup`);
    const db = new DatabaseSync(f.dbPath);
    const order = db.prepare("SELECT * FROM orders WHERE id=?").get("CHLK-TEST-001");
    assert.equal(order.total,5450);
    assert.equal(order.source,"manual");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n,1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_items WHERE order_id=?").get("CHLK-TEST-001").n,1);
    for (const source of ["users", "visits", "carts", "wishlist"]) {
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM legacy_records WHERE source=?").get(source).n,source === "wishlist" ? 2 : 1);
    }
    const payload = JSON.parse(order.payload_json);
    assert.equal(payload.customer.phone,"+94770000000");
    db.close();

    await migrateJsonToSqlite({ dbPath:f.dbPath, files:f.files });
    const verify = new DatabaseSync(f.dbPath);
    assert.equal(verify.prepare("SELECT COUNT(*) AS n FROM orders").get().n,1);
    assert.equal(verify.prepare("SELECT COUNT(*) AS n FROM order_items").get().n,1);
    assert.equal(verify.prepare("SELECT COUNT(*) AS n FROM order_status_history WHERE actor='migration'").get().n,1);
    assert.equal(verify.prepare("SELECT COUNT(*) AS n FROM legacy_records").get().n,5);
    verify.close();
  } finally { await rm(f.root,{recursive:true,force:true}); }
});

test("schema enforces relationships and blocks negative order totals", async () => {
  const f = await fixture();
  try {
    await migrateJsonToSqlite({ dbPath:f.dbPath, files:f.files });
    const db = new DatabaseSync(f.dbPath);
    assert.throws(() => db.prepare("UPDATE orders SET total=-1 WHERE id=?").run("CHLK-TEST-001"));
    assert.throws(() => db.prepare("INSERT INTO order_items(order_id,product_name,quantity,unit_price,line_total) VALUES('missing','X',1,10,10)").run());
    db.close();
  } finally { await rm(f.root,{recursive:true,force:true}); }
});
