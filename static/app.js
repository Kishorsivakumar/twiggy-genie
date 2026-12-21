const CUISINE_IMAGES = {
  "South Indian": "https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=500&q=80",
  "North Indian": "https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=500&q=80",
  "Biryani": "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=500&q=80",
  "Chinese": "https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=500&q=80",
  "Street Food": "https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=500&q=80",
  "Healthy": "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=500&q=80",
  "Seafood": "https://images.unsplash.com/photo-1559737558-2f5a35f4523b?auto=format&fit=crop&w=500&q=80",
  "Desserts": "https://images.unsplash.com/photo-1551024506-0bccd828d307?auto=format&fit=crop&w=500&q=80",
};

const state = {
  token: localStorage.getItem("twiggy_token") || "",
  user: null,
  cart: null,
  preview: null,
  awaitingExtraConfirm: false,
  currentView: "discover",
  selectedRestaurantId: null,
  sessions: JSON.parse(localStorage.getItem("twiggy_sessions") || '[{"id":"default","title":"Current Order Chat"}]'),
  activeSessionId: "default",
  orderES: null,
  activeOrder: null,
  widgetMinimized: false,
  widgetDismissedId: null,
  pollTimer: null,
};

function showToast(msg, kind = "info") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.getElementById("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (state.token) headers["Authorization"] = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(path, { ...opts, headers });
  } catch {
    throw new Error("Network error. Please check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.detail?.message || data.detail || `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

const FALLBACK_FOOD_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300" viewBox="0 0 500 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E0F2FE"/><stop offset="100%" stop-color="#BAE6FD"/></linearGradient></defs><rect width="500" height="300" fill="url(#g)"/><circle cx="250" cy="150" r="68" fill="#FFFFFF" stroke="#0EA5E9" stroke-width="6"/><circle cx="250" cy="150" r="46" fill="#F2F8FD"/><text x="250" y="156" font-family="sans-serif" font-size="18" font-weight="700" fill="#0284C7" text-anchor="middle">Twiggy</text></svg>`
  );

function cuisineImg(cuisine) {
  return CUISINE_IMAGES[cuisine] || CUISINE_IMAGES["North Indian"];
}

function imgTag(src, alt, lazy = true) {
  return `<img src="${src}" alt="${alt}" ${lazy ? 'loading="lazy"' : ""} onerror="this.onerror=null;this.src='${FALLBACK_FOOD_SVG}';" />`;
}

function dietBadge(vegType, jain) {
  const t = (vegType || "veg").toLowerCase();
  const cls = t === "veg" ? "badge-veg" : t === "egg" ? "badge-egg" : "badge-nonveg";
  const label = t === "veg" ? "Veg" : t === "egg" ? "Egg" : "Non-Veg";
  return `<span class="badge ${cls}">${label}</span>${jain ? ' <span class="badge badge-jain">Jain</span>' : ""}`;
}

function spiceDots(level) {
  const n = Math.max(0, Math.min(5, Number(level) || 0));
  return n === 0 ? "No spice" : `Spice ${n}/5`;
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

function navigate(view) {
  state.currentView = view;
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  const target = document.getElementById(`view-${view}`);
  if (target) target.classList.remove("hidden");

  document.querySelectorAll(".nav-link").forEach((b) => {
    b.classList.toggle("active", b.dataset.nav === view);
  });
  document.getElementById("mobile-nav").classList.add("hidden");

  if (view === "discover") loadDiscover();
  if (view === "restaurants") loadRestaurants();
  if (view === "cart") renderCheckout();
  if (view === "orders") loadOrders();
  if (view === "profile") loadProfileView();
  if (view === "genie") renderGenieSidebars();
}

document.querySelectorAll("[data-nav]").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    navigate(btn.dataset.nav);
  });
});

document.getElementById("mobile-menu-btn").addEventListener("click", () => {
  const m = document.getElementById("mobile-nav");
  const isHidden = m.classList.toggle("hidden");
  document.getElementById("mobile-menu-btn").setAttribute("aria-expanded", String(!isHidden));
});

// ---------------------------------------------------------------------------
// Auth Modal & Session
// ---------------------------------------------------------------------------

const authModal = document.getElementById("auth-modal");
document.getElementById("nav-auth-btn").addEventListener("click", () => {
  if (state.user) navigate("profile");
  else authModal.classList.remove("hidden");
});
document.getElementById("close-auth-modal").addEventListener("click", () => authModal.classList.add("hidden"));

document.querySelectorAll("[data-auth-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-auth-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    const isLogin = btn.dataset.authTab === "login";
    document.getElementById("login-form").classList.toggle("hidden", !isLogin);
    document.getElementById("signup-form").classList.toggle("hidden", isLogin);
  });
});

async function handleAuthSuccess(data, msg) {
  state.token = data.token;
  localStorage.setItem("twiggy_token", state.token);
  authModal.classList.add("hidden");
  showToast(msg, "success");
  await refreshAll();
}

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: document.getElementById("login-email").value,
        password: document.getElementById("login-password").value,
      }),
    });
    await handleAuthSuccess(data, "Signed in successfully.");
  } catch (err) {
    showToast(err.message, "error");
  }
});

