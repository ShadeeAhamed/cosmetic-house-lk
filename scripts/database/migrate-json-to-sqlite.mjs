import { readFile, mkdir, copyFile, access } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const schemaPath = resolve("scripts/database/schema.sql");
const defaultDbPath = process.env.DATABASE_FILE || "data/cosmetic-house.sqlite";
const inputFiles = {
  products: process.env.CATALOG_FILE || "catalog-data.json",
  orders: process.env.ORDERS_FILE || "data/orders.json",
  users: process.env.USERS_FILE || "data/users.json",
  visits: process.env.VISITS_FILE || "data/visits.json",
  carts: process.env.CARTS_FILE || "data/carts.json",
  wishlist: process.env.WISHLIST_FILE || "data/wishlist.json",
};

async function exists(file) {
  try { await access(file); return true; } catch { return false; }
}

async function readArray(file) {
  if (!(await exists(file))) return [];
  const value = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(value)) throw new Error(`Expected a JSON array in ${file}`);
  return value;
}

function legacyRecordKey(source, row) {
  if (source === "wishlist") {
    if (row?.id) return safeString(row.id, 220).trim();
    const contact = safeString(row?.customerContact || row?.contact || "", 160).trim();
    const product = safeString(row?.productId || row?.slug || row?.product?.slug || "", 160).trim();
    if (contact || product) return `${contact}:${product}`.slice(0, 220);
  }
  const explicit = row?.id || row?.contact || row?.email || row?.phone;
  if (explicit) return safeString(explicit, 220).trim();
  const stable = JSON.stringify(row ?? {});
  return createHash("sha256").update(`${source}:${stable}`).digest("hex");
}

function safeString(value, max = 500) {
  return String(value ?? "").slice(0, max);
}

function customerValues(customer = {}) {
  const phone = safeString(customer.phone, 80).trim();
  const email = safeString(customer.email, 160).trim().toLowerCase();
  const key = phone ? `phone:${phone.replace(/\s+/g, "")}` : email ? `email:${email}` : "";
  if (!key) return null;
  return {
    key, name: safeString(customer.name, 120), email, phone,
    city: safeString(customer.city, 120), district: safeString(customer.district, 120),
    address: safeString(customer.address, 300),
  };
}

