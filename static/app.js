let token = localStorage.getItem("twiggy_token") || "";
let currentUser = null;
let pendingConfirmationId = null;
let orderEventSource = null;

const chatMessages = document.getElementById("chat-messages");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const authStatus = document.getElementById("auth-status");
const cartBody = document.getElementById("cart-body");
const previewBtn = document.getElementById("preview-btn");
const confirmBtn = document.getElementById("confirm-btn");
const orderTracker = document.getElementById("order-tracker");
const sseBadge = document.getElementById("sse-badge");
const mcpTokenPreview = document.getElementById("mcp-token-preview");

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail?.message || data.detail || "Request failed");
  return data;
}

function appendMessage(role, text) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  const bubble = document.createElement("div");
  bubble.className = "msg-bubble";
  bubble.textContent = text;
  wrap.appendChild(bubble);
  chatMessages.appendChild(wrap);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return { wrap, bubble };
}

function appendToolTrace(wrap, tc) {
  const det = document.createElement("details");
  det.className = "tool-trace";
  const sum = document.createElement("summary");
  sum.textContent = `🔧 ${tc.tool}(${JSON.stringify(tc.args)}) · ${tc.duration_ms}ms`;
  const pre = document.createElement("pre");
  pre.textContent = JSON.stringify(tc.result, null, 2);
  det.appendChild(sum);
  det.appendChild(pre);
  wrap.insertBefore(det, wrap.querySelector(".msg-bubble"));
}

function renderCart(cart) {
  if (!cart || !cart.items || cart.items.length === 0) {
    cartBody.innerHTML = `<p class="muted">Cart is empty.</p>`;
    previewBtn.disabled = true;
    confirmBtn.disabled = true;
    return;
  }
  const rows = cart.items
    .map(
      (i) => `<div class="cart-item">
        <div><strong>${i.quantity}x ${i.dish_name}</strong><div class="muted small">${i.spice_level} · ${i.eta_mins}m</div></div>
        <div>₹${i.line_total}</div>
      </div>`
    )
    .join("");
  cartBody.innerHTML = `
    <div class="muted small" style="margin-bottom:6px;">From <strong>${cart.restaurant?.name || ""}</strong></div>
    ${rows}
    <div class="cart-summary">
      <div>Subtotal: ₹${cart.subtotal} | Delivery: ₹${cart.delivery_fee}</div>
      <div class="cart-total">Total: ₹${cart.total_amount} · ETA ${cart.eta_mins} mins</div>
    </div>
  `;
  previewBtn.disabled = false;
  confirmBtn.disabled = !pendingConfirmationId;
}

function renderOrder(order) {
  if (!order) return;
  const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
  const idx = stages.indexOf(order.status);
  const stepsHtml = stages
    .map((s, i) => `<div class="status-step ${i <= idx ? "active" : ""}">${i <= idx ? "✅" : "⏳"} ${s}</div>`)
    .join("");
  orderTracker.innerHTML = `
    <div><strong>Order #${order.order_id}</strong> · ${order.restaurant_name || ""}</div>
    <div class="muted small">ETA: ${order.eta_mins} mins</div>
    <div class="status-steps">${stepsHtml}</div>
  `;
}

function connectOrderSSE() {
  if (!token) return;
  if (orderEventSource) orderEventSource.close();
  orderEventSource = new EventSource(`/api/orders/stream/live?token=${encodeURIComponent(token)}`);
  orderEventSource.onopen = () => {
    sseBadge.textContent = "SSE Live";
    sseBadge.classList.add("live");
  };
  orderEventSource.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data.type === "order_status") {
        renderOrder(data);
        appendMessage("assistant", `📦 Live Update: Order #${data.order_id} is now ${data.status}!`);
      }
    } catch {}
  };
}