document.getElementById("quick-demo-btn").addEventListener("click", async () => {
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "demo@twiggy.in", password: "demo1234" }),
    });
    await handleAuthSuccess(data, "Signed in as Aarav Sharma (Demo).");
  } catch (err) {
    showToast(err.message, "error");
  }
});

document.getElementById("signup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        name: document.getElementById("signup-name").value,
        email: document.getElementById("signup-email").value,
        password: document.getElementById("signup-password").value,
        city: document.getElementById("signup-city").value,
        diet: document.getElementById("signup-diet").value,
        allergens: document.getElementById("signup-allergens").value.split(",").map((s) => s.trim()).filter(Boolean),
        budget: Number(document.getElementById("signup-budget").value),
        address: document.getElementById("signup-address").value,
      }),
    });
    await handleAuthSuccess(data, "Account created and signed in!");
  } catch (err) {
    showToast(err.message, "error");
  }
});

document.getElementById("logout-btn").addEventListener("click", () => {
  state.token = "";
  state.user = null;
  state.cart = null;
  state.preview = null;
  state.orderES = null;
  state.activeOrder = null;
  if (state.pollTimer) clearInterval(state.pollTimer);
  localStorage.removeItem("twiggy_token");
  if (state.orderES) state.orderES.close();
  updateNavAuth();
  renderAllCarts();
  renderLiveOrderWidget();
  showToast("Signed out.");
  navigate("discover");
});

function updateNavAuth() {
  const btn = document.getElementById("nav-auth-btn");
  btn.textContent = state.user ? `${state.user.name.split(" ")[0]} (${state.user.diet})` : "Sign In";
}

function requireAuthOrPrompt() {
  if (state.user) return true;
  authModal.classList.remove("hidden");
  showToast("Please sign in or use Demo User to continue.", "info");
  return false;
}

// ---------------------------------------------------------------------------
// Discover & Restaurants
// ---------------------------------------------------------------------------

function renderCuisineStrip() {
  const strip = document.getElementById("cuisine-strip");
  strip.innerHTML = Object.keys(CUISINE_IMAGES)
    .map(
      (c) => `<button class="cuisine-tile" data-cuisine-pick="${c}">
        <img src="${cuisineImg(c)}" alt="${c}" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_FOOD_SVG}';" />
        <span>${c}</span>
      </button>`
    )
    .join("");
  strip.querySelectorAll("[data-cuisine-pick]").forEach((b) => {
    b.addEventListener("click", () => {
      document.getElementById("rest-cuisine-filter").value = b.dataset.cuisinePick;
      navigate("restaurants");
    });
  });
}

function restaurantCardHtml(r) {
  return `<article class="rest-card">
    ${imgTag(cuisineImg(r.cuisine), r.name)}
    <div class="card-body">
      <div class="card-meta">
        <strong>${r.name}</strong>
        <span class="rating-pill">★ ${r.rating}</span>
      </div>
      <div class="card-meta">
        <span>${r.cuisine} · ${r.city}</span>
        <span>${r.is_open ? `${r.min_eta_mins || r.travel_time_mins + 15} mins` : '<span class="badge badge-closed">Closed</span>'}</span>
      </div>
      <p class="muted small">${r.description || ""}</p>
      <div class="card-meta" style="margin-top:auto;">
        <span>${r.min_price ? `From ₹${r.min_price}` : `Price band ${r.price_band}/4`}</span>
        <button class="btn btn-soft btn-sm" data-open-rest="${r.id}">View Menu</button>
      </div>
    </div>
  </article>`;
}

function dishCardHtml(d) {
  return `<article class="dish-card">
    ${imgTag(cuisineImg(d.cuisine), d.name)}
    <div class="card-body">
      <div class="card-meta">
        <strong>${d.name}</strong>
        <span>${dietBadge(d.veg_type, d.jain_friendly)}</span>
      </div>
      <div class="card-meta">
        <span>${d.restaurant_name}</span>
        <span>${d.eta_mins} mins</span>
      </div>
      <div class="card-meta">
        <span>${spiceDots(d.spice_level)} · ★ ${d.rating}</span>
        <strong>₹${d.price}</strong>
      </div>
      <button class="btn btn-primary btn-sm" data-add-dish="${d.id}" style="margin-top:auto;">Add to Cart</button>
    </div>
  </article>`;
}

async function loadDiscover() {
  renderCuisineStrip();
  const rGrid = document.getElementById("discover-restaurants-grid");
  const dGrid = document.getElementById("discover-dishes-grid");
  if (!state.token) {
    rGrid.innerHTML = `<div class="empty-state">Sign in (or click Sign In → One-Click Demo User) to browse live restaurants tailored to your diet and city.</div>`;
    dGrid.innerHTML = `<div class="empty-state">Safe dish recommendations appear once signed in.</div>`;
    return;
  }
  rGrid.innerHTML = `<div class="empty-state">Loading restaurants...</div>`;
  dGrid.innerHTML = `<div class="empty-state">Loading safe dishes...</div>`;
  try {
    const city = document.getElementById("discover-city-filter").value;
    const vegOnly = document.getElementById("discover-veg-only").checked;
    const qs = new URLSearchParams();
    if (city) qs.set("city", city);
    if (vegOnly) qs.set("veg_only", "true");
    const [restRes, dishRes] = await Promise.all([
      api(`/api/restaurants?${qs.toString()}`),
      api(`/api/dishes/search?${city ? `city=${encodeURIComponent(city)}` : ""}`),
    ]);
    rGrid.innerHTML = restRes.restaurants.slice(0, 6).map(restaurantCardHtml).join("") || `<div class="empty-state">No matching restaurants.</div>`;
    dGrid.innerHTML = dishRes.dishes.slice(0, 6).map(dishCardHtml).join("") || `<div class="empty-state">No matching safe dishes.</div>`;
    bindCardActions(rGrid);
    bindCardActions(dGrid);
  } catch (err) {
    rGrid.innerHTML = `<div class="empty-state">${err.message}</div>`;
  }
}

