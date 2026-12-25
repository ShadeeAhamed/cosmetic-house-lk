import http from "node:http";
import crypto from "node:crypto";
import { evaluatePayhereNotification } from "./scripts/payment-safety.mjs";
import { calculateDeliveryFee } from "./scripts/delivery-pricing.mjs";
import { isDuplicateShopifyEvent, isSupportedShopifyOrderTopic, shopifyOrderReference, verifyShopifyWebhook } from "./scripts/shopify-webhook-safety.mjs";
import { createAdminSessionManager } from "./scripts/admin-auth.mjs";
import { adminRoleCan, hashStaffPassword, normalizeStaffUsername, publicStaffAccount, validateStaffRole, verifyStaffPassword } from "./scripts/staff-auth.mjs";
import { createInvoicePdf, InvoiceFileStore } from "./scripts/invoice-pdf.mjs";
import { unlink } from "node:fs/promises";
import { resolve, join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";


function loadEnvFile(file) {
  if (!existsSync(file)) return;
  const text = awaitableRead(file);
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [key, ...valueParts] = trimmed.split("=");
    if (!process.env[key]) process.env[key] = valueParts.join("=").replace(/^["']|["']$/g, "");
  }
}

function awaitableRead(file) {
  return existsSync(file) ? requireRead(file) : "";
}

function requireRead(file) {
  return globalThis.__whatsappEnvCache?.[file] || "";
}

globalThis.__whatsappEnvCache = {
  ".env.whatsapp": existsSync(".env.whatsapp") ? await readFile(".env.whatsapp", "utf8") : "",
  ".env": existsSync(".env") ? await readFile(".env", "utf8") : "",
};
loadEnvFile(".env.whatsapp");
loadEnvFile(".env");

const port = Number(process.env.PORT || 8787);
const verifyToken = String(process.env.WHATSAPP_VERIFY_TOKEN || "").trim();
const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || "";
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
const ownerNumber = process.env.OWNER_WHATSAPP_NUMBER || "94762245570";
const graphApiVersion = process.env.GRAPH_API_VERSION || "v20.0";
const businessName = process.env.BUSINESS_NAME || "Cosmetic House";
const botName = process.env.BOT_NAME || "Sophia";
const payhereMerchantId = process.env.PAYHERE_MERCHANT_ID || "";
const payhereMerchantSecret = process.env.PAYHERE_MERCHANT_SECRET || "";
const payhereMode = normalize(process.env.PAYHERE_MODE || "sandbox") === "live" ? "live" : "sandbox";
const siteOrigin = process.env.SITE_ORIGIN || "https://cosmetichouse.com.lk";
const paymentPublicUrl = process.env.PAYMENT_PUBLIC_URL || "";
const adminPin = String(process.env.ADMIN_PIN || "").trim();
const metaAppSecret = String(process.env.META_APP_SECRET || "").trim();
const shopifyWebhookSecret = String(process.env.SHOPIFY_WEBHOOK_SECRET || "").trim();
const ordersFile = process.env.ORDERS_FILE || "data/orders.json";
const usersFile = process.env.USERS_FILE || "data/users.json";
const visitsFile = process.env.VISITS_FILE || "data/visits.json";
const cartsFile = process.env.CARTS_FILE || "data/carts.json";
const wishlistFile = process.env.WISHLIST_FILE || "data/wishlist.json";
const staffAccountsFile = process.env.STAFF_ACCOUNTS_FILE || "data/staff-accounts.json";
const resendApiKey = process.env.RESEND_API_KEY || "";
const otpFromEmail = process.env.OTP_FROM_EMAIL || "Cosmetic House <onboarding@resend.dev>";
const supabaseUrl = String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const supabaseEnabled = Boolean(supabaseUrl && supabaseServiceRoleKey);
const sqliteDatabaseFile = String(process.env.SQLITE_DATABASE_FILE || "").trim();
const invoicesFile = process.env.INVOICES_FILE || "data/invoices.json";
const invoiceDirectory = resolve(process.env.INVOICES_DIRECTORY || "data/invoices");
const invoiceFiles = new InvoiceFileStore({ directory: invoiceDirectory });
let invoices = [];
let sqliteStore = null;
const allowedOrigins = new Set(
  [
    siteOrigin,
    process.env.GITHUB_PAGES_ORIGIN,
    process.env.ADMIN_ORIGIN,
    "http://localhost:8097",
    "http://127.0.0.1:8097",
    "http://localhost:8091",
    "http://127.0.0.1:8091",
  ].filter(Boolean),
);

let catalog = [];
let automationRules = {};
const customerSessions = new Map();
const adminSessions = createAdminSessionManager();
let orders = [];
let users = [];
let visits = [];
let carts = [];
let wishlist = [];
let staffAccounts = [];
const authSessions = new Map();
const requestBuckets = new Map();
const otpSessions = new Map();

function normalize(value) {
  return String(value || "").toLowerCase();
}

function money(value) {
  return `LKR ${Number(value || 0).toLocaleString("en-LK", { maximumFractionDigits: 0 })}`;
}

function shortName(product) {
  return String(product?.name || "").replace(/\s+/g, " ").trim();
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

function corsOrigin(requestOrigin) {
  if (!requestOrigin) return siteOrigin;
  return allowedOrigins.has(requestOrigin) ? requestOrigin : siteOrigin;
}

async function supabaseRequest(path, options = {}) {
  if (!supabaseEnabled) throw new Error("Supabase is not configured.");
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: supabaseServiceRoleKey,
      Authorization: `Bearer ${supabaseServiceRoleKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation,resolution=merge-duplicates",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(payload?.message || payload?.hint || `Supabase request failed: ${response.status}`);
  }
  return payload;
}

function rowPayload(row) {
  return row?.payload && typeof row.payload === "object" ? { ...row.payload, id: row.id || row.payload.id } : row;
}

async function selectPayloadTable(table, orderBy = "created_at.desc", limit = 1000) {
  const rows = await supabaseRequest(`${table}?select=*&order=${orderBy}&limit=${limit}`, {
    method: "GET",
    headers: { Prefer: "return=representation" },
  });
  return Array.isArray(rows) ? rows.map(rowPayload) : [];
}

function orderRow(order) {
  return {
    id: order.id,
    status: order.status,
    payment_status: order.paymentStatus,
    payment_method: order.paymentMethod,
    customer_name: order.customer?.name || "",
    customer_phone: order.customer?.phone || "",
    customer_email: order.customer?.email || "",
    total: Number(order.total || 0),
    source: order.source || "website",
    payload: order,
    created_at: order.createdAt || new Date().toISOString(),
    updated_at: order.updatedAt || new Date().toISOString(),
  };
}

function userRow(user) {
  return {
    id: user.id,
    contact: user.contact,
    name: user.name || "",
    gender: user.gender || "",
    disabled: Boolean(user.disabled),
    verification_status: user.verificationStatus || "verified",
    payload: user,
    created_at: user.createdAt || new Date().toISOString(),
    updated_at: user.updatedAt || new Date().toISOString(),
  };
}

function visitRow(visit) {
  return {
    id: visit.id,
    page: visit.page || "/",
    referrer: visit.referrer || "",
    payload: visit,
    created_at: visit.createdAt || new Date().toISOString(),
  };
}

function cartRow(cart) {
  const contact = normalizeContact(cart.contact || cart.customerContact || cart.email || cart.phone);
  const id = String(cart.id || contact || crypto.createHash("sha1").update(JSON.stringify(cart.items || [])).digest("hex")).slice(0, 160);
  return {
    id,
    user_id: cart.userId || null,
    contact,
    payload: { ...cart, id, contact },
    created_at: cart.createdAt || new Date().toISOString(),
    updated_at: cart.updatedAt || new Date().toISOString(),
  };
}

function wishlistRow(item) {
  const contact = normalizeContact(item.contact || item.customerContact || item.email || item.phone);
  const productId = String(item.productId || item.slug || item.product?.slug || item.product?.id || "").slice(0, 160);
  const id = String(item.id || `${contact}:${productId}` || crypto.randomUUID()).slice(0, 220);
  return {
    id,
    user_id: item.userId || null,
    contact,
    product_id: productId,
    payload: { ...item, id, contact, productId },
    created_at: item.createdAt || new Date().toISOString(),
    updated_at: item.updatedAt || new Date().toISOString(),
  };
}

async function upsertRows(table, rows) {
  if (!rows.length) return;
  await supabaseRequest(`${table}?on_conflict=id`, {
    method: "POST",
    body: JSON.stringify(rows),
  });
}

async function saveOrders() {
  if (supabaseEnabled) {
    await upsertRows("orders", orders.slice(0, 1000).map(orderRow));
    return;
  }
  if (sqliteStore) {
    sqliteStore.saveCollection("orders", orders.slice(0, 1000));
    return;
  }
  await mkdir(ordersFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  await writeFile(ordersFile, JSON.stringify(orders.slice(0, 1000), null, 2));
}

async function saveUsers() {
  if (supabaseEnabled) {
    await upsertRows("users", users.slice(0, 5000).map(userRow));
    return;
  }
  if (sqliteStore) {
    sqliteStore.saveCollection("users", users.slice(0, 5000));
    return;
  }
  await mkdir(usersFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  await writeFile(usersFile, JSON.stringify(users.slice(0, 5000), null, 2));
}

async function saveVisits() {
  if (supabaseEnabled) {
    await upsertRows("visits", visits.slice(-10000).map(visitRow));
    return;
  }
  if (sqliteStore) {
    sqliteStore.saveCollection("visits", visits.slice(-10000));
    return;
  }
  await mkdir(visitsFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  await writeFile(visitsFile, JSON.stringify(visits.slice(-10000), null, 2));
}

async function saveCarts() {
  if (supabaseEnabled) {
    await upsertRows("carts", carts.slice(0, 5000).map(cartRow));
    return;
  }
  if (sqliteStore) {
    sqliteStore.saveCollection("carts", carts.slice(0, 5000));
    return;
  }
  await mkdir(cartsFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  await writeFile(cartsFile, JSON.stringify(carts.slice(0, 5000), null, 2));
}

async function saveWishlist() {
  if (supabaseEnabled) {
    await upsertRows("wishlist", wishlist.slice(0, 10000).map(wishlistRow));
    return;
  }
  if (sqliteStore) {
    sqliteStore.saveCollection("wishlist", wishlist.slice(0, 10000));
    return;
  }
  await mkdir(wishlistFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  await writeFile(wishlistFile, JSON.stringify(wishlist.slice(0, 10000), null, 2));
}

async function loadInvoices() {
  if (supabaseEnabled) {
    try {
      const rows = await supabaseRequest("invoices?select=*&order=generated_at.desc&limit=5000", {
        method: "GET", headers: { Prefer: "return=representation" },
      });
      invoices = (Array.isArray(rows) ? rows : []).map((row) => ({
        id: String(row.id), orderId: row.order_id, invoiceNumber: row.invoice_number,
        fileName: row.file_name || row.file_path || "", generatedAt: row.generated_at, updatedAt: row.updated_at,
      }));
      return;
    } catch (error) {
      console.warn("Supabase invoice load failed:", error.message);
    }
  }
  invoices = await readJson(invoicesFile, []);
  if (!Array.isArray(invoices)) invoices = [];
}

async function loadStaffAccounts() {
  if (sqliteStore) {
    staffAccounts = sqliteStore.db.prepare("SELECT id,username,email,password_hash,role,active,created_at,updated_at FROM staff_accounts ORDER BY username")
      .all().map((row) => ({
        id: String(row.id), username: row.username, email: row.email, passwordHash: row.password_hash,
        role: row.role, active: Boolean(row.active), createdAt: row.created_at, updatedAt: row.updated_at,
      }));
    return;
  }
  const rows = await readJson(staffAccountsFile, []);
  staffAccounts = Array.isArray(rows) ? rows : [];
}

async function saveStaffAccount(account) {
  if (sqliteStore) {
    sqliteStore.db.prepare(`
      INSERT INTO staff_accounts(username,email,password_hash,role,active,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(username) DO UPDATE SET email=excluded.email,password_hash=excluded.password_hash,
        role=excluded.role,active=excluded.active,updated_at=excluded.updated_at
    `).run(account.username, account.email, account.passwordHash, account.role, account.active ? 1 : 0,
      account.createdAt, account.updatedAt);
    const row = sqliteStore.db.prepare("SELECT id,username,email,password_hash,role,active,created_at,updated_at FROM staff_accounts WHERE username=?")
      .get(account.username);
    return { ...account, id: String(row.id), active: Boolean(row.active) };
  }
  const index = staffAccounts.findIndex((item) => String(item.id) === String(account.id) || item.username === account.username);
  if (index >= 0) staffAccounts[index] = account;
  else staffAccounts.unshift(account);
  await mkdir(staffAccountsFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  const temporary = `${staffAccountsFile}.tmp`;
  await writeFile(temporary, JSON.stringify(staffAccounts, null, 2), { mode: 0o600 });
  await (await import("node:fs/promises")).rename(temporary, staffAccountsFile);
  return account;
}

async function writeInvoiceManifest(rows) {
  await mkdir(invoicesFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  const temporary = `${invoicesFile}.tmp`;
  await writeFile(temporary, JSON.stringify(rows, null, 2), { mode: 0o600 });
  await (await import("node:fs/promises")).rename(temporary, invoicesFile);
}

async function saveInvoiceRecord(invoice) {
  if (supabaseEnabled) {
    const rows = await supabaseRequest("invoices", {
      method: "POST",
      body: JSON.stringify([{
        order_id: invoice.orderId,
        invoice_number: invoice.invoiceNumber,
        file_name: invoice.fileName,
        file_path: invoice.fileName,
        generated_at: invoice.generatedAt,
        updated_at: invoice.updatedAt,
      }]),
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) throw new Error("Invoice record was not returned by Supabase.");
    return { ...invoice, id: String(row.id) };
  }
  if (sqliteStore) {
    sqliteStore.saveInvoice(invoice);
    const saved = sqliteStore.listInvoices().find((item) => item.invoiceNumber === invoice.invoiceNumber);
    if (!saved) throw new Error("Invoice record could not be read after saving.");
    return saved;
  }
  await mkdir(invoicesFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
  if (invoices.some((item) => item.invoiceNumber === invoice.invoiceNumber)) {
    throw new Error("An invoice with this number already exists.");
  }
  const saved = { ...invoice, id: crypto.randomUUID() };
  const next = [saved, ...invoices];
  await writeInvoiceManifest(next);
  invoices = next;
  return saved;
}

function publicInvoice(invoice) {
  return {
    id: String(invoice.id),
    orderId: invoice.orderId,
    invoiceNumber: invoice.invoiceNumber,
    generatedAt: invoice.generatedAt,
    updatedAt: invoice.updatedAt,
    downloadUrl: `/api/admin/invoices/${encodeURIComponent(invoice.id)}/pdf`,
  };
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function allowRate(request, key, limit = 12, windowMs = 60_000) {
  const forwarded = String(request.headers["x-forwarded-for"] || "").split(",").map((value) => value.trim()).filter(Boolean);
  const ip = String(request.headers["x-real-ip"] || forwarded.at(-1) || request.socket.remoteAddress || "unknown").trim();
  const bucketKey = `${key}:${ip}`;
  const now = Date.now();
  const bucket = (requestBuckets.get(bucketKey) || []).filter((stamp) => now - stamp < windowMs);
  if (bucket.length >= limit) {
    requestBuckets.set(bucketKey, bucket);
    return false;
  }
  bucket.push(now);
  requestBuckets.set(bucketKey, bucket);
  return true;
}

function adminSessionToken(request) {
  const authorization = String(request.headers.authorization || "");
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

function getAdminSession(request) {
  const token = adminSessionToken(request);
  const session = adminSessions.get(token);
  if (!session) return null;
  if (session.role === "owner") return session;
  const account = staffAccounts.find((item) => String(item.id) === String(session.accountId)
    && item.active && item.username === session.username && item.role === session.role && item.passwordHash === session.credentialHash);
  if (!account) {
    adminSessions.revoke(token);
    return null;
  }
  return session;
}

function authorizeAdmin(request, roles = ["owner", "manager", "staff"]) {
  const session = getAdminSession(request);
  return Boolean(session && roles.includes(session.role));
}

function requireAdminRole(request, roles, response, origin) {
  if (authorizeAdmin(request, roles)) return true;
  const authenticated = Boolean(adminSessions.get(adminSessionToken(request)));
  sendJson(response, authenticated ? 403 : 401, {
    ok: false,
    message: authenticated ? "Your account does not have permission for this action." : "Admin session required.",
  }, origin);
  return false;
}

function issueCustomerSession(contact) {
  const token = crypto.randomBytes(32).toString("hex");
  authSessions.set(token, { contact: normalizeContact(contact), expiresAt: Date.now() + 12 * 60 * 60 * 1000 });
  return token;
}

function authorizeCustomer(request, contact) {
  const authorization = String(request.headers.authorization || "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const session = authSessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) authSessions.delete(token);
    return false;
  }
  return session.contact === normalizeContact(contact);
}

function cleanOrderItem(item) {
  const quantity = Math.floor(Number(item?.quantity || 1));
  return {
    name: String(item?.name || "").slice(0, 180),
    slug: String(item?.slug || "").slice(0, 120),
    price: Math.max(0, Number(item?.price || 0)),
    quantity: Number.isFinite(quantity) ? Math.min(20, Math.max(1, quantity)) : 1,
  };
}

function normalizeOrder(payload, source = "website") {
  const now = new Date().toISOString();
  const incomingItems = Array.isArray(payload.items) ? payload.items.map(cleanOrderItem).filter((item) => item.name) : [];
  const trustedPricing = source === "website" || source === "website-shopify" || source === "card-checkout";
  const items = trustedPricing
    ? incomingItems.map((item) => {
        const product = catalog.find((entry) => entry.slug === item.slug);
        if (!product) throw new Error("A cart item is no longer available. Refresh the store and try again.");
        return { ...item, name: product.name, price: Number(product.price) };
      })
    : incomingItems;
  if (!items.length) throw new Error("Cart is empty.");
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const delivery = trustedPricing
    ? calculateDeliveryFee(subtotal)
    : Math.max(0, Number(payload.delivery ?? 450));
  const discount = trustedPricing ? 0 : Math.max(0, Number(payload.discount || 0));
  const requestedId = String(payload.id || payload.orderId || "").slice(0, 48);
  const id = source === "manual" ? (requestedId || `CHLK-MANUAL-${Date.now()}`) : (requestedId && !orders.some((order) => order.id === requestedId) ? requestedId : `CHLK-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`);
  return {
    id,
    createdAt: now,
    updatedAt: now,
    source,
    status: trustedPricing ? "New Order" : String(payload.status || "New Order"),
    paymentStatus: trustedPricing ? "Pending" : String(payload.paymentStatus || "Pending"),
    paymentMethod: String(payload.payment || payload.paymentMethod || "Cash on delivery"),
    customer: {
      name: String(payload.customer?.name || payload.customerName || "").slice(0, 120),
      email: String(payload.customer?.email || payload.customerEmail || "").slice(0, 160),
      phone: String(payload.customer?.phone || payload.customerPhone || "").slice(0, 80),
      city: String(payload.customer?.city || payload.deliveryCity || "").slice(0, 120),
      district: String(payload.customer?.district || payload.deliveryDistrict || "").slice(0, 120),
      address: String(payload.customer?.address || payload.deliveryAddress || "").slice(0, 300),
      locationLink: String(payload.customer?.locationLink || payload.locationLink || "").slice(0, 300),
    },
    items,
    subtotal,
    delivery,
    discount,
    total: Math.max(0, subtotal + delivery - discount),
    tracking: trustedPricing ? "" : String(payload.tracking || "").slice(0, 180),
    notes: String(payload.notes || "").slice(0, 500),
    activity: [{ at: now, text: `${source} order created` }],
  };
}

function upsertOrder(order) {
  const index = orders.findIndex((item) => item.id === order.id);
  if (index >= 0) {
    orders[index] = { ...orders[index], ...order, updatedAt: new Date().toISOString() };
    return orders[index];
  }
  orders.unshift(order);
  return order;
}

function inferBrand(product) {
  const name = normalize(`${product.name} ${product.brand}`).replace(/[.\-]/g, " ");
  const brands = [
    "The Ordinary",
    "Beauty of Joseon",
    "La Roche-Posay",
    "CeraVe",
    "Anua",
    "Medicube",
    "Laneige",
    "Biodance",
    "COSRX",
    "Cetaphil",
    "Neutrogena",
    "Dove",
    "EOS",
    "Innisfree",
    "Dr. Althea",
    "Torriden",
    "Rhode",
    "SKIN1004",
    "K Secret",
    "The Body Shop",
    "OGX",
    "Some By Mi",
    "Sol de Janeiro",
    "L'Oreal",
    "Nivea",
    "Johnson's",
    "Vaseline",
    "St. Ives",
    "Balance Active",
    "Fade Out",
    "Pixi",
    "Mielle",
    "Supergoop",
    "PanOxyl",
    "AXIS-Y",
    "Simple",
    "Pyary",
    "Yoko",
    "Fino",
    "TRESemme",
    "Tiam",
    "Round Lab",
    "Nature Republic",
    "Summer Fridays",
    "Numbuzin",
  ];
  return brands.find((brand) => name.includes(normalize(brand).replace(/[.\-]/g, " "))) || product.brand || "Beauty Edit";
}

function sanitizeProduct(product) {
  const { sourceUrl, ...cleanProduct } = product;
  const brand = inferBrand(product);
  return {
    ...cleanProduct,
    brand: /cosmo/i.test(brand) ? "Beauty Edit" : brand,
  };
}

function productRow(product) {
  const stableId = String(product.slug || crypto.createHash("sha1").update(shortName(product)).digest("hex")).slice(0, 160);
  return {
    id: stableId,
    slug: product.slug || stableId,
    name: shortName(product),
    brand: product.brand || inferBrand(product),
    category: product.category || product.type || "Beauty",
    price: Number(product.price || 0),
    image: product.image || "",
    payload: product,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

async function loadData() {
  const rawCatalog = await readJson("catalog-data.json", []);
  catalog = rawCatalog.filter((product) => product.name && product.price).map(sanitizeProduct);
  automationRules = await readJson("whatsapp-automation-rules.json", {});
  if (supabaseEnabled) {
    try {
      const [cloudOrders, cloudUsers, cloudVisits, cloudCarts, cloudWishlist] = await Promise.all([
        selectPayloadTable("orders", "created_at.desc", 1000),
        selectPayloadTable("users", "created_at.desc", 5000),
        selectPayloadTable("visits", "created_at.desc", 10000),
        selectPayloadTable("carts", "updated_at.desc", 5000),
        selectPayloadTable("wishlist", "created_at.desc", 10000),
      ]);
      orders = cloudOrders;
      users = cloudUsers;
      visits = cloudVisits;
      carts = cloudCarts;
      wishlist = cloudWishlist;
      await loadInvoices();
      await loadStaffAccounts();
      try {
        await upsertRows("products", catalog.map(productRow));
      } catch (error) {
        console.warn("Supabase product sync failed:", error.message);
      }
      return;
    } catch (error) {
      console.warn("Supabase load failed, using local JSON fallback:", error.message);
    }
  }
  if (sqliteDatabaseFile) {
    const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
    if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13)) {
      throw new Error("SQLite persistence requires Node.js 22.13 or newer. Leave SQLITE_DATABASE_FILE unset to keep JSON storage.");
    }
    const { SQLiteStore } = await import("./scripts/database/sqlite-store.mjs");
    const candidateStore = await new SQLiteStore({ databasePath: sqliteDatabaseFile }).open();
    const legacyCollections = {
      orders: await readJson(ordersFile, []),
      users: await readJson(usersFile, []),
      visits: await readJson(visitsFile, []),
      carts: await readJson(cartsFile, []),
      wishlist: await readJson(wishlistFile, []),
    };
    for (const [source, legacyRows] of Object.entries(legacyCollections)) {
      const sqliteRows = candidateStore.loadCollection(source);
      if (sqliteRows.length < legacyRows.length) {
        candidateStore.close();
        throw new Error(`SQLite is enabled but ${source} has fewer records than its JSON source. Run npm run db:migrate against a backup and verify the counts before enabling SQLite.`);
      }
    }
    sqliteStore = candidateStore;
    invoices = candidateStore.listInvoices();
    if (rawCatalog.length) {
      sqliteStore.saveCollection("products", catalog);
    } else {
      catalog = sqliteStore.loadCollection("products").filter((product) => product.name && product.price).map(sanitizeProduct);
    }
    orders = sqliteStore.loadCollection("orders");
    users = sqliteStore.loadCollection("users");
    visits = sqliteStore.loadCollection("visits");
    carts = sqliteStore.loadCollection("carts");
    wishlist = sqliteStore.loadCollection("wishlist");
    await loadStaffAccounts();
    return;
  }
  orders = await readJson(ordersFile, []);
  await loadInvoices();
  users = await readJson(usersFile, []);
  visits = await readJson(visitsFile, []);
  carts = await readJson(cartsFile, []);
  wishlist = await readJson(wishlistFile, []);
  await loadStaffAccounts();
}

function productText(product) {
  return normalize(`${product.name} ${product.brand} ${product.category} ${product.type} ${product.note} ${product.description}`);
}

function wordsFrom(message) {
  return normalize(message)
    .split(/\W+/)
    .filter((word) => word.length > 2 && !["need", "want", "good", "best", "please", "product", "products", "suggest"].includes(word));
}

function findProducts(message, limit = 5) {
  const words = wordsFrom(message);
  const scored = catalog
    .map((product) => {
      const text = productText(product);
      const score = words.reduce((sum, word) => sum + (text.includes(word) ? 1 : 0), 0);
      return { product, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.product.price - b.product.price)
    .slice(0, limit)
    .map((item) => item.product);

  return scored.length ? scored : catalog.slice(0, limit);
}

function cheapestProducts(message, limit = 5) {
  const budget = extractBudget(message);
  const searchText = `${message} ${concernWords(message).join(" ")}`;
  return findProducts(searchText, 80)
    .filter((product) => !budget || product.price <= budget)
    .sort((a, b) => a.price - b.price)
    .slice(0, limit);
}

function concernWords(message) {
  const text = normalize(message);
  if (/oily|pimple|acne|blemish|pores/.test(text)) return ["acne", "blemish", "oily", "niacinamide", "salicylic", "cleanser", "serum", "sunscreen", "spf"];
  if (/dry|dehydrat|barrier|sensitive/.test(text)) return ["hyaluronic", "moisturizer", "cream", "barrier", "soothing", "gentle", "cleanser"];
  if (/bright|dark spot|pigment|glow|dull/.test(text)) return ["bright", "glow", "vitamin", "niacinamide", "sunscreen", "spf"];
  if (/hair|shampoo|frizz|damage/.test(text)) return ["shampoo", "conditioner", "mask", "hair"];
  return [];
}

function productLines(products) {
  return products.map((product, index) => `${index + 1}. ${shortName(product)} - ${money(product.price)}`).join("\n");
}

function detectIntent(message) {
  const text = normalize(message);
  if (/allergy|burn|swelling|infection|bleeding|doctor|dermatologist|pregnant|pregnancy|breastfeeding|complaint|refund|return|angry|wrong item|damaged|payment proof|paid|transfer slip|order status|tracking/.test(text)) return "owner_handoff";
  if (/hi|hello|hey|good morning|good evening|good afternoon/.test(text) && text.length < 30) return "greeting";
  if (/cheap|budget|lowest|affordable|price|under|below/.test(text)) return "budget";
  if (/routine|skin care|skincare|oily|dry|acne|pimple|sensitive|dark spot|glow|pores|blemish/.test(text)) return "routine";
  if (/price|available|availability|stock/.test(text)) return "price_check";
  if (/deliver|delivery|courier|islandwide|colombo|kandy|galle|jaffna|kurunegala|negombo|matara/.test(text)) return "delivery";
  if (/pay|payment|cod|cash|bank|card|visa|master|amex|transfer/.test(text)) return "payment";
  if (/order|buy|available|stock|cod|cash|bank|card|payment|delivery/.test(text)) return "order";
  if (/brand|ordinary|cerave|anua|cosrx|beauty of joseon|rhode|laneige|la roche/.test(text)) return "brand";
  if (/photo|image|face|upload|camera/.test(text)) return "image_help";
  if (/thank|thanks|ok|okay/.test(text) && text.length < 40) return "thanks";
  return "catalog";
}

function extractBudget(message) {
  const match = normalize(message).replace(/,/g, "").match(/(?:under|below|less than|budget|lkr|rs\.?)\s*(\d{3,6})|(\d{3,6})\s*(?:lkr|rs\.?|budget)/);
  return match ? Number(match[1] || match[2]) : null;
}

function pickOne(message, pattern, fallback = null) {
  return findProducts(`${message} ${pattern}`, 1)[0] || fallback;
}

function greetingLine() {
  return `Hi, this is ${botName} from ${businessName}.`;
}

function confirmationLine() {
  return "Before payment, I will confirm today's final price and availability for you.";
}

function humanClose() {
  return "Send me your skin type, main concern, current products, and budget so I can match it properly.";
}

function rememberCustomer(customerNumber, intent, message) {
  if (!customerNumber) return;
  const current = customerSessions.get(customerNumber) || { messages: 0 };
  customerSessions.set(customerNumber, {
    ...current,
    messages: current.messages + 1,
    lastIntent: intent,
    lastMessage: message,
    updatedAt: new Date().toISOString(),
  });
}

function routineReply(message) {
  const text = normalize(message);
  const oily = /oily|pimple|acne|blemish|pores/.test(text);
  const dry = /dry|dehydrat|barrier|sensitive/.test(text);
  const bright = /bright|dark spot|pigment|glow|dull/.test(text);
  const cleanser = pickOne(message, "cleanser face wash cleansing foam");
  const moisturizer = pickOne(message, "cream moisturizer lotion barrier");
  const sunscreen = pickOne(message, "sunscreen spf sun cream");
  const treatment = oily
    ? pickOne(message, "niacinamide salicylic acne blemish oil serum")
    : dry
      ? pickOne(message, "hyaluronic soothing barrier serum cream")
      : bright
        ? pickOne(message, "vitamin bright glow niacinamide serum")
        : pickOne(message, "serum ampoule toner");

  return [
    `${greetingLine()} I can help with a simple routine from products we have.`,
    "",
    `Morning: ${shortName(cleanser) || "Gentle cleanser"} -> ${shortName(treatment) || "Suitable serum"} -> ${shortName(moisturizer) || "Moisturizer"} -> ${shortName(sunscreen) || "Sunscreen SPF"}.`,
    `Night: cleanse -> ${shortName(treatment) || "Treatment step"} -> ${shortName(moisturizer) || "Moisturizer"}.`,
    "",
    "Start slowly, patch test, and do not add too many active products in one week.",
    humanClose(),
    confirmationLine(),
  ].join("\n");
}

function buildReply(message, customerNumber = "") {
  const intent = detectIntent(message);
  rememberCustomer(customerNumber, intent, message);

  if (intent === "owner_handoff") {
    return [
      `${greetingLine()} Thank you for telling me. I'll pass this to the owner for a careful human reply.`,
      "For irritation, allergy, swelling, infection, pregnancy-related concerns, or severe reactions, please speak with a dermatologist or doctor.",
      "Please send your order name/number, product name, and a clear photo if this is about an order issue.",
    ].join("\n");
  }

  if (intent === "greeting") {
    return [
      `${greetingLine()} Nice to hear from you.`,
      "Tell me what you're looking for: product name, skin type, concern, or budget.",
      "I can suggest products, build a simple routine, or help you place an order.",
      confirmationLine(),
    ].join("\n");
  }

  if (intent === "budget") {
    const products = cheapestProducts(message, 5);
    return [
      `${greetingLine()} These are some budget-friendly matches from our catalog:`,
      productLines(products),
      "",
      "Tell me your skin type and budget limit so I can build a proper morning/night routine.",
      confirmationLine(),
    ].join("\n");
  }

  if (intent === "routine") return routineReply(message);

  if (intent === "price_check") {
    const products = findProducts(message, 5);
    return [
      `${greetingLine()} I can check that for you.`,
      "Closest matches I found:",
      productLines(products),
      "",
      "Please send the exact product name or a screenshot if you have one.",
      confirmationLine(),
    ].join("\n");
  }

  if (intent === "delivery") {
    return [
      `${greetingLine()} Yes, we deliver islandwide in Sri Lanka.`,
      "Please send the product name, quantity, and delivery city. I'll prepare the order details and confirm the final cart total before payment.",
      confirmationLine(),
    ].join("\n");
  }

  if (intent === "payment") {
    return [
      `${greetingLine()} Payment options are cash on delivery, bank transfer, and online card payment after the secure gateway is connected.`,
      "For an order, send product name, quantity, city, and preferred payment method.",
      confirmationLine(),
    ].join("\n");
  }

  if (intent === "brand") {
    const products = findProducts(message, 6);
    return [
      `${greetingLine()} These brand/product options may suit your request:`,
      productLines(products),
      "",
      "For beginners, keep the routine simple: cleanser, one treatment, moisturizer, and sunscreen.",
      humanClose(),
    ].join("\n");
  }

  if (intent === "order") {
    return [
      `${greetingLine()} Sure, I can help place the order.`,
      "Please send:",
      "1. Product name",
      "2. Quantity",
      "3. Delivery city",
      "4. Preferred payment method: cash on delivery, bank transfer, or online card payment",
      "",
      confirmationLine(),
    ].join("\n");
  }

  if (intent === "image_help") {
    return [
      `${greetingLine()} You can send a clear face photo in natural light if you want routine guidance.`,
      "I can guide only for cosmetic concerns like oily look, dryness, dullness, or product matching. I cannot diagnose medical skin conditions.",
      humanClose(),
    ].join("\n");
  }

  if (intent === "thanks") {
    return [
      "You're welcome. Send me the product name or your skin concern anytime and I'll help you choose.",
      confirmationLine(),
    ].join("\n");
  }

  const products = findProducts(message, 4);
  return [
    `${greetingLine()} Thank you for messaging us.`,
    "Based on your message, these products may help:",
    productLines(products),
    "",
    humanClose(),
    confirmationLine(),
  ].join("\n");
}

async function sendWhatsAppMessage(to, text) {
  if (!accessToken || !phoneNumberId) {
    console.log("Reply preview:", { to, text });
    return false;
  }

  const response = await fetch(`https://graph.facebook.com/${graphApiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { preview_url: false, body: text },
    }),
  });

  if (!response.ok) {
    console.error("WhatsApp send failed:", await response.text());
    return false;
  }
  return true;
}

async function notifyOwner(customerNumber, incomingText, intent) {
  if (!ownerNumber || ownerNumber === customerNumber || !["owner_handoff", "order"].includes(intent)) return;
  const note = [
    `New ${businessName} WhatsApp lead`,
    `Customer: ${customerNumber}`,
    `Intent: ${intent}`,
    `Message: ${incomingText}`,
  ].join("\n");
  await sendWhatsAppMessage(ownerNumber, note);
}

function readBody(request, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        request.destroy();
        resolve("");
        return;
      }
      body += chunk;
    });
    request.on("end", () => resolve(body));
    request.on("error", () => resolve(""));
  });
}

function verifyMetaSignature(rawBody, signature) {
  if (!metaAppSecret || !/^sha256=[a-f0-9]{64}$/i.test(String(signature || ""))) return false;
  const expected = `sha256=${crypto.createHmac("sha256", metaAppSecret).update(rawBody).digest("hex")}`;
  return safeEqual(expected.toLowerCase(), String(signature).toLowerCase());
}

function normalizeContact(contact) {
  return String(contact || "").trim().toLowerCase();
}

function isEmail(contact) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
}

function phoneDigits(contact) {
  const digits = String(contact || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return `94${digits.slice(1)}`;
  return digits;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    address: user.address,
    gender: user.gender,
    contact: user.contact,
    verificationStatus: user.verificationStatus || "verified",
    verifiedAt: user.verifiedAt || "",
    disabled: Boolean(user.disabled),
    lastLoginAt: user.lastLoginAt || "",
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(String(password || ""), salt, 120000, 32, "sha256").toString("hex");
  return { salt, hash };
}

function verifyPassword(user, password) {
  if (!user?.passwordHash || !user?.passwordSalt) return false;
  const { hash } = hashPassword(password, user.passwordSalt);
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(user.passwordHash));
}

function upsertUser(payload) {
  const now = new Date().toISOString();
  const contact = normalizeContact(payload.contact);
  if (!contact) throw new Error("Email or phone is required.");
  const existingIndex = users.findIndex((user) => normalizeContact(user.contact) === contact);
  const existing = existingIndex >= 0 ? users[existingIndex] : {};
  const passwordFields = payload.password ? hashPassword(payload.password) : {};
  const user = {
    id: existing.id || `CHLK-USER-${Date.now()}`,
    name: String(payload.name || existing.name || "").slice(0, 120),
    address: String(payload.address || existing.address || "").slice(0, 220),
    gender: String(payload.gender || existing.gender || "").slice(0, 40),
    contact,
    passwordHash: passwordFields.hash || existing.passwordHash || "",
    passwordSalt: passwordFields.salt || existing.passwordSalt || "",
    verificationStatus: payload.verificationStatus || existing.verificationStatus || "verified",
    verifiedAt: payload.verifiedAt || existing.verifiedAt || "",
    disabled: Boolean(payload.disabled ?? existing.disabled ?? false),
    lastLoginAt: payload.lastLoginAt || existing.lastLoginAt || "",
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };
  if (existingIndex >= 0) users[existingIndex] = { ...existing, ...user };
  else users.unshift(user);
  return user;
}

async function sendOtpEmail(contact, code) {
  if (!resendApiKey) return { ok: false, message: "Email sending is not configured yet." };
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: otpFromEmail,
      to: [contact],
      subject: "Your Cosmetic House verification code",
      text: `Your Cosmetic House verification code is ${code}. It expires in 10 minutes.`,
    }),
  });
  if (!response.ok) return { ok: false, message: await response.text() };
  return { ok: true };
}

async function sendOtp(contact, code) {
  if (isEmail(contact)) return sendOtpEmail(contact, code);
  const phone = phoneDigits(contact);
  if (!phone) return { ok: false, message: "Enter a valid email or phone number." };
  const sent = await sendWhatsAppMessage(phone, `Your Cosmetic House verification code is ${code}. It expires in 10 minutes.`);
  return sent ? { ok: true } : { ok: false, message: "WhatsApp OTP could not be sent. Use email or try again." };
}

function send(response, status, body, contentType = "text/plain") {
  response.writeHead(status, {
    "Content-Type": `${contentType}; charset=utf-8`,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function cleanPath(pathname) {
  return String(pathname || "").replace(/\/+$/, "") || "/";
}

function parseFormBody(body) {
  return Object.fromEntries(new URLSearchParams(body));
}

function verifyPayhereNotification(fields) {
  if (!payhereMerchantSecret || String(fields.merchant_id || "") !== String(payhereMerchantId || "")) return false;
  const expected = md5(
    `${fields.merchant_id}${fields.order_id}${fields.payhere_amount}${fields.payhere_currency}${fields.status_code}${md5(payhereMerchantSecret)}`,
  );
  return safeEqual(expected, String(fields.md5sig || "").toUpperCase());
}

function sendJson(response, status, payload, origin = "") {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": origin || siteOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Pin, Authorization",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function md5(value) {
  return crypto.createHash("md5").update(String(value)).digest("hex").toUpperCase();
}

function moneyAmount(value) {
  return Number(value || 0).toFixed(2);
}

function payhereHash({ merchantId, orderId, amount, currency }) {
  return md5(`${merchantId}${orderId}${amount}${currency}${md5(payhereMerchantSecret)}`);
}

function parseOrderItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => ({
      name: String(item?.name || "").slice(0, 160),
      price: Number(item?.price || 0),
      quantity: Number(item?.quantity || 1),
    }))
    .filter((item) => item.name && item.price > 0);
}

function payhereCheckoutUrl() {
  return payhereMode === "live" ? "https://www.payhere.lk/pay/checkout" : "https://sandbox.payhere.lk/pay/checkout";
}

function publicPaymentBase(request) {
  if (paymentPublicUrl) return paymentPublicUrl.replace(/\/$/, "");
  return `${request.headers["x-forwarded-proto"] || "https"}://${request.headers.host}`;
}

function buildPayhereFields(payload, request) {
  if (!payhereMerchantId || !payhereMerchantSecret) {
    throw new Error("PayHere merchant credentials are not configured on the private server.");
  }

  const items = parseOrderItems(payload.items);
  if (!items.length) throw new Error("Cart is empty.");

  const orderId = String(payload.orderId || "").trim();
  if (!orderId) throw new Error("Order ID is required.");

  const amount = moneyAmount(payload.amount);
  if (Number(amount) <= 0) throw new Error("Order amount is invalid.");

  const currency = "LKR";
  const customer = payload.customer || {};
  const fullName = String(customer.name || "Cosmetic House Customer").trim();
  const [firstName, ...lastNameParts] = fullName.split(/\s+/);
  const baseUrl = publicPaymentBase(request);

  return {
    payment: {
      sandbox: payhereMode !== "live",
      merchant_id: payhereMerchantId,
      notify_url: `${baseUrl}/payhere/notify`,
      order_id: orderId,
      items: items.map((item) => item.name).join(", ").slice(0, 255),
      currency,
      amount,
      first_name: firstName || "Customer",
      last_name: lastNameParts.join(" ") || "-",
      email: String(customer.email || "cosmetichouse.lk@gmail.com").trim(),
      phone: String(customer.phone || "").trim(),
      address: String(customer.address || "").trim(),
      city: String(customer.city || "").trim(),
      country: "Sri Lanka",
      delivery_address: String(customer.address || "").trim(),
      delivery_city: String(customer.city || "").trim(),
      delivery_country: "Sri Lanka",
      custom_1: JSON.stringify(items).slice(0, 255),
      custom_2: businessName,
      hash: payhereHash({ merchantId: payhereMerchantId, orderId, amount, currency }),
    },
  };
}

await loadData();

http
  .createServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const origin = corsOrigin(request.headers.origin);

    if (request.method === "OPTIONS" && (url.pathname.startsWith("/api/") || url.pathname === "/payhere/notify")) {
      sendJson(response, 200, { ok: true }, origin);
      return;
    }

    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(
        response,
        200,
        {
          ok: true,
          catalogProducts: catalog.length,
          apiConfigured: Boolean(accessToken && phoneNumberId),
          ownerNumberConfigured: Boolean(ownerNumber),
          payhereConfigured: Boolean(payhereMerchantId && payhereMerchantSecret),
          database: supabaseEnabled ? "supabase" : sqliteStore ? "sqlite" : "local-json",
          payhereMode,
        },
        origin,
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/visits") {
      if (!allowRate(request, "visit", 60, 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many requests." }, origin);
        return;
      }
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const visit = {
          id: String(payload.id || crypto.randomUUID()),
          page: String(payload.page || "/").slice(0, 180),
          referrer: String(payload.referrer || "").slice(0, 220),
          userAgent: String(request.headers["user-agent"] || "").slice(0, 240),
          createdAt: new Date().toISOString(),
        };
        visits.push(visit);
        await saveVisits();
        sendJson(response, 200, { ok: true }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/visits") {
      if (!requireAdminRole(request, ["owner"], response, origin)) return;
      sendJson(response, 200, { ok: true, visits }, origin);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/products") {
      sendJson(response, 200, { ok: true, products: catalog }, origin);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/cart") {
      const contact = normalizeContact(url.searchParams.get("contact"));
      if (!contact) {
        sendJson(response, 400, { ok: false, message: "Customer contact is required." }, origin);
        return;
      }
      if (!authorizeCustomer(request, contact)) {
        sendJson(response, 401, { ok: false, message: "Please sign in to access your saved cart." }, origin);
        return;
      }
      const cart = carts.find((item) => normalizeContact(item.contact) === contact) || { contact, items: [] };
      sendJson(response, 200, { ok: true, cart }, origin);
      return;
    }

    if (request.method === "PUT" && url.pathname === "/api/cart") {
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const contact = normalizeContact(payload.contact);
        if (!contact) throw new Error("Customer contact is required.");
        if (!authorizeCustomer(request, contact)) {
          sendJson(response, 401, { ok: false, message: "Please sign in to update your cart." }, origin);
          return;
        }
        const cart = {
          id: payload.id || contact,
          userId: payload.userId || "",
          contact,
          items: Array.isArray(payload.items) ? payload.items.map(cleanOrderItem) : [],
          updatedAt: new Date().toISOString(),
          createdAt: payload.createdAt || new Date().toISOString(),
        };
        const index = carts.findIndex((item) => normalizeContact(item.contact) === contact);
        if (index >= 0) carts[index] = { ...carts[index], ...cart };
        else carts.unshift(cart);
        await saveCarts();
        sendJson(response, 200, { ok: true, cart }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/wishlist") {
      const contact = normalizeContact(url.searchParams.get("contact"));
      if (!contact) {
        sendJson(response, 400, { ok: false, message: "Customer contact is required." }, origin);
        return;
      }
      if (!authorizeCustomer(request, contact)) {
        sendJson(response, 401, { ok: false, message: "Please sign in to access your wishlist." }, origin);
        return;
      }
      sendJson(response, 200, { ok: true, wishlist: wishlist.filter((item) => normalizeContact(item.contact) === contact) }, origin);
      return;
    }

    if (request.method === "PUT" && url.pathname === "/api/wishlist") {
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const contact = normalizeContact(payload.contact);
        if (!contact) throw new Error("Customer contact is required.");
        if (!authorizeCustomer(request, contact)) {
          sendJson(response, 401, { ok: false, message: "Please sign in to update your wishlist." }, origin);
          return;
        }
        const incoming = Array.isArray(payload.items) ? payload.items : [];
        wishlist = wishlist.filter((item) => normalizeContact(item.contact) !== contact);
        wishlist.unshift(
          ...incoming.map((item) => ({
            ...item,
            contact,
            userId: payload.userId || item.userId || "",
            productId: item.productId || item.slug || item.product?.slug || item.product?.id || "",
            createdAt: item.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })),
        );
        await saveWishlist();
        sendJson(response, 200, { ok: true, wishlist: wishlist.filter((item) => normalizeContact(item.contact) === contact) }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/users") {
      if (!requireAdminRole(request, ["owner"], response, origin)) return;
      sendJson(response, 200, { ok: true, users: users.map(publicUser) }, origin);
      return;
    }

    if (request.method === "PUT" && url.pathname === "/api/users/profile") {
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const contact = normalizeContact(payload.contact);
        if (!authorizeCustomer(request, contact)) {
          sendJson(response, 401, { ok: false, message: "Please sign in to update your profile." }, origin);
          return;
        }
        const existingIndex = users.findIndex((user) => normalizeContact(user.contact) === contact);
        if (existingIndex < 0) throw new Error("Create an account first.");
        users[existingIndex] = {
          ...users[existingIndex],
          name: String(payload.name || "").slice(0, 120),
          address: String(payload.address || "").slice(0, 220),
          gender: String(payload.gender || "").slice(0, 40),
          updatedAt: new Date().toISOString(),
        };
        await saveUsers();
        sendJson(response, 200, { ok: true, user: publicUser(users[existingIndex]) }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/auth/request-otp") {
      if (!allowRate(request, "otp-request", 3, 15 * 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many verification requests. Please try again later." }, origin);
        return;
      }
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const contact = normalizeContact(payload.contact);
        if (!contact) throw new Error("Email or phone is required.");
        if (!String(payload.password || "").trim()) throw new Error("Password is required.");
        const existingUser = users.find((item) => normalizeContact(item.contact) === contact);
        if (existingUser?.verificationStatus === "verified") throw new Error("An account already exists. Please login instead.");
        upsertUser({ ...(payload.profile || {}), contact, password: payload.password, verificationStatus: "pending" });
        await saveUsers();
        const code = String(crypto.randomInt(100000, 999999));
        const expiresAt = Date.now() + 10 * 60 * 1000;
        const delivery = await sendOtp(contact, code);
        if (!delivery.ok) throw new Error(delivery.message || "Verification code could not be sent.");
        otpSessions.set(contact, { code, expiresAt, attempts: 0, profile: payload.profile || {} });
        sendJson(response, 200, { ok: true, message: "Verification code sent." }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/auth/verify-otp") {
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const contact = normalizeContact(payload.contact);
        const session = otpSessions.get(contact);
        if (!session) throw new Error("Request a fresh verification code.");
        session.attempts += 1;
        if (session.attempts > 5) {
          otpSessions.delete(contact);
          throw new Error("Too many attempts. Request a new code.");
        }
        if (Date.now() > session.expiresAt) {
          otpSessions.delete(contact);
          throw new Error("Verification code expired.");
        }
        if (String(payload.code || "").trim() !== session.code) throw new Error("Incorrect verification code.");
        const user = upsertUser({
          ...session.profile,
          ...payload.profile,
          contact,
          verificationStatus: "verified",
          verifiedAt: new Date().toISOString(),
        });
        await saveUsers();
        otpSessions.delete(contact);
        const token = issueCustomerSession(contact);
        sendJson(response, 200, { ok: true, user: publicUser(user), token }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/auth/session") {
      const authorization = String(request.headers.authorization || "");
      const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
      const session = authSessions.get(token);
      if (!session || session.expiresAt < Date.now()) {
        if (token) authSessions.delete(token);
        sendJson(response, 401, { ok: false, message: "Session expired. Please sign in again." }, origin);
        return;
      }
      const user = users.find((item) => normalizeContact(item.contact) === session.contact);
      if (!user || user.disabled || user.verificationStatus === "pending") {
        authSessions.delete(token);
        sendJson(response, 401, { ok: false, message: "Session is no longer valid. Please sign in again." }, origin);
        return;
      }
      sendJson(response, 200, { ok: true, user: publicUser(user) }, origin);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/auth/logout") {
      const authorization = String(request.headers.authorization || "");
      const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
      if (token) authSessions.delete(token);
      sendJson(response, 200, { ok: true }, origin);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/auth/login") {
      if (!allowRate(request, "login", 8, 15 * 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many login attempts. Please try again later." }, origin);
        return;
      }
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const contact = normalizeContact(payload.contact);
        const user = users.find((item) => normalizeContact(item.contact) === contact);
        if (!user) throw new Error("Create an account first, then login.");
        if (user.disabled) throw new Error("This account is currently blocked. Please contact Cosmetic House.");
        if (user.verificationStatus === "pending") throw new Error("Verify your account first. Tap Sign up and request a fresh code.");
        if (!verifyPassword(user, payload.password)) throw new Error("Incorrect password.");
        user.lastLoginAt = new Date().toISOString();
        user.updatedAt = user.lastLoginAt;
        await saveUsers();
        const token = issueCustomerSession(contact);
        sendJson(response, 200, { ok: true, user: publicUser(user), token }, origin);
      } catch (error) {
        sendJson(response, 401, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/payhere/checkout") {
      if (!allowRate(request, "payhere-checkout", 8, 10 * 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many payment attempts. Please try again later." }, origin);
        return;
      }
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const order = normalizeOrder(payload, "card-checkout");
        upsertOrder(order);
        await saveOrders();
        sendJson(response, 200, buildPayhereFields({ ...payload, items: order.items, amount: order.total, orderId: order.id }, request), origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/login") {
      if (!allowRate(request, "admin-login", 5, 15 * 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many admin login attempts. Please try again later." }, origin);
        return;
      }
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        let session;
        if (String(payload.pin || "").trim()) {
          if (!adminPin || !safeEqual(String(payload.pin || "").trim(), adminPin)) {
            sendJson(response, 401, { ok: false, message: "Incorrect owner PIN." }, origin);
            return;
          }
          session = adminSessions.issue({ username: "owner", role: "owner" });
        } else {
          const username = normalizeStaffUsername(payload.username);
          const account = staffAccounts.find((item) => item.username === username && item.active);
          if (!account || !(await verifyStaffPassword(payload.password, account.passwordHash))) {
            sendJson(response, 401, { ok: false, message: "Invalid username or password." }, origin);
            return;
          }
          account.lastLoginAt = new Date().toISOString();
          account.updatedAt = account.lastLoginAt;
          if (sqliteStore) {
            sqliteStore.db.prepare("UPDATE staff_accounts SET updated_at=? WHERE id=?").run(account.updatedAt, Number(account.id));
          } else {
            await mkdir(staffAccountsFile.split("/").slice(0, -1).join("/") || ".", { recursive: true });
            const temporary = `${staffAccountsFile}.tmp`;
            await writeFile(temporary, JSON.stringify(staffAccounts, null, 2), { mode: 0o600 });
            await (await import("node:fs/promises")).rename(temporary, staffAccountsFile);
          }
          session = adminSessions.issue({ username: account.username, role: account.role, accountId: account.id, credentialHash: account.passwordHash });
        }
        sendJson(response, 200, {
          ok: true,
          token: session.token,
          user: { username: session.username, role: session.role },
          expiresAt: new Date(session.expiresAt).toISOString(),
        }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/admin/session") {
      const session = getAdminSession(request);
      if (!session) { sendJson(response, 401, { ok: false, message: "Admin session expired." }, origin); return; }
      sendJson(response, 200, { ok: true, user: { username: session.username, role: session.role, expiresAt: new Date(session.expiresAt).toISOString() } }, origin);
      return;
    }

    if (url.pathname === "/api/admin/staff" && request.method === "GET") {
      if (!requireAdminRole(request, ["owner"], response, origin)) return;
      sendJson(response, 200, { ok: true, staff: staffAccounts.map(publicStaffAccount) }, origin);
      return;
    }

    if (url.pathname === "/api/admin/staff" && request.method === "POST") {
      if (!requireAdminRole(request, ["owner"], response, origin)) return;
      if (!allowRate(request, "admin-staff-create", 10, 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many staff account changes. Try again shortly." }, origin);
        return;
      }
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const username = normalizeStaffUsername(payload.username);
        if (staffAccounts.some((item) => item.username === username)) throw new Error("That username is already in use.");
        const role = validateStaffRole(payload.role);
        const email = String(payload.email || "").trim().slice(0, 160);
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
        const now = new Date().toISOString();
        const account = {
          id: crypto.randomUUID(), username, email, passwordHash: await hashStaffPassword(payload.password),
          role, active: true, createdAt: now, updatedAt: now,
        };
        const saved = await saveStaffAccount(account);
        const index = staffAccounts.findIndex((item) => item.username === username);
        if (index >= 0) staffAccounts[index] = saved;
        else staffAccounts.unshift(saved);
        sendJson(response, 201, { ok: true, staff: publicStaffAccount(saved) }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message || "Staff account could not be created." }, origin);
      }
      return;
    }

    if (url.pathname.startsWith("/api/admin/staff/") && request.method === "PUT") {
      if (!requireAdminRole(request, ["owner"], response, origin)) return;
      try {
        const id = decodeURIComponent(url.pathname.split("/").pop() || "");
        const index = staffAccounts.findIndex((item) => String(item.id) === id);
        if (index < 0) throw new Error("Staff account not found.");
        const payload = JSON.parse((await readBody(request)) || "{}");
        const current = staffAccounts[index];
        const next = { ...current, updatedAt: new Date().toISOString() };
        if (Object.hasOwn(payload, "active")) next.active = Boolean(payload.active);
        if (Object.hasOwn(payload, "role")) next.role = validateStaffRole(payload.role);
        if (Object.hasOwn(payload, "email")) {
          next.email = String(payload.email || "").trim().slice(0, 160);
          if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) throw new Error("Enter a valid email address.");
        }
        if (payload.password) next.passwordHash = await hashStaffPassword(payload.password);
        const saved = await saveStaffAccount(next);
        staffAccounts[index] = saved;
        sendJson(response, 200, { ok: true, staff: publicStaffAccount(saved) }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message || "Staff account could not be updated." }, origin);
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/admin/logout") {
      adminSessions.revoke(adminSessionToken(request));
      sendJson(response, 200, { ok: true }, origin);
      return;
    }

    if (url.pathname === "/api/admin/invoices" && request.method === "GET") {
      if (!requireAdminRole(request, ["owner", "manager"], response, origin)) return;
      sendJson(response, 200, { ok: true, invoices: invoices.map(publicInvoice) }, origin);
      return;
    }

    if (url.pathname === "/api/admin/invoices" && request.method === "POST") {
      if (!requireAdminRole(request, ["owner", "manager"], response, origin)) return;
      if (!allowRate(request, "admin-invoice-create", 20, 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many invoice requests. Please try again shortly." }, origin);
        return;
      }
      let fileName = "";
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const orderId = String(payload.orderId || "").trim().slice(0, 48);
        const order = orders.find((item) => item.id === orderId);
        if (!order) throw new Error("Order not found.");
        const existing = invoices.find((item) => item.orderId === orderId);
        if (existing) {
          sendJson(response, 200, { ok: true, invoice: publicInvoice(existing), existing: true }, origin);
          return;
        }
        const generatedAt = new Date().toISOString();
        const suffix = crypto.randomBytes(5).toString("hex").toUpperCase();
        const invoice = {
          orderId,
          invoiceNumber: `CHLK-${generatedAt.slice(0,10).replace(/-/g,"")}-${suffix}`,
          generatedAt,
          updatedAt: generatedAt,
          fileName: `pending-${suffix}`,
        };
        const pdf = createInvoicePdf(invoice, order);
        try {
          fileName = await invoiceFiles.write(suffix, pdf);
        } catch (fileError) {
          if (fileError.code !== "EEXIST") throw fileError;
          throw new Error("Invoice filename collision. Please retry.");
        }
        invoice.fileName = fileName;
        const saved = await saveInvoiceRecord(invoice);
        if (!invoices.some((item) => item.invoiceNumber === saved.invoiceNumber)) invoices.unshift(saved);
        try {
          const actor = adminSessions.get(adminSessionToken(request))?.username || "admin";
          if (sqliteStore) sqliteStore.db.prepare("INSERT INTO audit_logs(actor,action,entity_type,entity_id,change_summary,created_at) VALUES(?,?,?,?,?,?)")
            .run(actor, "invoice.created", "invoice", saved.id, `Created ${saved.invoiceNumber} for order ${orderId}`, generatedAt);
        } catch (auditError) {
          console.warn("Invoice audit entry could not be recorded:", auditError.message);
        }
        // Metadata is committed. Preserve the PDF even if response handling fails.
        fileName = "";
        sendJson(response, 201, { ok: true, invoice: publicInvoice(saved) }, origin);
      } catch (error) {
        if (fileName) {
          try { await unlink(join(invoiceDirectory, fileName)); } catch {}
        }
        sendJson(response, 400, { ok: false, message: error.message || "Invoice could not be generated." }, origin);
      }
      return;
    }

    if (url.pathname.startsWith("/api/admin/invoices/") && url.pathname.endsWith("/pdf") && request.method === "GET") {
      if (!requireAdminRole(request, ["owner", "manager"], response, origin)) return;
      try {
        const id = decodeURIComponent(url.pathname.split("/").at(-2) || "");
        const invoice = invoices.find((item) => String(item.id) === id);
        if (!invoice) {
          sendJson(response, 404, { ok: false, message: "Invoice not found." }, origin);
          return;
        }
        const pdf = await invoiceFiles.readFileName(invoice.fileName);
        response.writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Length": pdf.length,
          "Content-Disposition": `attachment; filename="${invoice.invoiceNumber}.pdf"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        });
        response.end(pdf);
      } catch (error) {
        sendJson(response, 404, { ok: false, message: "Invoice PDF is unavailable. Check the configured persistent invoice directory." }, origin);
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/orders") {
      if (!requireAdminRole(request, ["owner", "manager", "staff"], response, origin)) return;
      const session = getAdminSession(request);
      const visibleOrders = session.role === "staff" ? orders.map((order) => {
        const customer = { ...(order.customer || {}) };
        delete customer.email;
        delete customer.locationLink;
        const { notes, ...safeOrder } = order;
        return { ...safeOrder, customer };
      }) : orders;
      sendJson(response, 200, { ok: true, orders: visibleOrders }, origin);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/customer/orders") {
      const contact = normalizeContact(url.searchParams.get("contact"));
      if (!contact) {
        sendJson(response, 400, { ok: false, message: "Customer contact is required." }, origin);
        return;
      }
      if (!authorizeCustomer(request, contact)) {
        sendJson(response, 401, { ok: false, message: "Sign in to view your order history." }, origin);
        return;
      }
      const customerOrders = orders.filter((order) => {
        const email = normalizeContact(order.customer?.email);
        const phone = normalizeContact(order.customer?.phone);
        return email === contact || phone === contact;
      });
      sendJson(response, 200, { ok: true, orders: customerOrders.slice(0, 50) }, origin);
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/orders") {
      if (!allowRate(request, "new-order", 10, 10 * 60_000)) {
        sendJson(response, 429, { ok: false, message: "Too many order submissions. Please try again later." }, origin);
        return;
      }
      try {
        const payload = JSON.parse((await readBody(request)) || "{}");
        const requestedSource = String(payload.source || "website");
        if (requestedSource === "manual" && !requireAdminRole(request, ["owner", "manager", "staff"], response, origin)) return;
        const allowedSource = requestedSource === "manual" ? "manual" : requestedSource === "website-shopify" ? "website-shopify" : "website";
        const order = normalizeOrder(payload, allowedSource);
        upsertOrder(order);
        await saveOrders();
        if (ownerNumber && order.source !== "website-shopify") {
          await sendWhatsAppMessage(
            ownerNumber,
            [
              `New ${businessName} order`,
              `Order ID: ${order.id}`,
              `Customer: ${order.customer.name || "-"} ${order.customer.phone || ""}`,
              `Total: ${money(order.total)}`,
              `Payment: ${order.paymentMethod}`,
            ].join("\n"),
          );
        }
        sendJson(response, 200, { ok: true, order }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "PUT" && url.pathname.startsWith("/api/orders/")) {
      const actor = getAdminSession(request);
      if (!actor || !requireAdminRole(request, ["owner", "manager", "staff"], response, origin)) return;
      try {
        const id = decodeURIComponent(url.pathname.split("/").pop() || "");
        const requested = JSON.parse((await readBody(request)) || "{}");
        const allowedFields = actor.role === "owner" ? null : actor.role === "manager"
          ? new Set(["status", "tracking", "notes", "activityText"])
          : new Set(["status", "tracking", "activityText"]);
        const payload = allowedFields ? Object.fromEntries(Object.entries(requested).filter(([key]) => allowedFields.has(key))) : requested;
        if (payload.status && !["New Order", "Checkout Started", "Pending", "Confirmed", "Packed", "Dispatched", "Delivered", "Cancelled"].includes(payload.status)) {
          throw new Error("Unsupported order status.");
        }
        const index = orders.findIndex((order) => order.id === id);
        if (index < 0) throw new Error("Order not found.");
        const activity = [...(orders[index].activity || []), { at: new Date().toISOString(), text: payload.activityText || "Order updated", actor: actor.username }];
        orders[index] = { ...orders[index], ...payload, id, updatedAt: new Date().toISOString(), activity };
        await saveOrders();
        sendJson(response, 200, { ok: true, order: orders[index] }, origin);
      } catch (error) {
        sendJson(response, 400, { ok: false, message: error.message }, origin);
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/webhooks/shopify/orders") {
      const rawBody = await readBody(request);
      const signature = String(request.headers["x-shopify-hmac-sha256"] || "");
      const topic = String(request.headers["x-shopify-topic"] || "").toLowerCase();
      const verified = verifyShopifyWebhook(rawBody, signature, shopifyWebhookSecret);
      if (!verified) {
        send(response, 401, "Invalid Shopify webhook signature");
        return;
      }
      if (!isSupportedShopifyOrderTopic(topic)) {
        send(response, 200, "Ignored");
        return;
      }
      try {
        const shopifyOrder = JSON.parse(rawBody || "{}");
        const reference = shopifyOrderReference(shopifyOrder.note_attributes);
        const shopifyId = String(shopifyOrder.id || "").trim();
        if (!shopifyId) throw new Error("Shopify order ID is missing.");
        const existing = reference
          ? orders.find((order) => order.id === reference)
          : orders.find((order) => order.shopifyOrderId === shopifyId);
        if (existing?.shopifyOrderId && existing.shopifyOrderId !== shopifyId) {
          send(response, 409, "Shopify order reference conflict");
          return;
        }
        const eventId = String(request.headers["x-shopify-event-id"] || "").trim();
        if (isDuplicateShopifyEvent(existing, eventId)) {
          send(response, 200, "Already processed");
          return;
        }
        const orderId = existing?.id || reference || `SHOPIFY-${shopifyId}`;
        const financialStatus = String(shopifyOrder.financial_status || "").toLowerCase();
        const paymentStatus = financialStatus === "paid" ? "Paid"
          : financialStatus === "refunded" || financialStatus === "partially_refunded" ? "Refunded"
          : financialStatus === "voided" ? "Voided" : "Pending";
        const lineItems = (Array.isArray(shopifyOrder.line_items) ? shopifyOrder.line_items : []).map((item) => ({
          name: String(item?.title || item?.name || "Shopify item").slice(0, 160),
          slug: "",
          price: Math.max(0, Number(item?.price || 0)),
          quantity: Math.min(20, Math.max(1, Number(item?.quantity || 1))),
        }));
        const total = Math.max(0, Number(shopifyOrder.total_price || 0));
        const now = new Date().toISOString();
        const nextOrder = {
          ...(existing || {}),
          id: orderId,
          source: "website-shopify",
          shopifyOrderId: shopifyId,
          shopifyOrderNumber: String(shopifyOrder.name || shopifyOrder.order_number || shopifyId).slice(0, 80),
          status: financialStatus === "paid" ? "Confirmed" : financialStatus === "refunded" || financialStatus === "voided" ? "Cancelled" : "New Order",
          paymentMethod: "Shopify",
          paymentStatus,
          customer: {
            name: [shopifyOrder.customer?.first_name, shopifyOrder.customer?.last_name].filter(Boolean).join(" ") || existing?.customer?.name || "Shopify customer",
            email: String(shopifyOrder.email || shopifyOrder.customer?.email || existing?.customer?.email || "").slice(0, 160),
            phone: String(shopifyOrder.phone || shopifyOrder.customer?.phone || existing?.customer?.phone || "").slice(0, 80),
            city: String(shopifyOrder.shipping_address?.city || existing?.customer?.city || "").slice(0, 120),
            district: String(shopifyOrder.shipping_address?.province || existing?.customer?.district || "").slice(0, 120),
            address: [shopifyOrder.shipping_address?.address1, shopifyOrder.shipping_address?.address2].filter(Boolean).join(", ").slice(0, 300) || existing?.customer?.address || "",
            locationLink: existing?.customer?.locationLink || "",
          },
          items: lineItems.length ? lineItems : existing?.items || [],
          subtotal: Math.max(0, Number(shopifyOrder.subtotal_price || total)),
          delivery: Math.max(0, Number(shopifyOrder.total_shipping_price_set?.shop_money?.amount || 0)),
          discount: Math.max(0, Number(shopifyOrder.total_discounts || 0)),
          total,
          tracking: existing?.tracking || "",
          notes: [existing?.notes, `Shopify order ${shopifyOrder.name || shopifyId}`].filter(Boolean).join(" | ").slice(0, 500),
          createdAt: existing?.createdAt || shopifyOrder.created_at || now,
          updatedAt: now,
          shopifyWebhookEventIds: [
            ...new Set([...(existing?.shopifyWebhookEventIds || []), ...(eventId ? [eventId] : [])]),
          ].slice(-100),
          activity: [
            ...(existing?.activity || []),
            { at: now, text: `Verified Shopify webhook: ${topic} (${paymentStatus})` },
          ].slice(-30),
        };
        upsertOrder(nextOrder);
        await saveOrders();
        send(response, 200, "OK");
      } catch (error) {
        console.error("Shopify order webhook processing failed:", error.message);
        send(response, 400, "Invalid Shopify order payload");
      }
      return;
    }

    if (request.method === "POST" && url.pathname === "/payhere/notify") {
      const fields = parseFormBody(await readBody(request));
      const verified = verifyPayhereNotification(fields);
      const paid = verified && String(fields.status_code) === "2";
      console.log("PayHere notification", { verified, paid, orderId: fields.order_id, amount: fields.payhere_amount });
      const orderIndex = orders.findIndex((order) => order.id === fields.order_id);
      const order = orderIndex >= 0 ? orders[orderIndex] : null;
      const decision = evaluatePayhereNotification({
        verified,
        statusCode: fields.status_code,
        amount: fields.payhere_amount,
        currency: fields.payhere_currency,
        order,
        existingPaymentStatus: order?.paymentStatus,
      });
      const paymentConfirmed = decision.paid;
      if (decision.shouldUpdate && order) {
        order.paymentStatus = paymentConfirmed ? "Paid" : "Payment Failed";
        if (paymentConfirmed) order.status = "Confirmed";
        order.updatedAt = new Date().toISOString();
        order.activity = [
          ...(order.activity || []),
          { at: new Date().toISOString(), text: paymentConfirmed ? "PayHere payment confirmed" : `PayHere callback rejected: ${decision.reason}` },
        ];
        await saveOrders();
      }
      if (paymentConfirmed && ownerNumber) {
        await sendWhatsAppMessage(
          ownerNumber,
          [`Paid ${businessName} order`, `Order ID: ${fields.order_id}`, `Amount: ${fields.payhere_amount} ${fields.payhere_currency}`].join("\n"),
        );
      }
      send(response, 200, "OK");
      return;
    }

    if (request.method === "GET" && cleanPath(url.pathname) === "/webhook") {
      const mode = String(url.searchParams.get("hub.mode") || "").trim();
      const token = String(url.searchParams.get("hub.verify_token") || "").trim();
      const challenge = url.searchParams.get("hub.challenge");
      console.log("WhatsApp webhook verification", {
        mode,
        tokenMatched: token === verifyToken,
        hasChallenge: Boolean(challenge),
        host: request.headers.host,
        userAgent: request.headers["user-agent"],
      });
      if (verifyToken && mode === "subscribe" && token === verifyToken) {
        send(response, 200, challenge || "");
      } else {
        send(response, 403, "Verification failed");
      }
      return;
    }

    if (request.method === "POST" && cleanPath(url.pathname) === "/webhook") {
      const rawBody = await readBody(request);
      if (!verifyMetaSignature(rawBody, request.headers["x-hub-signature-256"])) {
        send(response, 401, "Invalid webhook signature");
        return;
      }
      const payload = JSON.parse(rawBody || "{}");
      const messages = payload.entry?.flatMap((entry) => entry.changes || [])?.flatMap((change) => change.value?.messages || []) || [];

      for (const message of messages) {
        const from = message.from;
        const body = message.text?.body || "";
        if (from && body) {
          const intent = detectIntent(body);
          await sendWhatsAppMessage(from, buildReply(body, from));
          await notifyOwner(from, body, intent);
        }
      }

      send(response, 200, "EVENT_RECEIVED");
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { ok: false, message: "API route not found on this server. Please update the live bot service." }, origin);
      return;
    }

    if (request.method === "POST" && url.pathname === "/preview") {
      let payload;
      try {
        payload = JSON.parse((await readBody(request)) || "{}");
      } catch {
        send(response, 400, "Invalid JSON");
        return;
      }
      const message = payload.message || "";
      send(response, 200, JSON.stringify({ intent: detectIntent(message), botName, reply: buildReply(message, payload.from || "preview") }, null, 2), "application/json");
      return;
    }

    send(response, 200, `${businessName} WhatsApp bot is running.`);
  })
  .listen(port, () => {
    console.log(`${businessName} WhatsApp bot running on http://localhost:${port}`);
  });