export async function migrateJsonToSqlite({
  dbPath = defaultDbPath,
  dryRun = false,
  files = inputFiles,
} = {}) {
  const data = {};
  for (const [name, file] of Object.entries(files)) data[name] = await readArray(resolve(file));

  const summary = Object.fromEntries(Object.entries(data).map(([name, rows]) => [name, rows.length]));
  if (dryRun) return { dryRun: true, dbPath: resolve(dbPath), counts: summary, imported: false };

  await mkdir(dirname(resolve(dbPath)), { recursive: true });
  for (const file of Object.values(files)) {
    const source = resolve(file);
    if (await exists(source)) {
      const backup = `${source}.pre-sqlite-backup`;
      if (!(await exists(backup))) await copyFile(source, backup);
    }
  }

  const db = new DatabaseSync(resolve(dbPath));
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(await readFile(schemaPath, "utf8"));
    db.exec("BEGIN IMMEDIATE;");
    const insertCustomer = db.prepare(`
      INSERT INTO customers(customer_key,name,email,phone,city,district,address,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(customer_key) DO UPDATE SET
        name=excluded.name,email=excluded.email,phone=excluded.phone,
        city=excluded.city,district=excluded.district,address=excluded.address,
        updated_at=excluded.updated_at
    `);
    const findCustomer = db.prepare("SELECT id FROM customers WHERE customer_key=?");
    const upsertProduct = db.prepare(`
      INSERT INTO products(slug,sku,name,brand,category,selling_price,stock_quantity,active,payload_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,0,1,?,?,?)
      ON CONFLICT(slug) DO UPDATE SET name=excluded.name,brand=excluded.brand,
        category=excluded.category,selling_price=excluded.selling_price,
        payload_json=excluded.payload_json,updated_at=excluded.updated_at
    `);
    const upsertOrder = db.prepare(`
      INSERT INTO orders(id,shopify_order_id,shopify_order_number,customer_id,source,status,
        payment_status,payment_method,subtotal,delivery,discount,total,tracking,notes,
        payload_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET shopify_order_id=excluded.shopify_order_id,
        shopify_order_number=excluded.shopify_order_number,customer_id=excluded.customer_id,
        source=excluded.source,status=excluded.status,payment_status=excluded.payment_status,
        payment_method=excluded.payment_method,subtotal=excluded.subtotal,delivery=excluded.delivery,
        discount=excluded.discount,total=excluded.total,tracking=excluded.tracking,notes=excluded.notes,
        payload_json=excluded.payload_json,updated_at=excluded.updated_at
    `);
    const deleteItems = db.prepare("DELETE FROM order_items WHERE order_id=?");
    const findProduct = db.prepare("SELECT slug FROM products WHERE slug=?");
    const insertItem = db.prepare(`
      INSERT INTO order_items(order_id,product_slug,product_name,quantity,unit_price,line_total)
      VALUES(?,?,?,?,?,?)
    `);
    const insertHistory = db.prepare(`
      INSERT INTO order_status_history(order_id,previous_status,new_status,actor,note,created_at)
      SELECT ?, '', ?, 'migration', 'Imported from JSON backup', ?
      WHERE NOT EXISTS (SELECT 1 FROM order_status_history WHERE order_id=? AND actor='migration')
    `);
    const upsertLegacyRecord = db.prepare(`
      INSERT INTO legacy_records(source,record_key,payload_json,created_at,updated_at)
      VALUES(?,?,?,?,?)
      ON CONFLICT(source,record_key) DO UPDATE SET
        payload_json=excluded.payload_json,updated_at=excluded.updated_at
    `);

    for (const product of data.products || []) {
      const slug = safeString(product.slug || product.id, 160).trim();
      if (!slug || !product.name) continue;
      const now = safeString(product.updatedAt || new Date().toISOString(), 40);
      upsertProduct.run(
        slug, safeString(product.sku, 120), safeString(product.name, 180),
        safeString(product.brand, 120), safeString(product.category || product.type, 100),
        Math.max(0, Number(product.price || 0)), JSON.stringify(product), now, now
      );
    }

    for (const order of data.orders) {
      const id = safeString(order.id || order.orderId, 48).trim();
      if (!id) continue;
      const customer = customerValues(order.customer || {
        name: order.customerName, phone: order.customerPhone,
        email: order.customerEmail, city: order.deliveryCity,
        district: order.deliveryDistrict, address: order.deliveryAddress,
      });
      let customerId = null;
      if (customer) {
        const now = safeString(order.updatedAt || order.createdAt || new Date().toISOString(), 40);
        insertCustomer.run(customer.key, customer.name, customer.email, customer.phone,
          customer.city, customer.district, customer.address, now, now);
        customerId = findCustomer.get(customer.key)?.id ?? null;
      }
      const now = safeString(order.updatedAt || order.createdAt || new Date().toISOString(), 40);
      const source = ["website","website-shopify","manual","whatsapp","direct","card-checkout"].includes(order.source)
        ? order.source : "website";
      const items = Array.isArray(order.items) ? order.items : [];
      upsertOrder.run(
        id, order.shopifyOrderId ? safeString(order.shopifyOrderId, 100) : null,
        safeString(order.shopifyOrderNumber, 80), customerId, source,
        safeString(order.status || "New Order", 60), safeString(order.paymentStatus || "Pending", 40),
        safeString(order.paymentMethod || order.payment, 80),
        Math.max(0, Number(order.subtotal || items.reduce((sum,item)=>sum+Number(item.price||0)*Number(item.quantity||1),0))),
        Math.max(0, Number(order.delivery || 0)), Math.max(0, Number(order.discount || 0)),
        Math.max(0, Number(order.total || 0)), safeString(order.tracking,180), safeString(order.notes,500),
        JSON.stringify(order), safeString(order.createdAt || now,40), now
      );
      deleteItems.run(id);
      for (const item of items) {
        const quantity = Math.max(1, Math.floor(Number(item.quantity || 1)));
        const unitPrice = Math.max(0, Number(item.price || 0));
        const requestedSlug = item.slug ? safeString(item.slug,160) : "";
        const productSlug = requestedSlug && findProduct.get(requestedSlug) ? requestedSlug : null;
        insertItem.run(id, productSlug,
          safeString(item.name || "Item",180), quantity, unitPrice, quantity * unitPrice);
      }
      insertHistory.run(id, safeString(order.status || "New Order",60), now, id);
    }

    for (const source of ["users", "visits", "carts", "wishlist"]) {
      for (const row of data[source] || []) {
        const key = legacyRecordKey(source, row);
        const now = safeString(row?.updatedAt || row?.createdAt || new Date().toISOString(), 40);
        upsertLegacyRecord.run(
          source, key, JSON.stringify(row), safeString(row?.createdAt || now, 40), now
        );
      }
    }
    db.exec("COMMIT;");
    return { dryRun: false, dbPath: resolve(dbPath), counts: summary, imported: true,
      backups: Object.values(files).filter((file) => data[Object.keys(files).find(k => files[k] === file)]?.length).map(file => `${resolve(file)}.pre-sqlite-backup`) };
  } catch (error) {
    try { db.exec("ROLLBACK;"); } catch {}
    throw error;
  } finally {
    db.close();
  }
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const result = await migrateJsonToSqlite({ dryRun });
  console.log(JSON.stringify(result, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