async function loadRestaurants() {
  const grid = document.getElementById("restaurants-grid");
  if (!state.token) {
    grid.innerHTML = `<div class="empty-state">Please sign in to browse restaurants.</div>`;
    return;
  }
  grid.innerHTML = `<div class="empty-state">Loading restaurants...</div>`;
  try {
    const qs = new URLSearchParams({ open_only: "false" });
    const q = document.getElementById("rest-search-input").value.trim();
    const city = document.getElementById("rest-city-filter").value;
    const cuisine = document.getElementById("rest-cuisine-filter").value;
    const minRating = document.getElementById("rest-rating-filter").value;
    const vegOnly = document.getElementById("rest-veg-only").checked;
    if (q) qs.set("query", q);
    if (city) qs.set("city", city);
    if (cuisine) qs.set("cuisine", cuisine);
    if (minRating) qs.set("min_rating", minRating);
    if (vegOnly) qs.set("veg_only", "true");

    const data = await api(`/api/restaurants?${qs.toString()}`);
    grid.innerHTML = data.restaurants.map(restaurantCardHtml).join("") || `<div class="empty-state">No restaurants match your filters.</div>`;
    bindCardActions(grid);
  } catch (err) {
    grid.innerHTML = `<div class="empty-state">${err.message}</div>`;
  }
}

async function openRestaurantDetail(restaurantId) {
  if (!requireAuthOrPrompt()) return;
  state.selectedRestaurantId = restaurantId;
  navigate("restaurant-detail");
  await loadRestaurantMenu();
}

async function loadRestaurantMenu() {
  if (!state.selectedRestaurantId) return;
  const header = document.getElementById("restaurant-detail-header");
  const menuGrid = document.getElementById("restaurant-menu-grid");
  menuGrid.innerHTML = `<div class="empty-state">Loading menu...</div>`;
  try {
    const safeOnly = document.getElementById("menu-safe-only").checked;
    const q = document.getElementById("menu-search-input").value.trim();
    const qs = new URLSearchParams({ safe_only: String(safeOnly) });
    if (q) qs.set("query", q);
    const data = await api(`/api/restaurants/${state.selectedRestaurantId}/menu?${qs.toString()}`);
    const r = data.restaurant;
    header.innerHTML = `
      ${imgTag(cuisineImg(r.cuisine), r.name, false)}
      <div>
        <div class="card-meta">
          <h1>${r.name}</h1>
          <span class="rating-pill">★ ${r.rating}</span>
        </div>
        <p class="muted">${r.cuisine} · ${r.city} · Hours: ${r.open_hours} · Travel ~${r.travel_time_mins} mins</p>
        <p style="margin:8px 0;">${r.description || ""}</p>
        <span>${r.is_open ? '<span class="badge badge-veg">Open Now</span>' : '<span class="badge badge-closed">Currently Closed</span>'}</span>
      </div>`;

    menuGrid.innerHTML =
      data.dishes
        .map(
          (d) => `<div class="menu-item-card">
            <div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <strong>${d.name}</strong>
                ${dietBadge(d.veg_type, d.jain_friendly)}
              </div>
              <p class="muted small">${spiceDots(d.spice_level)} · ETA ${d.eta_mins} mins · ★ ${d.rating}</p>
              <p class="muted small">Allergens: ${(d.allergens && d.allergens.length) ? d.allergens.join(", ") : "None listed"}</p>
              ${d.allergen_conflicts?.length ? `<p class="small" style="color:var(--danger);">Blocked allergen: ${d.allergen_conflicts.join(", ")}</p>` : ""}
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;justify-content:space-between;">
              <strong>₹${d.price}</strong>
              <button class="btn btn-primary btn-sm" data-add-dish="${d.id}" ${!r.is_open || !d.is_available ? "disabled" : ""}>Add</button>
            </div>
          </div>`
        )
        .join("") || `<div class="empty-state">No dishes match your filter.</div>`;
    bindCardActions(menuGrid);
  } catch (err) {
    menuGrid.innerHTML = `<div class="empty-state">${err.message}</div>`;
  }
}

function bindCardActions(container) {
  container.querySelectorAll("[data-open-rest]").forEach((b) => {
    b.addEventListener("click", () => openRestaurantDetail(b.dataset.openRest));
  });
  container.querySelectorAll("[data-add-dish]").forEach((b) => {
    b.addEventListener("click", () => addDishToCart(b.dataset.addDish, 1));
  });
}

