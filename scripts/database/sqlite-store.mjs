import { readFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const LEGACY_SOURCES = new Set(["users", "visits", "carts", "wishlist"]);

function json(value) {
  return JSON.stringify(value ?? {});
}

function parseJson(value, fallback = {}) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function text(value, max = 500) {
  return String(value ?? "").slice(0, max);
}

function timestamp(value) {
  return text(value || new Date().toISOString(), 40);
}

function customerFor(order) {
  const customer = order.customer || {
    name: order.customerName,
    phone: order.customerPhone,
    email: order.customerEmail,
    city: order.deliveryCity,
    district: order.deliveryDistrict,
    address: order.deliveryAddress,
  };
  const phone = text(customer.phone, 80).trim();
  const email = text(customer.email, 160).trim().toLowerCase();
  const key = phone ? `phone:${phone.replace(/\s+/g, "")}` : email ? `email:${email}` : "";
  return key ? { key, ...customer, phone, email } : null;
}

function stableLegacyKey(source, row) {
  if (source === "wishlist") {
    if (row?.id) return text(row.id, 220).trim();
    const contact = text(row?.customerContact || row?.contact, 160).trim();
    const product = text(row?.productId || row?.slug || row?.product?.slug, 160).trim();
    if (contact || product) return `${contact}:${product}`.slice(0, 220);
  }
  const direct = row?.id || row?.contact || row?.email || row?.phone;
  if (direct) return text(direct, 220).trim();
  return `row:${Buffer.from(json(row)).toString("base64url").slice(0, 210)}`;
}

export class SQLiteStore {
  constructor({ databasePath, schemaPath = "scripts/database/schema.sql" } = {}) {
    if (!databasePath) throw new Error("SQLITE_DATABASE_FILE must be set to enable SQLite persistence.");
    this.databasePath = resolve(databasePath);
    this.schemaPath = resolve(schemaPath);
    this.db = null;
  }

  async open() {
    if (this.db) return this;
    await mkdir(dirname(this.databasePath), { recursive: true });
    const schema = await readFile(this.schemaPath, "utf8");
    this.db = new DatabaseSync(this.databasePath);
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(schema);
    return this;
  }

  assertOpen() {
    if (!this.db) throw new Error("SQLite store is not open.");
  }

  loadCollection(source) {
    this.assertOpen();
    if (source === "orders" || source === "products") {
      const rows = this.db.prepare(`SELECT payload_json FROM ${source} ORDER BY ${source === "orders" ? "created_at" : "name"} DESC`).all();
      return rows.map((row) => parseJson(row.payload_json)).filter((row) => row && typeof row === "object");
    }
    if (!LEGACY_SOURCES.has(source)) throw new Error(`Unsupported SQLite collection: ${source}`);
    return this.db.prepare("SELECT payload_json FROM legacy_records WHERE source=? ORDER BY created_at DESC")
      .all(source).map((row) => parseJson(row.payload_json)).filter((row) => row && typeof row === "object");
  }

  saveCollection(source, rows) {
    this.assertOpen();
    if (!Array.isArray(rows)) throw new TypeError(`SQLite collection ${source} must be an array.`);
    if (source === "orders") return this.saveOrders(rows);
    if (source === "products") return this.saveProducts(rows);
    if (!LEGACY_SOURCES.has(source)) throw new Error(`Unsupported SQLite collection: ${source}`);

    const insert = this.db.prepare(`
      INSERT INTO legacy_records(source,record_key,payload_json,created_at,updated_at)
      VALUES(?,?,?,?,?)
      ON CONFLICT(source,record_key) DO UPDATE SET
        payload_json=excluded.payload_json,created_at=excluded.created_at,updated_at=excluded.updated_at
    `);
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      this.db.prepare("DELETE FROM legacy_records WHERE source=?").run(source);
      for (const row of rows) {
        const now = timestamp(row.updatedAt || row.createdAt);
        insert.run(source, stableLegacyKey(source, row), json(row), timestamp(row.createdAt || now), now);
      }
      this.db.exec("COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  saveProducts(rows) {
    const insert = this.db.prepare(`
      INSERT INTO products(slug,sku,name,brand,category,selling_price,stock_quantity,active,payload_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,0,1,?,?,?)
      ON CONFLICT(slug) DO UPDATE SET
        sku=excluded.sku,name=excluded.name,brand=excluded.brand,category=excluded.category,
        selling_price=excluded.selling_price,payload_json=excluded.payload_json,updated_at=excluded.updated_at
    `);
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      for (const product of rows) {
        const slug = text(product.slug || product.id, 160).trim();
        if (!slug || !product.name) continue;
        const now = timestamp(product.updatedAt || product.createdAt);
        insert.run(slug, text(product.sku, 120), text(product.name, 180), text(product.brand, 120),
          text(product.category || product.type, 100), Math.max(0, Number(product.price || 0)),
          json(product), timestamp(product.createdAt || now), now);
      }
      this.db.exec("COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  saveOrders(rows) {
    const insertCustomer = this.db.prepare(`
      INSERT INTO customers(customer_key,name,email,phone,city,district,address,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(customer_key) DO UPDATE SET name=excluded.name,email=excluded.email,phone=excluded.phone,
        city=excluded.city,district=excluded.district,address=excluded.address,updated_at=excluded.updated_at
    `);
    const findCustomer = this.db.prepare("SELECT id FROM customers WHERE customer_key=?");
    const upsertOrder = this.db.prepare(`
      INSERT INTO orders(id,shopify_order_id,shopify_order_number,customer_id,source,status,payment_status,
        payment_method,subtotal,delivery,discount,total,tracking,notes,payload_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET shopify_order_id=excluded.shopify_order_id,
        shopify_order_number=excluded.shopify_order_number,customer_id=excluded.customer_id,
        source=excluded.source,status=excluded.status,payment_status=excluded.payment_status,
        payment_method=excluded.payment_method,subtotal=excluded.subtotal,delivery=excluded.delivery,
        discount=excluded.discount,total=excluded.total,tracking=excluded.tracking,notes=excluded.notes,
        payload_json=excluded.payload_json,updated_at=excluded.updated_at
    `);
    const findExistingOrder = this.db.prepare("SELECT status FROM orders WHERE id=?");
    const insertStatusHistory = this.db.prepare(`
      INSERT INTO order_status_history(order_id,previous_status,new_status,actor,note,created_at)
      VALUES(?,?,?,?,?,?)
    `);
    const insertAuditLog = this.db.prepare(`
      INSERT INTO audit_logs(actor,action,entity_type,entity_id,change_summary,created_at)
      VALUES(?,?,?,?,?,?)
    `);
    const deleteItems = this.db.prepare("DELETE FROM order_items WHERE order_id=?");
    const findProduct = this.db.prepare("SELECT slug FROM products WHERE slug=?");
    const insertItem = this.db.prepare(`
      INSERT INTO order_items(order_id,product_slug,product_name,quantity,unit_price,line_total)
      VALUES(?,?,?,?,?,?)
    `);
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      for (const order of rows) {
        const id = text(order.id || order.orderId, 48).trim();
        if (!id) continue;
        const customer = customerFor(order);
        let customerId = null;
        const now = timestamp(order.updatedAt || order.createdAt);
        if (customer) {
          insertCustomer.run(customer.key, text(customer.name, 120), customer.email, customer.phone,
            text(customer.city, 120), text(customer.district, 120), text(customer.address, 300),
            timestamp(order.createdAt || now), now);
          customerId = findCustomer.get(customer.key)?.id ?? null;
        }
        const items = Array.isArray(order.items) ? order.items : [];
        const existingOrder = findExistingOrder.get(id);
        const nextStatus = text(order.status || "New Order", 60);
        const subtotal = Math.max(0, Number(order.subtotal ?? items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 1), 0)));
        const delivery = Math.max(0, Number(order.delivery || 0));
        const discount = Math.max(0, Number(order.discount || 0));
        const total = Math.max(0, Number(order.total ?? subtotal + delivery - discount));
        const source = ["website","website-shopify","manual","whatsapp","direct","card-checkout"].includes(order.source) ? order.source : "website";
        upsertOrder.run(id, order.shopifyOrderId ? text(order.shopifyOrderId, 100) : null,
          text(order.shopifyOrderNumber, 80), customerId, source, text(order.status || "New Order", 60),
          text(order.paymentStatus || "Pending", 40), text(order.paymentMethod || order.payment, 80),
          subtotal, delivery, discount, total, text(order.tracking, 180), text(order.notes, 500),
          json(order), timestamp(order.createdAt || now), now);
        if (!existingOrder || existingOrder.status !== nextStatus) {
          const activity = Array.isArray(order.activity) ? order.activity : [];
          const latestActivity = activity.at(-1);
          const actor = text(order.updatedBy || order.actor || "system", 120);
          const note = text(latestActivity?.text || (existingOrder ? "Order status updated" : "Order created"), 300);
          insertStatusHistory.run(id, existingOrder?.status || "", nextStatus, actor, note, now);
          insertAuditLog.run(actor, existingOrder ? "order.status_changed" : "order.created", "order", id,
            existingOrder ? `${existingOrder.status} -> ${nextStatus}` : `Created with status ${nextStatus}`, now);
        }
        deleteItems.run(id);
        for (const item of items) {
          const quantity = Math.max(1, Math.min(20, Math.floor(Number(item.quantity || 1))));
          const unitPrice = Math.max(0, Number(item.price || 0));
          const requestedSlug = text(item.slug, 160);
          const productSlug = requestedSlug && findProduct.get(requestedSlug) ? requestedSlug : null;
          insertItem.run(id, productSlug, text(item.name || "Item", 180), quantity, unitPrice, quantity * unitPrice);
        }
      }
      this.db.exec("COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  saveInvoice(invoice) {
    this.assertOpen();
    const order = this.db.prepare("SELECT id FROM orders WHERE id=?").get(invoice.orderId);
    if (!order) throw new Error("Invoice order not found in SQLite.");
    this.db.prepare(`
      INSERT INTO invoices(order_id,invoice_number,file_path,generated_at,updated_at)
      VALUES(?,?,?,?,?)
    `).run(invoice.orderId, invoice.invoiceNumber, invoice.fileName, invoice.generatedAt, invoice.updatedAt);
  }

  listInvoices() {
    this.assertOpen();
    return this.db.prepare("SELECT id,order_id,invoice_number,file_path,generated_at,updated_at FROM invoices ORDER BY generated_at DESC")
      .all().map((row) => ({
        id: String(row.id),
        orderId: row.order_id,
        invoiceNumber: row.invoice_number,
        fileName: row.file_path,
        generatedAt: row.generated_at,
        updatedAt: row.updated_at,
      }));
  }

  getInvoice(id) {
    this.assertOpen();
    const row = this.db.prepare("SELECT id,order_id,invoice_number,file_path,generated_at,updated_at FROM invoices WHERE id=?").get(Number(id));
    return row ? {
      id: String(row.id), orderId: row.order_id, invoiceNumber: row.invoice_number,
      fileName: row.file_path, generatedAt: row.generated_at, updatedAt: row.updated_at,
    } : null;
  }

  close() {
    if (this.db) this.db.close();
    this.db = null;
  }
}
