const apiBase = (window.COSMETIC_HOUSE_PAYMENT_API || "").replace(/\/$/, "");
const orderStatuses = ["New Order", "Checkout Started", "Pending", "Confirmed", "Packed", "Dispatched", "Delivered", "Cancelled"];

const state = {
  token: sessionStorage.getItem("cosmetic-house-admin-session") || "",
  orders: [],
  users: [],
  visits: [],
  staff: [],
  user: null,
  search: "",
  status: "",
};

const ordersEl = document.querySelector("[data-admin-orders]");
const statsEl = document.querySelector("[data-admin-stats]");
const usersEl = document.querySelector("[data-admin-users]");
const pinInput = document.querySelector("[data-admin-pin]");
const usernameInput = document.querySelector("[data-admin-username]");
const staffPanel = document.querySelector("[data-admin-staff-panel]");
const staffListEl = document.querySelector("[data-admin-staff-list]");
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

 
async function loadStaffAccounts() {
  if (state.user?.role !== "owner" || !apiBase) return;
  const response = await fetch(`${apiBase}/api/admin/staff`, { headers: headers(), cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || "Could not load staff accounts.");
  state.staff = payload.staff || [];
  renderStaff();
}

function renderStaff() {
  if (!staffListEl || state.user?.role !== "owner") return;
  staffListEl.innerHTML = state.staff.length ? state.staff.map((account) => `
    <article class="admin-customer-card">
      <div><strong>${escapeHtml(account.username)}</strong><span>${escapeHtml(account.email || "No email")}</span></div>
      <small>${escapeHtml(account.role)} · ${account.active ? "Active" : "Deactivated"}</small>
      ${account.active ? `<button type="button" data-staff-deactivate="${escapeHtml(account.id)}">Deactivate</button>` : ""}
    </article>`).join("") : '<p class="cart-note">No staff accounts created yet.</p>';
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
    const ordersResponse = await fetch(`${apiBase}/api/orders`, { headers: headers(), cache: "no-store" });
    const ordersPayload = await ordersResponse.json().catch(() => ({}));
    if (!ordersResponse.ok) {
      throw new Error(ordersPayload.message || "Could not load live orders.");
    }
    state.orders = ordersPayload.orders || [];
    if (state.user?.role === "owner") {
      const [usersResponse, visitsResponse] = await Promise.all([
        fetch(`${apiBase}/api/users`, { headers: headers(), cache: "no-store" }),
        fetch(`${apiBase}/api/visits`, { headers: headers(), cache: "no-store" }),
      ]);
      const usersPayload = await usersResponse.json().catch(() => ({}));
      const visitsPayload = await visitsResponse.json().catch(() => ({}));
      state.users = usersResponse.ok ? usersPayload.users || [] : [];
      state.visits = visitsResponse.ok ? visitsPayload.visits || [] : [];
    } else {
      state.users = [];
      state.visits = [];
    }
    setConnectionStatus(`Connected to live orders. Last refreshed ${new Date().toLocaleTimeString("en-LK")}.`, "success");
  } catch (error) {
    state.orders = [];
    state.users = [];
    state.visits = [];
    setConnectionStatus(
      error.message.toLowerCase().includes("session") || error.message.includes("PIN")
        ? "Admin session expired or not connected. Sign in again with your credentials."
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
  if (state.user?.role !== "owner") {
    statsEl.innerHTML = `
      <article><span>Orders in this dashboard</span><strong>${recordedOrders.length}</strong></article>
      <article><span>Today's recorded orders</span><strong>${todayOrders}</strong></article>
      <article><span>Open recorded orders</span><strong>${pending}</strong></article>
      <article><span>Shopify checkout starts</span><strong>${checkoutLeads.length}</strong></article>
    `;
    return;
  }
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
                ${["owner", "manager"].includes(state.user?.role) ? `<button type="button" data-invoice-order="${id}">Invoice</button>` : ""}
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
  if (staffPanel) staffPanel.hidden = state.user?.role !== "owner";
  document.querySelectorAll("[data-admin-owner-only]").forEach((element) => { element.hidden = state.user?.role !== "owner"; });
  renderStaff();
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
    alert("Could not update server order. Check your account permissions and server connection.");
  }
}

async function printInvoice(id) {
  if (!apiBase || !state.token) {
    alert("Connect to the live admin service to generate a saved invoice PDF.");
    return;
  }
  try {
    const response = await fetch(`${apiBase}/api/admin/invoices`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ orderId: id }),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.invoice?.downloadUrl) {
      throw new Error(payload.message || "Could not generate invoice.");
    }
    const pdfResponse = await fetch(`${apiBase}${payload.invoice.downloadUrl}`, {
      headers: { Authorization: `Bearer ${state.token}` },
      cache: "no-store",
    });
    if (!pdfResponse.ok) throw new Error("Invoice was saved, but its PDF could not be downloaded.");
    const blob = await pdfResponse.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `${payload.invoice.invoiceNumber}.pdf`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
    setConnectionStatus(`Invoice ${payload.invoice.invoiceNumber} ready for download.`, "success");
  } catch (error) {
    alert(error.message || "Invoice generation failed.");
  }
}