document.getElementById("back-to-restaurants").addEventListener("click", () => navigate("restaurants"));
["discover-city-filter", "discover-veg-only"].forEach((id) => document.getElementById(id).addEventListener("change", loadDiscover));
["rest-search-input", "rest-city-filter", "rest-cuisine-filter", "rest-rating-filter", "rest-veg-only"].forEach((id) => {
  document.getElementById(id).addEventListener("input", loadRestaurants);
});
["menu-search-input", "menu-safe-only"].forEach((id) => document.getElementById(id).addEventListener("input", loadRestaurantMenu));

// ---------------------------------------------------------------------------
// Cart & Checkout
// ---------------------------------------------------------------------------

async function addDishToCart(dishId, quantity) {
  if (!requireAuthOrPrompt()) return;
  try {
    state.cart = await api("/api/cart/add", { method: "POST", body: JSON.stringify({ dish_id: dishId, quantity }) });
    state.preview = null;
    renderAllCarts();
    showToast("Cart updated.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function updateCartQty(dishId, quantity) {
  try {
    state.cart = await api("/api/cart/item", { method: "PUT", body: JSON.stringify({ dish_id: dishId, quantity }) });
    state.preview = null;
    renderAllCarts();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function clearCart() {
  if (!state.token) return;
  state.cart = await api("/api/cart", { method: "DELETE" });
  state.preview = null;
  renderAllCarts();
  showToast("Cart cleared.");
}

function renderAllCarts() {
  const count = (state.cart?.items || []).reduce((acc, i) => acc + i.quantity, 0);
  document.getElementById("nav-cart-count").textContent = String(count);

  const gBody = document.getElementById("genie-cart-body");
  const gPrev = document.getElementById("genie-preview-btn");
  const gCheckout = document.getElementById("genie-goto-cart-btn");
  if (!state.cart || !state.cart.items?.length) {
    gBody.innerHTML = `<div class="empty-state">Your cart is empty.</div>`;
    gPrev.disabled = true;
    gCheckout.disabled = true;
  } else {
    gBody.innerHTML = `
      <div class="muted small">From <strong>${state.cart.restaurant?.name}</strong></div>
      ${state.cart.items
        .map(
          (i) => `<div class="cart-row">
            <div><strong>${i.dish_name}</strong><div class="muted small">₹${i.unit_price} each</div></div>
            <div class="qty-ctrl">
              <button data-qty-dish="${i.dish_id}" data-qty-val="${i.quantity - 1}" aria-label="Decrease quantity">-</button>
              <span>${i.quantity}</span>
              <button data-qty-dish="${i.dish_id}" data-qty-val="${i.quantity + 1}" aria-label="Increase quantity">+</button>
            </div>
          </div>`
        )
        .join("")}
      <div class="small" style="margin-top:8px;">
        <div>Subtotal: ₹${state.cart.subtotal} · Fee: ₹${state.cart.delivery_fee}</div>
        <strong>Total: ₹${state.cart.total_amount} · ETA ${state.cart.eta_mins} mins</strong>
      </div>`;
    gPrev.disabled = false;
    gCheckout.disabled = false;
    gBody.querySelectorAll("[data-qty-dish]").forEach((b) => {
      b.addEventListener("click", () => updateCartQty(b.dataset.qtyDish, Number(b.dataset.qtyVal)));
    });
  }
  if (state.currentView === "cart") renderCheckout();
}

function renderCheckout() {
  const itemsEl = document.getElementById("checkout-cart-items");
  const sumEl = document.getElementById("checkout-summary-body");
  const prevBox = document.getElementById("checkout-preview-box");
  const actEl = document.getElementById("checkout-actions");

  if (!state.token) {
    itemsEl.innerHTML = `<div class="empty-state">Please sign in to view your cart.</div>`;
    sumEl.innerHTML = "";
    actEl.innerHTML = "";
    return;
  }
  if (!state.cart || !state.cart.items?.length) {
    itemsEl.innerHTML = `<div class="empty-state">Your cart is empty. Browse restaurants or ask Genie!</div>`;
    sumEl.innerHTML = `<p class="muted">Add items to see totals.</p>`;
    prevBox.classList.add("hidden");
    actEl.innerHTML = `<button class="btn btn-primary" onclick="navigate('restaurants')">Browse Restaurants</button>`;
    return;
  }

  itemsEl.innerHTML =
    `<p class="muted small" style="margin-bottom:8px;">Restaurant: <strong>${state.cart.restaurant?.name}</strong></p>` +
    state.cart.items
      .map(
        (i) => `<div class="cart-row">
          <div>
            <strong>${i.dish_name}</strong> ${dietBadge(i.veg_type, i.jain_friendly)}
            <div class="muted small">₹${i.unit_price} · ETA ${i.eta_mins}m</div>
          </div>
          <div class="qty-ctrl">
            <button data-co-dish="${i.dish_id}" data-co-qty="${i.quantity - 1}">-</button>
            <span>${i.quantity}</span>
            <button data-co-dish="${i.dish_id}" data-co-qty="${i.quantity + 1}">+</button>
            <strong style="margin-left:8px;">₹${i.line_total}</strong>
          </div>
        </div>`
      )
      .join("");
  itemsEl.querySelectorAll("[data-co-dish]").forEach((b) => {
    b.addEventListener("click", () => updateCartQty(b.dataset.coDish, Number(b.dataset.coQty)));
  });

  sumEl.innerHTML = `
    <p>Subtotal: <strong>₹${state.cart.subtotal}</strong></p>
    <p>Delivery Fee: <strong>₹${state.cart.delivery_fee}</strong></p>
    <p style="font-size:18px;margin:6px 0;">Total: <strong>₹${state.cart.total_amount}</strong></p>
    <p class="muted small">Estimated Delivery: ${state.cart.eta_mins} mins</p>
    <p class="muted small">Guardrails: ${state.user?.diet} · Allergens: ${(state.user?.allergens || []).join(", ") || "none"}</p>`;

  if (state.preview) {
    prevBox.classList.remove("hidden");
    prevBox.innerHTML = `
      <strong>Order Preview Ready</strong>
      <div>Confirmation ID: <code>${state.preview.confirmation_id}</code></div>
      <div>Delivering to: ${state.preview.delivery_address}</div>
      ${state.preview.requires_extra_confirmation ? `<div style="color:var(--danger);margin-top:6px;"><strong>High-value order (&gt; ₹2,000):</strong> Second confirmation required.</div>` : ""}`;
    actEl.innerHTML = `
      <button id="co-confirm-btn" class="btn btn-primary">${state.awaitingExtraConfirm ? "Final Confirm (> ₹2,000)" : "Confirm Order"}</button>
      <button id="co-cancel-btn" class="btn btn-ghost">Cancel / Go Back</button>`;
    document.getElementById("co-confirm-btn").addEventListener("click", handleConfirmCheckout);
    document.getElementById("co-cancel-btn").addEventListener("click", () => {
      state.preview = null;
      state.awaitingExtraConfirm = false;
      renderCheckout();
    });
  } else {
    prevBox.classList.add("hidden");
    actEl.innerHTML = `
      <button id="co-preview-btn" class="btn btn-primary">Preview Order</button>
      <button id="co-clear-btn" class="btn btn-ghost">Clear Cart</button>`;
    document.getElementById("co-preview-btn").addEventListener("click", triggerPreview);
    document.getElementById("co-clear-btn").addEventListener("click", clearCart);
  }
}

async function triggerPreview() {
  try {
    state.preview = await api("/api/orders/preview", { method: "POST" });
    state.awaitingExtraConfirm = false;
    renderAllCarts();
    showToast("Order preview ready. Please confirm to place.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function handleConfirmCheckout() {
  if (!state.preview) return;
  if (state.preview.requires_extra_confirmation && !state.awaitingExtraConfirm) {
    state.awaitingExtraConfirm = true;
    renderCheckout();
    showToast("Order exceeds ₹2,000. Click Final Confirm to place.", "info");
    return;
  }
  try {
    const ord = await api("/api/orders/place", {
      method: "POST",
      body: JSON.stringify({ confirmation_id: state.preview.confirmation_id, extra_confirm: state.awaitingExtraConfirm }),
    });
    state.preview = null;
    state.awaitingExtraConfirm = false;
    state.cart = await api("/api/cart");
    renderAllCarts();
    await syncActiveOrder();
    showToast(`Order #${ord.order_id} placed!`, "success");
    navigate("orders");
  } catch (err) {
    showToast(err.message, "error");
  }
}

document.getElementById("genie-clear-cart").addEventListener("click", clearCart);
document.getElementById("genie-preview-btn").addEventListener("click", async () => {
  await triggerPreview();
  navigate("cart");
});

// ---------------------------------------------------------------------------
// Genie AI Chat + Readable Tool Activity
// ---------------------------------------------------------------------------

function humanizeToolCall(tc) {
  const r = tc.result || {};
  if (tc.tool === "search_restaurants") return `Searching restaurants... Found ${r.count ?? (r.restaurants?.length || 0)} matching restaurants.`;
  if (tc.tool === "search_dishes") return `Checking dish restrictions... Found ${r.count ?? (r.dishes?.length || 0)} safe dishes.`;
  if (tc.tool === "get_menu") return `Inspecting menu for ${r.restaurant?.name || tc.args?.restaurant_id}...`;
  if (tc.tool === "add_to_cart") return r.error ? `Guardrail blocked item (${r.code})` : `Added item to cart (Total ₹${r.total_amount}).`;
  if (tc.tool === "preview_order") return r.error ? `Preview blocked (${r.code})` : `Prepared order preview (₹${r.total_amount}).`;
  if (tc.tool === "place_order") return r.error ? `Order rejected (${r.code})` : `Placed order #${r.order_id}!`;
  if (tc.tool === "track_order") return `Checked order #${r.order_id || ""} status: ${r.status || "N/A"}.`;
  if (tc.tool === "cancel_order") return `Cancelled order #${r.order_id || ""}.`;
  return `Executed ${tc.tool} (${tc.duration_ms}ms)`;
}

function renderGenieSidebars() {
  const list = document.getElementById("session-list");
  list.innerHTML = state.sessions
    .map((s) => `<button class="session-item ${s.id === state.activeSessionId ? "active" : ""}" data-sess="${s.id}">${s.title}</button>`)
    .join("");
  list.querySelectorAll("[data-sess]").forEach((b) => {
    b.addEventListener("click", () => {
      state.activeSessionId = b.dataset.sess;
      renderGenieSidebars();
    });
  });

  const banner = document.getElementById("genie-safety-banner");
  const box = document.getElementById("genie-safety-box");
  if (state.user) {
    banner.textContent = `${state.user.city} · ${state.user.diet.toUpperCase()} · Budget ₹${state.user.budget}`;
    box.innerHTML = `<strong>Dietary Guardrails Active</strong><div>Diet: ${state.user.diet} · Allergens: ${(state.user.allergens || []).join(", ") || "none"} · Max ₹${state.user.budget}</div>`;
  } else {
    banner.textContent = "Sign in to apply your dietary & allergen guardrails.";
    box.innerHTML = `<strong>Not signed in</strong><div>Sign in to activate diet &amp; allergen protection.</div>`;
  }
}

function formatSafeMarkdown(text) {
  const escaped = (text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function appendChatMsg(role, text) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  const bubble = document.createElement("div");
  bubble.className = "msg-bubble";
  bubble.dataset.raw = text;
  bubble.innerHTML = formatSafeMarkdown(text);
  wrap.appendChild(bubble);
  const container = document.getElementById("chat-messages");
  container.appendChild(wrap);
  container.scrollTop = container.scrollHeight;
  return { wrap, bubble };
}

function appendToolActivity(wrap, tc) {
  const det = document.createElement("details");
  det.className = "tool-activity";
  const sum = document.createElement("summary");
  sum.textContent = `${humanizeToolCall(tc)} (${tc.duration_ms}ms)`;
  const pre = document.createElement("pre");
  pre.textContent = JSON.stringify({ tool: tc.tool, args: tc.args, result: tc.result }, null, 2);
  det.appendChild(sum);
  det.appendChild(pre);
  wrap.insertBefore(det, wrap.querySelector(".msg-bubble"));
}

async function sendGenieMessage(text) {
  if (!requireAuthOrPrompt()) return;
  if (state.currentView !== "genie") navigate("genie");
  appendChatMsg("user", text);
  const { wrap, bubble } = appendChatMsg("assistant", "");

  try {
    const res = await fetch("/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${state.token}` },
      body: JSON.stringify({ message: text, session_id: state.activeSessionId }),
    });
    if (!res.ok) throw new Error(`Chat failed (${res.status})`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        if (!block.startsWith("data: ")) continue;
        const ev = JSON.parse(block.slice(6));
        if (ev.type === "tool_call") {
          appendToolActivity(wrap, ev);
          if (ev.tool === "place_order" && !ev.result?.error) {
            state.widgetDismissedId = null;
            state.widgetMinimized = false;
            syncActiveOrder();
          }
        }
        else if (ev.type === "token") {
          bubble.dataset.raw = (bubble.dataset.raw || "") + ev.content;
          bubble.innerHTML = formatSafeMarkdown(bubble.dataset.raw);
          const c = document.getElementById("chat-messages");
          c.scrollTop = c.scrollHeight;
        } else if (ev.type === "done") {
          state.cart = ev.cart;
          renderAllCarts();
        }
      }
    }
  } catch (err) {
    bubble.textContent = `Error: ${err.message}`;
    showToast(err.message, "error");
  }
}

document.getElementById("chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const inp = document.getElementById("chat-input");
  const text = inp.value.trim();
  if (!text) return;
  inp.value = "";
  await sendGenieMessage(text);
});

document.getElementById("hero-genie-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const inp = document.getElementById("hero-genie-input");
  const text = inp.value.trim();
  if (!text) return;
  inp.value = "";
  await sendGenieMessage(text);
});

document.querySelectorAll("[data-hero-prompt]").forEach((b) => b.addEventListener("click", () => sendGenieMessage(b.dataset.heroPrompt)));
document.querySelectorAll("[data-genie-prompt]").forEach((b) => b.addEventListener("click", () => sendGenieMessage(b.dataset.geniePrompt)));

document.getElementById("new-chat-btn").addEventListener("click", async () => {
  const id = `chat-${Date.now()}`;
  state.sessions.unshift({ id, title: `Order Chat ${state.sessions.length + 1}` });
  state.activeSessionId = id;
  localStorage.setItem("twiggy_sessions", JSON.stringify(state.sessions.slice(0, 10)));
  document.getElementById("chat-messages").innerHTML = "";
  appendChatMsg("assistant", "Started a fresh conversation. What would you like to order?");
  renderGenieSidebars();
});

document.querySelectorAll("[data-genie-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-genie-tab]").forEach((t) => t.classList.toggle("active", t === tab));
    document.querySelectorAll("[data-genie-panel]").forEach((p) => {
      p.classList.toggle("active-panel", p.dataset.geniePanel === tab.dataset.genieTab);
    });
  });
});

