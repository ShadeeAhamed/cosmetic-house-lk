const apiBase = (window.COSMETIC_HOUSE_PAYMENT_API || "").replace(/\/$/, "");
const orderStatuses = ["New Order", "Checkout Started", "Pending", "Confirmed", "Packed", "Dispatched", "Delivered", "Cancelled"];

const state = {
  token: sessionStorage.getItem("cosmetic-house-admin-session") || "",
  orders: [],
  users: [],
  visits: [],
  search: "",
  status: "",
};

const ordersEl = document.querySelector("[data-admin-orders]");
const statsEl = document.querySelector("[data-admin-stats]");
const usersEl = document.querySelector("[data-admin-users]");
const pinInput = document.querySelector("[data-admin-pin]");
const searchInput = document.querySelector("[data-admin-search]");
const statusFilter = document.querySelector("[data-admin-status-filter]");
const connectionEl = document.querySelector("[data-admin-connection]");

function money(value) {
  return `LKR ${Number(value || 0).toLocaleString("en-LK", { maximumFractionDigits: 0 })}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function setConnectionStatus(message, state = "info") {
  if (!connectionEl) return;
  connectionEl.textContent = message;
  connectionEl.dataset.state = state;
}

function localDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function headers() {
  return {
    "Content-Type": "application/json",
    Authorization: state.token ? `Bearer ${state.token}` : "",
  };
}

function localOrders() {
  try {
    return JSON.parse(localStorage.getItem("cosmetic-house-orders")) || [];
  } catch {
    return [];
  }
}

function localUsers() {
  try {
    const accounts = JSON.parse(localStorage.getItem("cosmetic-house-users") || "[]");
    if (Array.isArray(accounts) && accounts.length) return accounts;
    const account = JSON.parse(localStorage.getItem("cosmetic-house-account") || "null");
    return account ? [account] : [];
  } catch {
    return [];
  }
}

function localVisits() {
  try {
    return JSON.parse(localStorage.getItem("cosmetic-house-visits")) || [];
  } catch {
    return [];
  }
}

async function fetchOrders() {
  if (!apiBase) {
    state.orders = localOrders();
    state.users = localUsers();
    state.visits = localVisits();
    setConnectionStatus("Live order service is not configured. Only orders saved in this browser can be shown.", "error");
    render();
    return;
  }

  setConnectionStatus("Connecting to the live order service...", "info");
  try {
    const [ordersResponse, usersResponse, visitsResponse] = await Promise.all([
      fetch(`${apiBase}/api/orders`, { headers: headers(), cache: "no-store" }),
      fetch(`${apiBase}/api/users`, { headers: headers(), cache: "no-store" }),
      fetch(`${apiBase}/api/visits`, { headers: headers(), cache: "no-store" }),
    ]);
    const ordersPayload = await ordersResponse.json().catch(() => ({}));
    const usersPayload = await usersResponse.json().catch(() => ({}));
    const visitsPayload = await visitsResponse.json().catch(() => ({}));
    if (!ordersResponse.ok) {
      throw new Error(ordersPayload.message || (ordersResponse.status === 401 ? "Admin PIN was rejected." : "Could not load live orders."));
    }
    state.orders = ordersPayload.orders || [];
    state.users = usersResponse.ok ? usersPayload.users || [] : [];
    state.visits = visitsResponse.ok ? visitsPayload.visits || [] : [];
    setConnectionStatus(`Connected to live orders. Last refreshed ${new Date().toLocaleTimeString("en-LK")}.`, "success");
  } catch (error) {
    state.orders = [];
    state.users = [];
    state.visits = [];
    setConnectionStatus(
      error.message.toLowerCase().includes("session") || error.message.includes("PIN")
        ? "Admin session expired or not connected. Enter the Admin PIN and select Connect again."
        : "Live order service unavailable. No live orders are being displayed; try Refresh again.",
      "error",
    );
  }
  render();
}

function filteredOrders() {
  const query = state.search.toLowerCase();
  return state.orders.filter((order) => {
    const text = JSON.stringify(order).toLowerCase();
    return (!state.status || order.status === state.status) && (!query || text.includes(query));
  });
}

function renderStats() {
  const orders = state.orders;
  const checkoutLeads = orders.filter((order) => String(order.source || "") === "website-shopify");
  const recordedOrders = orders.filter((order) => String(order.source || "") !== "website-shopify");
  const total = recordedOrders.reduce((sum, order) => sum + Number(order.total || 0), 0);
  const today = localDateKey(new Date());
  const todayOrders = recordedOrders.filter((order) => localDateKey(order.createdAt) === today).length;
  const pending = recordedOrders.filter((order) => !["Delivered", "Cancelled"].includes(order.status)).length;
  const todayUsers = state.users.filter((user) => localDateKey(user.createdAt) === today).length;
  const todayVisits = state.visits.filter((visit) => localDateKey(visit.createdAt) === today).length;
  statsEl.innerHTML = `
    <article><span>Orders in this dashboard</span><strong>${recordedOrders.length}</strong></article>
    <article><span>Today's recorded orders</span><strong>${todayOrders}</strong></article>
    <article><span>Open recorded orders</span><strong>${pending}</strong></article>
    <article><span>Shopify checkout starts</span><strong>${checkoutLeads.length}</strong></article>
    <article><span>User accounts</span><strong>${state.users.length}</strong><small>${todayUsers} today</small></article>
    <article><span>Website visits</span><strong>${state.visits.length}</strong><small>${todayVisits} today</small></article>
    <article><span>Recorded order value</span><strong>${money(total)}</strong></article>
  `;
}

function renderOrders() {
  const orders = filteredOrders();
  ordersEl.innerHTML = orders.length
    ? orders
        .map((order) => {
          const id = escapeHtml(order.id);
          const name = escapeHtml(order.customer?.name || "Customer");
          const phone = escapeHtml(order.customer?.phone || "No phone");
          const phoneDigits = String(order.customer?.phone || "").replace(/\D/g, "");
          const isCheckoutLead = String(order.source || "") === "website-shopify";
          const items = (order.items || []).map((item) => `${escapeHtml(item.name)} x${Number(item.quantity || 1)}`).join(", ");
          const paymentMethod = escapeHtml(order.paymentMethod || order.payment || "Payment pending");
          const paymentStatus = escapeHtml(order.paymentStatus || "Pending");
          const tracking = escapeHtml(order.tracking || "");
          const statusOptions = orderStatuses.map((status) =>
            `<option value="${escapeHtml(status)}" ${order.status === status ? "selected" : ""}>${escapeHtml(status)}</option>`
          ).join("");
          const whatsappText = encodeURIComponent(`Hi, your Cosmetic House order ${order.id} is ${order.status}.`);
          return `
            <article class="admin-order">
              <div class="admin-order-head">
                <div>
                  <strong>${id}</strong>
                  <span>${name} - ${phone}</span>
                  ${isCheckoutLead ? '<small class="admin-order-lead-note">Checkout started only. Check Shopify for a completed order.</small>' : ""}
                </div>
                <select data-status-order="${id}" ${isCheckoutLead ? "disabled aria-label=\"Shopify checkout lead status\"": ""}>
                  ${statusOptions}
                </select>
              </div>
              <p>${items}</p>
              <div class="admin-order-meta">
                <span>${paymentMethod}</span>
                <span>${paymentStatus}</span>
                <strong>${money(order.total)}</strong>
              </div>
              <label>
                <span>Tracking / note</span>
                <input value="${tracking}" data-tracking-order="${id}" placeholder="Courier tracking or internal note" />
              </label>
              <div class="admin-order-actions">
                ${isCheckoutLead ? "" : `<button type="button" data-save-order="${id}">Save update</button>`}
                <button type="button" data-invoice-order="${id}">Invoice</button>
                <a href="https://wa.me/${phoneDigits}?text=${whatsappText}" target="_blank" rel="noreferrer">WhatsApp update</a>
              </div>
            </article>
          `;
        })
        .join("")
    : `<p class="cart-note">No orders match this filter.</p>`;
}

function render() {
  renderStats();
  renderUsers();
  renderOrders();
}

function renderUsers() {
  if (!usersEl) return;
  const users = [...state.users]
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, 12);
  usersEl.innerHTML = users.length
    ? users
        .map((user) => `
            <article class="admin-customer-card">
              <div>
                <strong>${escapeHtml(user.name || "Customer")}</strong>
                <span>${escapeHtml(user.contact || "No contact saved")}</span>
              </div>
              <small>${escapeHtml(user.gender || "Not set")}${user.createdAt ? ` - ${new Date(user.createdAt).toLocaleDateString("en-LK")}` : ""}</small>
              <p>${escapeHtml(user.address || "No address saved yet.")}</p>
            </article>
          `)
        .join("")
    : `<p class="cart-note">No customer accounts yet. New website signups will appear here.</p>`;
}

async function updateOrder(id) {
  const status = document.querySelector(`[data-status-order="${id}"]`)?.value;
  const tracking = document.querySelector(`[data-tracking-order="${id}"]`)?.value || "";
  const body = { status, tracking, activityText: `Status changed to ${status}` };
  if (!apiBase) {
    const saved = localOrders();
    const index = saved.findIndex((order) => order.id === id);
    if (index >= 0) {
      const activity = [...(saved[index].activity || []), { at: new Date().toISOString(), text: body.activityText }];
      saved[index] = { ...saved[index], ...body, id, updatedAt: new Date().toISOString(), activity };
      localStorage.setItem("cosmetic-house-orders", JSON.stringify(saved.slice(0, 50)));
      await fetchOrders();
    }
    return;
  }
  try {
    const response = await fetch(`${apiBase}/api/orders/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("Update failed");
    await fetchOrders();
  } catch {
    alert("Could not update server order. Check the admin PIN and server connection.");
  }
}

