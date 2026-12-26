export const CUISINE_IMAGES = {
  "South Indian": "https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=500&q=80",
  "North Indian": "https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=500&q=80",
  "Biryani": "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=500&q=80",
  "Chinese": "https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=500&q=80",
  "Street Food": "https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=500&q=80",
  "Healthy": "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=500&q=80",
  "Seafood": "https://images.unsplash.com/photo-1559737558-2f5a35f4523b?auto=format&fit=crop&w=500&q=80",
  "Desserts": "https://images.unsplash.com/photo-1551024506-0bccd828d307?auto=format&fit=crop&w=500&q=80",
};

export const FALLBACK_FOOD_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300" viewBox="0 0 500 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E0F2FE"/><stop offset="100%" stop-color="#BAE6FD"/></linearGradient></defs><rect width="500" height="300" fill="url(#g)"/><circle cx="250" cy="150" r="68" fill="#FFFFFF" stroke="#0EA5E9" stroke-width="6"/><circle cx="250" cy="150" r="46" fill="#F2F8FD"/><text x="250" y="156" font-family="sans-serif" font-size="18" font-weight="700" fill="#0284C7" text-anchor="middle">Twiggy</text></svg>`
  );

export function cuisineImg(cuisine) {
  return CUISINE_IMAGES[cuisine] || CUISINE_IMAGES["North Indian"];
}
const RESTAURANT_PHOTOS = { "South Indian": ["photo-1589301760014-d929f3979dbc", "photo-1606491956689-2ea866880c84"], "North Indian": ["photo-1603894584373-5ac82b2ae398", "photo-1603894584373-5ac82b2ae398"], "Biryani": ["photo-1589302168068-964664d93dc0", "photo-1603894584373-5ac82b2ae398"], "Chinese": ["photo-1563245372-f21724e3856d", "photo-1555126634-323283e090fa"], "Street Food": ["photo-1606491956689-2ea866880c84", "photo-1563245372-f21724e3856d"], "Healthy": ["photo-1540189549336-e6e99c3679fe", "photo-1546069901-ba9599a7e63c"], "Seafood": ["photo-1519708227418-c8fd9a32b7a2", "photo-1467003909585-2f8a72700288"], "Desserts": ["photo-1565958011703-44f9829ba187", "photo-1488477181946-6428a0291777"] };
export function restaurantImg(cuisine, id) { const choices = RESTAURANT_PHOTOS[cuisine] || RESTAURANT_PHOTOS["North Indian"]; const seed = [...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0); const index = (seed ^ (seed >>> 4) ^ (seed >>> 8)) >>> 0; return `https://images.unsplash.com/${choices[index % choices.length]}?auto=format&fit=crop&w=800&q=80`; }

export async function apiFetch(path, token, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(path, { ...opts, headers });
  } catch {
    throw new Error("Network error. Please check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail?.message || data.detail || `Request failed (${res.status})`);
  }
  return data;
}

export function formatSafeMarkdown(text) {
  const escaped = (text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");

  const lines = escaped.split(/\r?\n/);
  const out = [];
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^[-•*]\s+/.test(line)) {
      if (!inList) {
        out.push('<ul class="chat-bullets">');
        inList = true;
      }
      out.push(`<li>${line.replace(/^[-•*]\s+/, "")}</li>`);
    } else {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      if (line) {
        out.push(`<p>${line}</p>`);
      }
    }
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

export function playBellSound(kind = "placed") {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = kind === "delivered" ? [1046.5, 1318.51, 1567.98] : [880, 1174.66];
    const now = ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.48);
    });
  } catch {}
}

export function humanizeToolCall(tc) {
  const r = tc.result || {};
  if (tc.tool === "search_restaurants") return `Searching restaurants... Found ${r.count ?? (r.restaurants?.length || 0)} matching restaurants.`;
  if (tc.tool === "search_dishes") return `Checking dish restrictions... Found ${r.count ?? (r.dishes?.length || 0)} safe dishes.`;
  if (tc.tool === "get_menu") return `Inspecting menu for ${r.restaurant?.name || tc.args?.restaurant_id}...`;
  if (tc.tool === "add_to_cart") return r.error ? `Guardrail blocked item (${r.code})` : `Added item to cart (Total ₹${r.total_amount}).`;
  if (tc.tool === "preview_order") return r.error ? `Preview blocked (${r.code})` : `Prepared order preview (₹${r.total_amount}).`;
  if (tc.tool === "place_order") return r.error ? `Order rejected (${r.code})` : `Placed order #${r.order_id}!`;
  if (tc.tool === "track_order") return `Executed ${tc.tool}: Checked order #${r.order_id || "?"} status: ${r.status || "N/A"}.`;
  if (tc.tool === "cancel_order") return `Cancelled order #${r.order_id || ""}.`;
  return `Executed ${tc.tool} (${tc.duration_ms}ms)`;
}