async function refreshState() {
  if (!token) return;
  try {
    const me = await api("/api/auth/me");
    currentUser = me.user;
    authStatus.textContent = `${currentUser.name} · ${currentUser.city} · ${currentUser.diet} · ₹${currentUser.budget}`;
    mcpTokenPreview.textContent = token.slice(0, 28) + "...";

    document.getElementById("prof-city").value = currentUser.city;
    document.getElementById("prof-diet").value = currentUser.diet;
    document.getElementById("prof-allergens").value = (currentUser.allergens || []).join(", ");
    document.getElementById("prof-budget").value = currentUser.budget;
    document.getElementById("prof-address").value = currentUser.address;

    const cart = await api("/api/cart");
    renderCart(cart);
    const orders = await api("/api/orders");
    if (orders.orders && orders.orders.length > 0) renderOrder(orders.orders[0]);
    connectOrderSSE();
  } catch {
    token = "";
    localStorage.removeItem("twiggy_token");
  }
}

document.getElementById("demo-login-btn").addEventListener("click", async () => {
  const data = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "demo@twiggy.in", password: "demo1234" }),
  });
  token = data.token;
  localStorage.setItem("twiggy_token", token);
  await refreshState();
  appendMessage("assistant", "Signed in as Aarav Sharma (Bengaluru · Veg · No Peanuts · Budget ₹500). What would you like to eat?");
});

async function sendChat(text) {
  if (!token) {
    appendMessage("assistant", "Please click 'Demo Login' first so I know your city, diet, and allergens.");
    return;
  }
  appendMessage("user", text);
  const { wrap, bubble } = appendMessage("assistant", "");

  const res = await fetch("/api/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message: text }),
  });

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() || "";
    for (const block of lines) {
      if (!block.startsWith("data: ")) continue;
      const payload = JSON.parse(block.slice(6));
      if (payload.type === "tool_call") {
        appendToolTrace(wrap, payload);
      } else if (payload.type === "token") {
        bubble.textContent += payload.content;
        chatMessages.scrollTop = chatMessages.scrollHeight;
      } else if (payload.type === "done") {
        pendingConfirmationId = payload.pending_confirmation_id;
        renderCart(payload.cart);
      }
    }
  }
}

chatForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = "";
  await sendChat(text);
});

document.querySelectorAll(".chip").forEach((btn) => {
  btn.addEventListener("click", () => sendChat(btn.dataset.prompt));
});

document.getElementById("clear-cart-btn").addEventListener("click", async () => {
  if (!token) return;
  pendingConfirmationId = null;
  const cart = await api("/api/cart", { method: "DELETE" });
  renderCart(cart);
});

previewBtn.addEventListener("click", async () => {
  const prev = await api("/api/orders/preview", { method: "POST" });
  pendingConfirmationId = prev.confirmation_id;
  confirmBtn.disabled = false;
  appendMessage("assistant", `Preview ready (Confirmation ID: ${prev.confirmation_id}). Total: ₹${prev.total_amount}. Click 'Place Order' or reply 'yes'.`);
});

confirmBtn.addEventListener("click", async () => {
  if (!pendingConfirmationId) return;
  await sendChat("yes");
});

// Profile Modal
const modal = document.getElementById("profile-modal");
document.getElementById("open-profile-btn").addEventListener("click", () => modal.classList.remove("hidden"));
document.getElementById("close-profile-btn").addEventListener("click", () => modal.classList.add("hidden"));
document.getElementById("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!token) return;
  await api("/api/auth/profile", {
    method: "PUT",
    body: JSON.stringify({
      city: document.getElementById("prof-city").value,
      diet: document.getElementById("prof-diet").value,
      allergens: document.getElementById("prof-allergens").value.split(",").map((s) => s.trim()).filter(Boolean),
      budget: Number(document.getElementById("prof-budget").value),
      address: document.getElementById("prof-address").value,
    }),
  });
  modal.classList.add("hidden");
  await refreshState();
});

// Bonus: Voice Input
document.getElementById("voice-btn").addEventListener("click", () => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return alert("Web Speech API not supported in this browser.");
  const rec = new SpeechRec();
  rec.lang = "en-IN";
  rec.onresult = (ev) => {
    chatInput.value = ev.results[0][0].transcript;
    chatForm.dispatchEvent(new Event("submit"));
  };
  rec.start();
});

// Bonus: Group Order Link
document.getElementById("group-order-btn").addEventListener("click", async () => {
  if (!token) return alert("Sign in first.");
  const grp = await api("/api/group-orders", { method: "POST" });
  const link = `${window.location.origin}${grp.share_url}`;
  appendMessage("assistant", `👥 Group Order created! Share this link with friends: ${link}`);
});

refreshState();