function printInvoice(id) {
  const order = state.orders.find((item) => item.id === id);
  if (!order) return;
  const customer = order.customer || {};
  const items = Array.isArray(order.items) ? order.items : [];
  const rows = items.map((item) => {
    const quantity = Math.max(1, Number(item.quantity || 1));
    const unitPrice = Math.max(0, Number(item.price || 0));
    return `<tr><td>${escapeHtml(item.name || "Product")}</td><td class="number">${quantity}</td><td class="number">${money(unitPrice)}</td><td class="number">${money(quantity * unitPrice)}</td></tr>`;
  }).join("");
  const subtotal = Number(order.subtotal ?? items.reduce((sum, item) => sum + Math.max(0, Number(item.price || 0)) * Math.max(1, Number(item.quantity || 1)), 0));
  const delivery = Math.max(0, Number(order.delivery || 0));
  const discount = Math.max(0, Number(order.discount || 0));
  const total = Math.max(0, Number(order.total ?? subtotal + delivery - discount));
  const invoiceDate = order.createdAt && !Number.isNaN(new Date(order.createdAt).getTime())
    ? new Date(order.createdAt).toLocaleDateString("en-LK", { year: "numeric", month: "short", day: "numeric" })
    : new Date().toLocaleDateString("en-LK", { year: "numeric", month: "short", day: "numeric" });
  const win = window.open("", "_blank");
  if (!win) {
    alert("Please allow pop-ups for this admin page to prepare the invoice.");
    return;
  }
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Invoice ${escapeHtml(order.id)} | Cosmetic House LK</title>
<style>
:root{color-scheme:light;font-family:Arial,Helvetica,sans-serif;color:#111}
*{box-sizing:border-box}body{margin:0;padding:32px;background:#f4f3f4}
.toolbar{max-width:820px;margin:0 auto 16px;display:flex;justify-content:flex-end;gap:8px}
button{border:0;border-radius:999px;padding:11px 18px;background:#080808;color:#fff;font-weight:700;cursor:pointer}
button.secondary{background:#ff1493}
.sheet{max-width:820px;margin:auto;padding:48px;background:#fff;border:1px solid #e8e4e7;box-shadow:0 18px 50px rgba(0,0,0,.08)}
.brand{font-size:26px;font-weight:850;letter-spacing:-1px}.brand span{color:#ff1493}
.kicker{margin:6px 0 0;color:#6d6670;font-size:11px;letter-spacing:2px;text-transform:uppercase}
.rule{height:3px;margin:24px 0;background:#ff1493}
.heading{display:flex;justify-content:space-between;gap:24px;align-items:flex-start}
h1{margin:0;font-size:32px;letter-spacing:-1px}.muted{color:#6d6670}
.meta{text-align:right;line-height:1.7;font-size:13px}
.details{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:34px 0}
.details h2{margin:0 0 8px;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#8f0b62}
.details p{margin:4px 0;line-height:1.5;font-size:14px}
[contenteditable=true]{outline:1px dashed transparent;border-radius:3px}
[contenteditable=true]:focus{outline-color:#ff1493;background:#fff6fa}
table{width:100%;border-collapse:collapse;margin-top:18px;font-size:13px}
th{text-align:left;padding:12px 8px;background:#080808;color:#fff;font-size:11px;letter-spacing:.6px}
td{padding:14px 8px;border-bottom:1px solid #eee}
.number{text-align:right;white-space:nowrap}
.totals{width:min(100%,330px);margin:22px 0 0 auto}
.total-row{display:flex;justify-content:space-between;padding:7px 0;font-size:13px}
.grand{margin-top:8px;padding:14px 0;border-top:2px solid #ff1493;font-size:19px;font-weight:800}
.note{margin-top:38px;padding-top:18px;border-top:1px solid #eee;color:#6d6670;font-size:12px;line-height:1.6}
@media(max-width:600px){body{padding:10px}.sheet{padding:22px}.heading{flex-direction:column}.meta{text-align:left}.details{grid-template-columns:1fr}}
@media print{body{padding:0;background:#fff}.toolbar{display:none}.sheet{max-width:none;margin:0;padding:24px;border:0;box-shadow:none}button{display:none}}
</style>
</head>
<body>
<div class="toolbar"><button class="secondary" onclick="window.print()">Print / Save as PDF</button></div>
<main class="sheet">
<header><div class="brand">COSMETIC HOUSE<span>.</span></div><p class="kicker">Beauty, thoughtfully selected</p></header>
<div class="rule"></div>
<section class="heading"><div><p class="kicker">Customer invoice</p><h1>INVOICE</h1></div><div class="meta"><strong>Invoice / Order</strong><br><span contenteditable="true">${escapeHtml(order.id)}</span><br><strong>Date</strong><br><span contenteditable="true">${escapeHtml(invoiceDate)}</span></div></section>
<section class="details">
<div><h2>Bill to</h2><p contenteditable="true"><strong>${escapeHtml(customer.name || "Customer")}</strong></p><p contenteditable="true">${escapeHtml(customer.phone || "")}</p><p contenteditable="true">${escapeHtml(customer.email || "")}</p><p contenteditable="true">${escapeHtml(customer.address || "")}${customer.city ? `, ${escapeHtml(customer.city)}` : ""}</p></div>
<div><h2>Payment details</h2><p>Method: <span contenteditable="true">${escapeHtml(order.paymentMethod || order.payment || "To be confirmed")}</span></p><p>Status: <span contenteditable="true">${escapeHtml(order.paymentStatus || "Pending")}</span></p><p>Order status: <span contenteditable="true">${escapeHtml(order.status || "New Order")}</span></p></div>
</section>
<table><thead><tr><th>Product</th><th class="number">Qty</th><th class="number">Unit price</th><th class="number">Amount</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No item details recorded.</td></tr>'}</tbody></table>
<section class="totals"><div class="total-row"><span>Subtotal</span><strong>${money(subtotal)}</strong></div><div class="total-row"><span>Delivery</span><strong>${money(delivery)}</strong></div><div class="total-row"><span>Discount</span><strong>− ${money(discount)}</strong></div><div class="total-row grand"><span>Total</span><strong>${money(total)}</strong></div></section>
<footer class="note"><p contenteditable="true">Thank you for shopping with Cosmetic House LK. Please contact us if you need assistance with your order.</p><p>cosmetichouse.com.lk</p></footer>
</main>
</body></html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
}

document.querySelector("[data-admin-login]").addEventListener("submit", async (event) => {
  event.preventDefault();
  const pin = pinInput.value.trim();
  if (!apiBase) {
    setConnectionStatus("Live admin login is unavailable because the private order service is not configured.", "error");
    return;
  }
  try {
    const response = await fetch(`${apiBase}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.token) throw new Error(payload.message || "Admin login failed.");
    state.token = payload.token;
    sessionStorage.setItem("cosmetic-house-admin-session", state.token);
    pinInput.value = "";
    await fetchOrders();
  } catch (error) {
    state.token = "";
    sessionStorage.removeItem("cosmetic-house-admin-session");
    setConnectionStatus(error.message || "Admin login failed.", "error");
  }
});

document.querySelector("[data-admin-logout]")?.addEventListener("click", async () => {
  if (apiBase && state.token) {
    try {
      await fetch(`${apiBase}/api/admin/logout`, { method: "POST", headers: headers(), cache: "no-store" });
    } catch {
      // Clearing the browser token still ends this dashboard session locally.
    }
  }
  state.token = "";
  sessionStorage.removeItem("cosmetic-house-admin-session");
  state.orders = [];
  state.users = [];
  state.visits = [];
  render();
  setConnectionStatus("Disconnected. Enter the Admin PIN to reconnect.", "info");
});

document.querySelector("[data-admin-refresh]").addEventListener("click", fetchOrders);
searchInput.addEventListener("input", (event) => {
  state.search = event.target.value;
  renderOrders();
});
statusFilter.addEventListener("change", (event) => {
  state.status = event.target.value;
  renderOrders();
});

ordersEl.addEventListener("click", (event) => {
  const save = event.target.closest("[data-save-order]");
  const invoice = event.target.closest("[data-invoice-order]");
  if (save) updateOrder(save.dataset.saveOrder);
  if (invoice) printInvoice(invoice.dataset.invoiceOrder);
});

document.querySelector("[data-manual-order]").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const price = Number(form.get("price") || 0);
  const delivery = Number(form.get("delivery") || 450);
  const order = {
    id: `CHLK-MANUAL-${Date.now()}`,
    source: "manual",
    status: "New Order",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    payment: form.get("payment"),
    customer: {
      name: form.get("customerName"),
      phone: form.get("customerPhone"),
      city: form.get("deliveryCity"),
      address: form.get("deliveryAddress"),
    },
    items: [{ name: form.get("productName"), price, quantity: 1 }],
    delivery,
    total: price + delivery,
    notes: form.get("notes"),
    activity: [{ at: new Date().toISOString(), text: "Manual order created" }],
  };
  try {
    if (!apiBase) throw new Error("Local dashboard mode");
    const response = await fetch(`${apiBase}/api/orders`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(order),
    });
    if (!response.ok) throw new Error("Manual order failed");
  } catch (error) {
    setConnectionStatus("Manual order was not saved to the live service. Check the connection and Admin PIN.", "error");
    alert(error.message || "Could not save the manual order. Please try again.");
    return;
  }
  event.currentTarget.reset();
  await fetchOrders();
});

fetchOrders();
if (apiBase) window.setInterval(fetchOrders, 60000);