document.querySelector("[data-admin-login]").addEventListener("submit", async (event) => {
  event.preventDefault();
  const pin = pinInput.value.trim();
  const username = usernameInput?.value.trim() || "";
  if (!apiBase) {
    setConnectionStatus("Live admin login is unavailable because the private order service is not configured.", "error");
    return;
  }
  try {
    const response = await fetch(`${apiBase}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(username ? { username, password: pin } : { pin }),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.token) throw new Error(payload.message || "Admin login failed.");
    state.token = payload.token;
    state.user = payload.user || null;
    sessionStorage.setItem("cosmetic-house-admin-session", state.token);
    pinInput.value = "";
    if (usernameInput) usernameInput.value = "";
    await fetchOrders();
    if (state.user?.role === "owner") await loadStaffAccounts();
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
  state.user = null;
  state.staff = [];
  sessionStorage.removeItem("cosmetic-house-admin-session");
  state.orders = [];
  state.users = [];
  state.visits = [];
  render();
  setConnectionStatus("Disconnected. Enter your staff username and password, or the owner PIN, to reconnect.", "info");
});


document.querySelector("[data-admin-staff-create]")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const payload = Object.fromEntries(form.entries());
  try {
    const response = await fetch(`${apiBase}/api/admin/staff`, { method: "POST", headers: headers(), body: JSON.stringify(payload), cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Staff account could not be created.");
    event.currentTarget.reset();
    await loadStaffAccounts();
    setConnectionStatus(`Created ${result.staff.username} as ${result.staff.role}.`, "success");
  } catch (error) { alert(error.message); }
});

staffListEl?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-staff-deactivate]");
  if (!button || !confirm("Deactivate this staff account? Their next request will be denied.")) return;
  try {
    const response = await fetch(`${apiBase}/api/admin/staff/${encodeURIComponent(button.dataset.staffDeactivate)}`, {
      method: "PUT", headers: headers(), body: JSON.stringify({ active: false }), cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Account could not be deactivated.");
    await loadStaffAccounts();
  } catch (error) { alert(error.message); }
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

async function restoreAdminSession() {
  if (!apiBase || !state.token) {
    await fetchOrders();
    return;
  }
  try {
    const response = await fetch(`${apiBase}/api/admin/session`, {
      headers: headers(),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.user) throw new Error(payload.message || "Admin session expired.");
    state.user = payload.user;
    await fetchOrders();
    if (state.user.role === "owner") await loadStaffAccounts();
  } catch {
    state.token = "";
    state.user = null;
    sessionStorage.removeItem("cosmetic-house-admin-session");
    setConnectionStatus("Session expired. Sign in again using your account credentials.", "error");
    render();
  }
}

restoreAdminSession();
if (apiBase) window.setInterval(fetchOrders, 60000);