document.getElementById("voice-btn").addEventListener("click", () => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return showToast("Web Speech API not supported in this browser.", "error");
  const rec = new SpeechRec();
  rec.lang = "en-IN";
  rec.onresult = (ev) => sendGenieMessage(ev.results[0][0].transcript);
  rec.start();
});

document.getElementById("group-link-btn").addEventListener("click", async () => {
  if (!requireAuthOrPrompt()) return;
  try {
    const grp = await api("/api/group-orders", { method: "POST" });
    appendChatMsg("assistant", `Group Order created! Share this link: ${window.location.origin}${grp.share_url}`);
    showToast("Group order link created.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
});

// ---------------------------------------------------------------------------
// Orders & Live SSE
// ---------------------------------------------------------------------------

async function loadOrders() {
  const list = document.getElementById("orders-list");
  if (!state.token) {
    list.innerHTML = `<div class="empty-state">Please sign in to view your orders.</div>`;
    return;
  }
  list.innerHTML = `<div class="empty-state">Loading orders...</div>`;
  try {
    const data = await api("/api/orders");
    const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
    list.innerHTML =
      data.orders
        .map((o) => {
          const idx = stages.indexOf(o.status);
          const canCancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(o.status);
          return `<article class="card order-card">
            <div class="card-meta">
              <strong>Order #${o.order_id} · ${o.restaurant_name}</strong>
              <strong>₹${o.total_amount} · ETA ${o.eta_mins} mins</strong>
            </div>
            <div class="muted small">${o.items.map((i) => `${i.quantity}x ${i.dish_name}`).join(", ")}</div>
            <div class="timeline">
              ${
                o.status === "CANCELLED"
                  ? `<div class="timeline-step cancelled" style="grid-column:1/-1;">CANCELLED</div>`
                  : stages.map((s, i) => `<div class="timeline-step ${i <= idx ? "done" : ""}">${s.replaceAll("_", " ")}</div>`).join("")
              }
            </div>
            ${canCancel ? `<div><button class="btn btn-danger btn-sm" data-cancel-order="${o.order_id}">Cancel Order</button></div>` : ""}
          </article>`;
        })
        .join("") || `<div class="empty-state">You have no orders yet.</div>`;

    list.querySelectorAll("[data-cancel-order]").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await api(`/api/orders/${b.dataset.cancelOrder}/cancel`, { method: "POST" });
          showToast(`Order #${b.dataset.cancelOrder} cancelled.`, "success");
          loadOrders();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  } catch (err) {
    list.innerHTML = `<div class="empty-state">${err.message}</div>`;
  }
}

function connectSSE() {
  if (!state.token) return;
  if (state.orderES) state.orderES.close();
  const pill = document.getElementById("sse-status-pill");
  state.orderES = new EventSource(`/api/orders/stream/live?token=${encodeURIComponent(state.token)}`);
  state.orderES.onopen = () => {
    pill.textContent = "SSE Live";
    pill.classList.add("live");
  };
  state.orderES.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data.type === "order_status") {
        showToast(`Order #${data.order_id} is now ${data.status}`, "success");
        if (state.activeOrder && state.activeOrder.order_id === data.order_id) {
          state.activeOrder.status = data.status;
          renderLiveOrderWidget();
        } else {
          syncActiveOrder();
        }
        if (state.currentView === "orders") loadOrders();
      }
    } catch {}
  };
}

// ---------------------------------------------------------------------------
// Automatic Floating Live Order Tracker Widget
// ---------------------------------------------------------------------------

async function syncActiveOrder() {
  if (!state.token) {
    state.activeOrder = null;
    renderLiveOrderWidget();
    return;
  }
  try {
    const data = await api("/api/orders");
    const orders = data.orders || [];
    const live = orders.find((o) => ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(o.status));
    if (live) {
      state.activeOrder = live;
    } else if (state.activeOrder) {
      const updated = orders.find((o) => o.order_id === state.activeOrder.order_id);
      if (updated) state.activeOrder = updated;
    }
    renderLiveOrderWidget();
  } catch {}
}

function renderLiveOrderWidget() {
  const el = document.getElementById("live-order-widget");
  if (!el) return;
  const ord = state.activeOrder;
  if (!ord || !state.token || state.widgetDismissedId === ord.order_id) {
    el.classList.add("hidden");
    return;
  }

  el.classList.remove("hidden");
  el.classList.toggle("minimized", state.widgetMinimized);

  const stages = [
    { key: "PLACED", label: "Placed", pct: 20 },
    { key: "ACCEPTED", label: "Accepted", pct: 40 },
    { key: "PREPARING", label: "Preparing", pct: 65 },
    { key: "OUT_FOR_DELIVERY", label: "On Way", pct: 85 },
    { key: "DELIVERED", label: "Delivered", pct: 100 },
  ];
  const idx = stages.findIndex((s) => s.key === ord.status);
  const pct = ord.status === "CANCELLED" ? 100 : (idx >= 0 ? stages[idx].pct : 20);
  const isActive = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(ord.status);
  const canCancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(ord.status);

  if (state.widgetMinimized) {
    el.innerHTML = `
      <div class="lw-head">
        <span class="lw-live-dot">${isActive ? "LIVE" : ord.status}</span>
        <strong class="small">#${ord.order_id} · ${ord.restaurant_name}</strong>
        <button class="btn btn-ghost btn-xs" id="lw-toggle-btn" aria-label="Expand tracker">Expand</button>
      </div>`;
    document.getElementById("lw-toggle-btn").addEventListener("click", () => {
      state.widgetMinimized = false;
      renderLiveOrderWidget();
    });
    return;
  }

  el.innerHTML = `
    <div class="lw-head">
      <span class="lw-live-dot">${isActive ? "LIVE TRACKING" : ord.status}</span>
      <div style="display:flex;gap:4px;">
        <button class="btn btn-ghost btn-xs" id="lw-toggle-btn" aria-label="Minimize tracker">_</button>
        ${!isActive ? `<button class="btn btn-ghost btn-xs" id="lw-dismiss-btn" aria-label="Dismiss tracker">✕</button>` : ""}
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;">
      <strong>Order #${ord.order_id} · ${ord.restaurant_name}</strong>
      <span class="muted small">ETA ${ord.eta_mins}m</span>
    </div>
    <div class="muted small" style="margin-top:2px;">${(ord.items || []).map((i) => `${i.quantity}x ${i.dish_name}`).join(", ")} · ₹${ord.total_amount}</div>
    <div class="lw-progress-track"><div class="lw-progress-fill" style="width:${pct}%"></div></div>
    ${
      ord.status === "CANCELLED"
        ? `<div class="badge badge-nonveg" style="margin-bottom:8px;">Order Cancelled</div>`
        : `<div class="lw-steps">${stages
            .map((s, i) => `<div class="lw-step ${i === idx ? "current" : i < idx ? "done" : ""}">${s.label}</div>`)
            .join("")}</div>`
    }
    <div class="lw-actions">
      <button class="btn btn-soft btn-xs" id="lw-orders-btn">Details</button>
      ${canCancel ? `<button class="btn btn-danger btn-xs" id="lw-cancel-btn">Cancel</button>` : ""}
    </div>`;

  document.getElementById("lw-toggle-btn").addEventListener("click", () => {
    state.widgetMinimized = true;
    renderLiveOrderWidget();
  });
  const dismissBtn = document.getElementById("lw-dismiss-btn");
  if (dismissBtn) {
    dismissBtn.addEventListener("click", () => {
      state.widgetDismissedId = ord.order_id;
      renderLiveOrderWidget();
    });
  }
  document.getElementById("lw-orders-btn").addEventListener("click", () => navigate("orders"));
  const cancelBtn = document.getElementById("lw-cancel-btn");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", async () => {
      try {
        await api(`/api/orders/${ord.order_id}/cancel`, { method: "POST" });
        await syncActiveOrder();
        showToast(`Order #${ord.order_id} cancelled.`, "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

async function loadProfileView() {
  if (!state.user) return;
  document.getElementById("prof-name").value = state.user.name;
  document.getElementById("prof-email").value = state.user.email;
  document.getElementById("prof-city").value = state.user.city;
  document.getElementById("prof-diet").value = state.user.diet;
  document.getElementById("prof-allergens").value = (state.user.allergens || []).join(", ");
  document.getElementById("prof-budget").value = state.user.budget;
  document.getElementById("prof-address").value = state.user.address;

  document.getElementById("profile-restrictions-summary").innerHTML = `
    <strong>Active Safety Rules</strong>
    <div>Diet: <strong>${state.user.diet}</strong></div>
    <div>Blocked Allergens: <strong>${(state.user.allergens || []).join(", ") || "None"}</strong></div>
    <div>Max Budget: <strong>₹${state.user.budget}</strong></div>`;

  try {
    const orders = await api("/api/orders");
    const last = orders.orders?.[0];
    document.getElementById("profile-usual-order").innerHTML = last
      ? `<strong>Last Order (${last.restaurant_name})</strong><div>${last.items.map((i) => `${i.quantity}x ${i.dish_name}`).join(", ")} · ₹${last.total_amount}</div>`
      : `<span class="muted">No past orders yet.</span>`;
  } catch {}
}

document.getElementById("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuthOrPrompt()) return;
  try {
    const data = await api("/api/auth/profile", {
      method: "PUT",
      body: JSON.stringify({
        name: document.getElementById("prof-name").value,
        city: document.getElementById("prof-city").value,
        diet: document.getElementById("prof-diet").value,
        allergens: document.getElementById("prof-allergens").value.split(",").map((s) => s.trim()).filter(Boolean),
        budget: Number(document.getElementById("prof-budget").value),
        address: document.getElementById("prof-address").value,
      }),
    });
    state.user = data.user;
    updateNavAuth();
    loadProfileView();
    showToast("Profile & guardrails updated.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
});

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function refreshAll() {
  if (!state.token) {
    updateNavAuth();
    loadDiscover();
    return;
  }
  try {
    const me = await api("/api/auth/me");
    state.user = me.user;
    state.cart = await api("/api/cart");
    updateNavAuth();
    renderAllCarts();
    renderGenieSidebars();
    connectSSE();
    await syncActiveOrder();
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (state.activeOrder && ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(state.activeOrder.status)) {
        syncActiveOrder();
      }
    }, 5000);
    navigate(state.currentView);
  } catch {
    state.token = "";
    localStorage.removeItem("twiggy_token");
    updateNavAuth();
    loadDiscover();
  }
}

appendChatMsg("assistant", "Hi! I'm Twiggy Genie. Ask me in English or Hinglish — I'll respect your diet, allergens, and budget, and always preview before ordering.");
refreshAll();
