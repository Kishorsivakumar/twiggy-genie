import { restaurantImg } from "./api.js";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  apiFetch,
  CUISINE_IMAGES,
  cuisineImg,
  FALLBACK_FOOD_SVG,
  formatSafeMarkdown,
  humanizeToolCall,
  playBellSound,
} from "./api.js";

const CITY_COORDS = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};

function getTimeAndWeatherSuggestion(city, tempC) {
  const hr = new Date().getHours();
  if (tempC !== null && tempC >= 30) {
    return {
      title: `${tempC}°C & Warm in ${city}`,
      prompt: "Order Healthy under 350",
      subtitle: "Cool down with a fresh Healthy bowl or cold dessert.",
    };
  }
  if (tempC !== null && tempC <= 22) {
    return {
      title: `${tempC}°C & Breezy in ${city}`,
      prompt: "Order something spicy under 300",
      subtitle: "Perfect weather for hot chai, pakoras, or spicy biryani.",
    };
  }
  if (hr < 11) return { title: `Morning in ${city}`, prompt: "Order South Indian under 250", subtitle: "Start fresh with hot idli, dosa, and filter coffee." };
  if (hr < 16) return { title: `Lunchtime in ${city}`, prompt: "Order Biryani under 350", subtitle: "Hearty lunch bowls and biryanis ready for fast delivery." };
  if (hr < 20) return { title: `Evening in ${city}`, prompt: "Order Street Food under 250", subtitle: "Great time for chaat, pav bhaji, or crispy snacks." };
  return { title: `Dinner in ${city}`, prompt: "Order North Indian under 400", subtitle: "Warm curries and biryanis delivered hot to your door." };
}

function FoodImg({ src, alt }) {
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={(e) => {
        e.currentTarget.onerror = null;
        e.currentTarget.src = FALLBACK_FOOD_SVG;
      }}
    />
  );
}

function DietBadges({ vegType, jain }) {
  const t = (vegType || "veg").toLowerCase();
  const cls = t === "veg" ? "badge-veg" : t === "egg" ? "badge-egg" : "badge-nonveg";
  const label = t === "veg" ? "Veg" : t === "egg" ? "Egg" : "Non-Veg";
  return (
    <span>
      <span className={`badge ${cls}`}>{label}</span>
      {jain ? <span className="badge badge-jain" style={{ marginLeft: 4 }}>Jain</span> : null}
    </span>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("twiggy_token") || "");
  const [user, setUser] = useState(null);
  const [cart, setCart] = useState(null);
  const [preview, setPreview] = useState(null);
  const [awaitingExtraConfirm, setAwaitingExtraConfirm] = useState(false);

  const [view, setView] = useState("discover");
  const [showSuggestion, setShowSuggestion] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authTab, setAuthTab] = useState("login");
  const [toasts, setToasts] = useState([]);

  // Discover & Restaurants state
  const [discoverCity, setDiscoverCity] = useState("");
  const [discoverVegOnly, setDiscoverVegOnly] = useState(false);
  const [discoverRests, setDiscoverRests] = useState([]);
  const [discoverDishes, setDiscoverDishes] = useState([]);
  const [heroInput, setHeroInput] = useState("");
  const [headerSearch, setHeaderSearch] = useState("");

  const [restSearch, setRestSearch] = useState("");
  const [restCity, setRestCity] = useState("");
  const [restCuisine, setRestCuisine] = useState("");
  const [restRating, setRestRating] = useState("");
  const [restVegOnly, setRestVegOnly] = useState(false);
  const [restaurants, setRestaurants] = useState([]);

  const [selectedRestId, setSelectedRestId] = useState(null);
  const [menuData, setMenuData] = useState(null);
  const [menuSearch, setMenuSearch] = useState("");
  const [menuSafeOnly, setMenuSafeOnly] = useState(true);

  // Genie state
  const [isListening, setIsListening] = useState(false);
  const [weatherTemp, setWeatherTemp] = useState(null);
  const [groupOrderId, setGroupOrderId] = useState(() => new URLSearchParams(window.location.search).get("group") || "");
  const [groupData, setGroupData] = useState(null);
  const [groupFriendName, setGroupFriendName] = useState("Friend");
  const [groupDishId, setGroupDishId] = useState("D0001");
  const [groupDishes, setGroupDishes] = useState([]);
  const [sessions, setSessions] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("twiggy_sessions") || '[{"id":"default","title":"Current Order Chat"}]');
    } catch {
      return [{ id: "default", title: "Current Order Chat" }];
    }
  });
  const [activeSessionId, setActiveSessionId] = useState(() => sessions.find((s) => s.id === "default")?.id || sessions[0]?.id || "default");
  const [genieTab, setGenieTab] = useState("chat");
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      text: "Hi! I'm Twiggy Genie (powered by LangGraph & Gemini Flash-Lite over MCP). Ask me in English or Hinglish — I'll respect your diet, allergens, and budget, and always preview before ordering.",
      tools: [],
    },
  ]);
  const chatEndRef = useRef(null);

  // Orders & Automatic Live Widget state
  const [orders, setOrders] = useState([]);
  const [sseLive, setSseLive] = useState(false);
  const [activeOrder, setActiveOrder] = useState(null);
  const [widgetMinimized, setWidgetMinimized] = useState(false);
  const [widgetDismissedId, setWidgetDismissedId] = useState(null);

  // Auth & Profile form states
  const [loginEmail, setLoginEmail] = useState("demo@twiggy.in");
  const [loginPassword, setLoginPassword] = useState("demo1234");
  const [signupForm, setSignupForm] = useState({
    name: "", email: "", password: "", city: "Bengaluru", diet: "veg", allergens: "", budget: 500, address: "12, MG Road", latitude: "", longitude: "",
  });
  const [profileForm, setProfileForm] = useState({
    name: "", email: "", city: "Bengaluru", diet: "veg", allergens: "", budget: 500, address: "", latitude: "", longitude: "",
  });
  const [geocodingTarget, setGeocodingTarget] = useState("");

  const showToast = useCallback((msg, kind = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, msg, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3600);
  }, []);

  async function findDropoffCoordinates(formName) {
    const isProfile = formName === "profile";
    const form = isProfile ? profileForm : signupForm;
    const setForm = isProfile ? setProfileForm : setSignupForm;
    const address = form.address.trim();
    if (!address) {
      showToast("Enter your delivery address first.", "error");
      return;
    }
    setGeocodingTarget(formName);
    try {
      const query = `${address}, India`;
      const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "1", countrycodes: "in" });
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("Address lookup is temporarily unavailable.");
      const results = await response.json();
      if (!results.length) throw new Error("Could not find that address. Add the area, city, or PIN code and try again.");
      const coordinates = { latitude: results[0].lat, longitude: results[0].lon };
      setForm((current) => ({ ...current, ...coordinates }));
      showToast("Drop-off coordinates found. Check the pin, then save preferences.", "success");
      return coordinates;
    } catch (err) {
      showToast(err.message || "Could not look up this address.", "error");
      return null;
    } finally {
      setGeocodingTarget("");
    }
  }

  const syncOrders = useCallback(async (tok = token) => {
    if (!tok) {
      setOrders([]);
      setActiveOrder(null);
      return;
    }
    try {
      const data = await apiFetch("/api/orders", tok);
      const list = data.orders || [];
      setOrders(list);
      const live = list.find((o) => ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(o.status));
      if (live) {
        setActiveOrder(live);
      } else {
        setActiveOrder((prev) => (prev ? list.find((o) => o.order_id === prev.order_id) || prev : null));
      }
    } catch {}
  }, [token]);

  const refreshUserAndCart = useCallback(async (tok = token) => {
    if (!tok) {
      setUser(null);
      setCart(null);
      setActiveOrder(null);
      return;
    }
    try {
      const [me, cartRes] = await Promise.all([apiFetch("/api/auth/me", tok), apiFetch("/api/cart", tok)]);
      setUser(me.user);
      setCart(cartRes);
      setProfileForm({
        name: me.user.name,
        email: me.user.email,
        city: me.user.city,
        diet: me.user.diet,
        allergens: (me.user.allergens || []).join(", "),
        budget: me.user.budget,
        address: me.user.address,
        latitude: me.user.latitude ?? "",
        longitude: me.user.longitude ?? "",
      });
      await syncOrders(tok);
    } catch {
      setToken("");
      localStorage.removeItem("twiggy_token");
      setUser(null);
    }
  }, [token, syncOrders]);

  useEffect(() => {
    refreshUserAndCart();
  }, [refreshUserAndCart]);

  // Live SSE + 5s fallback sync for automatic order tracking
  useEffect(() => {
    if (!token) {
      setSseLive(false);
      return;
    }
    const es = new EventSource(`/api/orders/stream/live?token=${encodeURIComponent(token)}`);
    es.onopen = () => setSseLive(true);
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "order_status") {
          showToast(`Order #${data.order_id} is now ${data.status}`, "success");
          if (data.status === "DELIVERED") playBellSound("delivered");
          setMessages((prev) => [
            ...prev,
            {
              role: "assistant",
              text: `📦 **Live Order Update**: Order #${data.order_id} from **${data.restaurant_name || "Restaurant"}** is now **${data.status.replaceAll("_", " ")}** (ETA ${data.eta_mins} mins).`,
              tools: [],
            },
          ]);
          syncOrders(token);
        }
      } catch {}
    };
    const timer = setInterval(() => {
      syncOrders(token);
    }, 5000);
    return () => {
      es.close();
      clearInterval(timer);
    };
  }, [token, showToast, syncOrders]);

  // Load Discover when active
  useEffect(() => {
    if (!token || view !== "discover") return;
    const qs = new URLSearchParams();
    if (discoverCity) qs.set("city", discoverCity);
    if (discoverVegOnly) qs.set("veg_only", "true");
    Promise.all([
      apiFetch(`/api/restaurants?${qs.toString()}`, token),
      apiFetch(`/api/dishes/search?${discoverCity ? `city=${encodeURIComponent(discoverCity)}` : ""}`, token),
    ])
      .then(([r, d]) => {
        setDiscoverRests((r.restaurants || []).slice(0, 6));
        setDiscoverDishes((d.dishes || []).slice(0, 6));
      })
      .catch(() => {});
  }, [token, view, discoverCity, discoverVegOnly]);

  // Load Restaurants Directory
  useEffect(() => {
    if (!token || view !== "restaurants") return;
    const qs = new URLSearchParams({ open_only: "false" });
    if (restSearch.trim()) qs.set("query", restSearch.trim());
    if (restCity) qs.set("city", restCity);
    if (restCuisine) qs.set("cuisine", restCuisine);
    if (restRating) qs.set("min_rating", restRating);
    if (restVegOnly) qs.set("veg_only", "true");
    apiFetch(`/api/restaurants?${qs.toString()}`, token)
      .then((r) => setRestaurants(r.restaurants || []))
      .catch(() => {});
  }, [token, view, restSearch, restCity, restCuisine, restRating, restVegOnly]);

  // Load Restaurant Menu
  useEffect(() => {
    if (!token || view !== "restaurant-detail" || !selectedRestId) return;
    const qs = new URLSearchParams({ safe_only: String(menuSafeOnly) });
    if (menuSearch.trim()) qs.set("query", menuSearch.trim());
    apiFetch(`/api/restaurants/${selectedRestId}/menu?${qs.toString()}`, token)
      .then(setMenuData)
      .catch((err) => showToast(err.message, "error"));
  }, [token, view, selectedRestId, menuSearch, menuSafeOnly, showToast]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Fetch live weather for time-of-day/weather suggestions (Bonus)
  useEffect(() => {
    const city = user?.city || "Bengaluru";
    const [lat, lng] = CITY_COORDS[city] || CITY_COORDS.Bengaluru;
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current_weather=true`)
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.current_weather?.temperature === "number") setWeatherTemp(Math.round(d.current_weather.temperature));
      })
      .catch(() => {});
  }, [user?.city]);

  // Load shared group order if ?group=grp_... is in URL
  useEffect(() => {
    if (!groupOrderId) return;
    fetch(`/api/group-orders/${encodeURIComponent(groupOrderId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setGroupData(d);
          if (token) {
            apiFetch(`/api/dishes/search?city=${encodeURIComponent(d.city)}`, token)
              .then((res) => {
                const list = res.dishes || [];
                setGroupDishes(list);
                if (list[0]) setGroupDishId(list[0].id);
              })
              .catch(() => {});
          }
        }
      })
      .catch(() => {});
  }, [groupOrderId, token]);

  async function openOrCreateGroupOrder() {
    if (!requireAuth()) return;
    if (groupOrderId && groupData) {
      setGroupData({ ...groupData });
      return;
    }
    try {
      const grp = await apiFetch("/api/group-orders", token, { method: "POST" });
      setGroupOrderId(grp.group_id);
      setGroupData(grp);
      showToast("Group order created! Share the link with friends.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function requireAuth() {
    if (user) return true;
    setAuthModalOpen(true);
    showToast("Please sign in or use Demo User to continue.", "info");
    return false;
  }

  async function handleAuthSuccess(data, msg) {
    localStorage.setItem("twiggy_token", data.token);
    setToken(data.token);
    setAuthModalOpen(false);
    showToast(msg, "success");
    await refreshUserAndCart(data.token);
  }

  async function addDishToCart(dishId, quantity = 1) {
    if (!requireAuth()) return;
    try {
      const updated = await apiFetch("/api/cart/add", token, {
        method: "POST",
        body: JSON.stringify({ dish_id: dishId, quantity }),
      });
      setCart(updated);
      setPreview(null);
      showToast("Cart updated.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function updateCartQty(dishId, quantity) {
    try {
      const updated = await apiFetch("/api/cart/item", token, {
        method: "PUT",
        body: JSON.stringify({ dish_id: dishId, quantity }),
      });
      setCart(updated);
      setPreview(null);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function clearCart() {
    if (!token) return;
    const updated = await apiFetch("/api/cart", token, { method: "DELETE" });
    setCart(updated);
    setPreview(null);
    showToast("Cart cleared.");
  }

  async function triggerPreview() {
    try {
      const pv = await apiFetch("/api/orders/preview", token, { method: "POST" });
      setPreview(pv);
      setAwaitingExtraConfirm(false);
      showToast("Order preview ready.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function confirmCheckout() {
    if (!preview) return;
    if (preview.requires_extra_confirmation && !awaitingExtraConfirm) {
      setAwaitingExtraConfirm(true);
      showToast("Order exceeds ₹2,000. Click Final Confirm to place.", "info");
      return;
    }
    try {
      const ord = await apiFetch("/api/orders/place", token, {
        method: "POST",
        body: JSON.stringify({ confirmation_id: preview.confirmation_id, extra_confirm: awaitingExtraConfirm }),
      });
      setPreview(null);
      setAwaitingExtraConfirm(false);
      setWidgetDismissedId(null);
      setWidgetMinimized(false);
      await refreshUserAndCart(token);
      playBellSound("placed");
      showToast(`Order #${ord.order_id} placed!`, "success");
      setView("orders");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function deleteSession(s) { if (!requireAuth() || !window.confirm(`Delete "${s.title}"? This cannot be undone.`)) return; try { await apiFetch(`/api/chat/reset?session_id=${encodeURIComponent(s.id)}`, token, { method: "POST" }); const next = sessions.filter((item) => item.id !== s.id); const remaining = next.length ? next : [{ id: "default", title: "Current Order Chat" }]; localStorage.setItem("twiggy_sessions", JSON.stringify(remaining)); setSessions(remaining); if (activeSessionId === s.id) { setActiveSessionId(remaining[0].id); setMessages([{ role: "assistant", text: "Conversation deleted. What would you like to order?", tools: [] }]); } } catch (err) { showToast(err.message, "error"); } }
    async function sendGenieMessage(text, { autoSpeak = false } = {}) {
    if (!requireAuth()) return;
    if (view !== "genie") setView("genie");
    const msgIdx = messages.length + 1;
    setMessages((prev) => [...prev, { role: "user", text, tools: [] }, { role: "assistant", text: "", tools: [] }]);

    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: text, session_id: activeSessionId }),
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
            setMessages((prev) =>
              prev.map((m, i) => (i === msgIdx ? { ...m, tools: [...m.tools, ev] } : m))
            );
            if (ev.tool === "place_order" && !ev.result?.error) {
              setWidgetDismissedId(null);
              setWidgetMinimized(false);
              playBellSound("placed");
              syncOrders(token);
            }
          } else if (ev.type === "token") {
            setMessages((prev) =>
              prev.map((m, i) => (i === msgIdx ? { ...m, text: m.text + ev.content } : m))
            );
          } else if (ev.type === "done") {
            setCart(ev.cart);
            if (autoSpeak && "speechSynthesis" in window) {
              setMessages((prev) => {
                const lastText = prev[msgIdx]?.text || "";
                if (lastText) {
                  window.speechSynthesis.cancel();
                  const utt = new SpeechSynthesisUtterance(lastText.replace(/[*`#]/g, ""));
                  utt.lang = "en-IN";
                  window.speechSynthesis.speak(utt);
                }
                return prev;
              });
            }
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m, i) => (i === msgIdx ? { ...m, text: `Error: ${err.message}` } : m))
      );
      showToast(err.message, "error");
    }
  }

  const cartCount = (cart?.items || []).reduce((acc, i) => acc + i.quantity, 0);

  return (
    <>
      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>
        ))}
      </div>

      {/* NAVBAR */}
      <header className="navbar" role="banner">
        <div className="market-nav">
          <div className="market-nav-top">
          <a href="#discover" className="brand" onClick={(e) => { e.preventDefault(); setView("discover"); }}>
            <span className="brand-symbol" aria-hidden="true">✦</span><span className="brand-word"><strong>Twiggy</strong><small>GENIE</small></span>
          </a>

          <nav className="service-tabs" aria-label="Twiggy services">
            {[
              ["discover", "🍽️", "Food"],
              ["restaurants", "◉", "Restaurants"],
              ["quick", "⚡", "Quick delivery"],
              ["genie", "✨", "Ask Genie"],
              ["orders", "🧾", "My orders"],
            ].map(([id, icon, label]) => (
              <button
                key={id}
                className={`service-tab ${view === id ? "active" : ""}`}
                onClick={() => id === "quick" ? sendGenieMessage("Find food that arrives within 30 minutes") : setView(id)}
              >
                <span className="service-icon">{icon}</span><span>{label}</span>
              </button>
            ))}
          </nav>
          <button className="delivery-location" onClick={() => user ? setView("profile") : setAuthModalOpen(true)}>
            <span aria-hidden="true">⌖</span><small>Deliver to</small><strong>{user?.address || "Set your address"}, {user?.city || ""}</strong><span className="location-chevron">›</span>
          </button>
          </div>

          <div className="market-nav-bottom">
            <form className="header-search" onSubmit={(e) => { e.preventDefault(); const q = headerSearch.trim(); if (!q) return; setRestSearch(q); setView("restaurants"); }}>
              <span aria-hidden="true">⌕</span>
              <input value={headerSearch} onChange={(e) => setHeaderSearch(e.target.value)} placeholder="Search restaurants, dishes and more" aria-label="Search restaurants and dishes" />
              <button type="submit">Search</button>
            </form>
            <button className="header-group" onClick={openOrCreateGroupOrder}>Group order</button>
            <button className="header-account" onClick={() => (user ? setView("profile") : setAuthModalOpen(true))}>
              <span aria-hidden="true">♙</span>{user ? user.name.split(" ")[0] : "Login"}<span className="account-chevron">⌄</span>
            </button>
            <button className="btn btn-soft" onClick={() => setView("cart")} aria-label="Open Cart">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
              <span>Cart</span>
              <span className="count-badge">{cartCount}</span>
            </button>
          </div>

          <button
            className="mobile-menu-btn"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((o) => !o)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
          </button>
        </div>

        {mobileNavOpen && (
          <div className="mobile-nav">
            {[
              ["discover", "Home / Discover"],
              ["restaurants", "Restaurants"],
              ["genie", "Genie AI"],
              ["orders", "My Orders"],
              ["profile", "My Profile"],
              ["cart", "Cart & Checkout"],
            ].map(([id, label]) => (
              <button
                key={id}
                className={`nav-link ${view === id ? "active" : ""}`}
                onClick={() => { setView(id); setMobileNavOpen(false); }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>

      <main className="main-container">
        {/* 1. DISCOVER */}
        {view === "discover" && (
          <section className="view">
          {showSuggestion && (() => { const sug = getTimeAndWeatherSuggestion(user?.city || "Bengaluru", weatherTemp); return <aside className="suggestion-popup" role="status"><button type="button" className="suggestion-close" aria-label="Dismiss suggestion" onClick={() => setShowSuggestion(false)}>×</button><strong>{sug.title}</strong><p>{sug.subtitle}</p><button type="button" className="btn btn-soft btn-sm" onClick={() => { setShowSuggestion(false); sendGenieMessage(sug.prompt); }}>Try: {sug.prompt}</button></aside>; })()}
            <div className="hero-card marketplace-hero">
              <div className="hero-content">
                <span className="hero-location">⌖ <span>Delivering around</span> {user?.city || "your city"}</span>
                <h1>Good food. Great local finds.</h1>
                <p>Discover restaurants and dishes, or tell Genie what you’re craving. Your saved diet and allergen preferences are checked along the way.</p>
                <form
                  className="hero-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!heroInput.trim()) return;
                    const q = heroInput.trim();
                    setHeroInput("");
                    sendGenieMessage(q);
                  }}
                >
                  <input
                    type="text"
                    value={heroInput}
                    onChange={(e) => setHeroInput(e.target.value)}
                    placeholder="Search dishes or ask Genie: something spicy under ₹300..."
                  />
                  <button type="submit" className="btn btn-primary">Ask Genie</button>
                </form>
                <div className="hero-chips">
                  {[
                    ["Order something spicy under ₹300.", "Spicy under ₹300"],
                    ["Find Jain-friendly food without peanuts.", "Jain & Peanut-Free"],
                    ["Something that arrives within 30 minutes.", "Under 30 mins"],
                    ["Kuch spicy veg suggest karo.", "Hinglish: Spicy Veg"],
                  ].map(([prompt, label]) => (
                    <button key={label} className="chip" onClick={() => sendGenieMessage(prompt)}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="hero-visual">
                <FoodImg src="https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=700&q=80" alt="Indian thali and freshly cooked dishes" />
              </div>
            </div>
                      <div className="section-header">
              <h2>Explore by Cuisine</h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setView("restaurants")}>View all restaurants</button>
            </div>
            <div className="cuisine-strip">
              {Object.keys(CUISINE_IMAGES).map((c) => (
                <button
                  key={c}
                  className="cuisine-tile"
                  onClick={() => { setRestCuisine(c); setView("restaurants"); }}
                >
                  <FoodImg src={cuisineImg(c)} alt={c} />
                  <span>{c}</span>
                </button>
              ))}
            </div>

            
            <div className="marketplace-promo-head">
              <div>
                <span className="eyebrow">Curated for you</span>
                <h2>Good food, your way</h2>
              </div>
              <span className="muted small">Suggestions follow your saved diet and allergen preferences.</span>
            </div>
            <div className="marketplace-promos">
              {[
                { mark: "₹", title: "Everyday favourites", text: "Find a satisfying meal under ₹300.", prompt: "Find safe food under ₹300", tone: "promo-coral" },
                { mark: "✳", title: "Jain-friendly picks", text: "Browse dishes that match Jain preferences.", prompt: "Find Jain-friendly dishes", tone: "promo-sage" },
                { mark: "◷", title: "Short on time?", text: "Ask Genie for meals under 30 minutes.", prompt: "Find food that arrives within 30 minutes", tone: "promo-gold" },
              ].map((offer) => (
                <button className={`marketplace-promo ${offer.tone}`} key={offer.title} onClick={() => sendGenieMessage(offer.prompt)}>
                  <span className="promo-mark" aria-hidden="true">{offer.mark}</span>
                  <span className="promo-copy"><strong>{offer.title}</strong><small>{offer.text}</small></span>
                  <span className="promo-arrow" aria-hidden="true">↗</span>
                </button>
              ))}
            </div>

            <div className="section-header">
              <h2>Top Restaurants Near You</h2>
              <div className="filter-inline">
                <select value={discoverCity} onChange={(e) => setDiscoverCity(e.target.value)}>
                  <option value="">Profile City</option>
                  {["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"].map((c) => <option key={c}>{c}</option>)}
                </select>
                <label className="toggle-pill">
                  <input type="checkbox" checked={discoverVegOnly} onChange={(e) => setDiscoverVegOnly(e.target.checked)} /> Veg Only
                </label>
              </div>
            </div>

            {!token ? (
              <div className="empty-state">Sign in (or click Sign In → One-Click Demo User) to browse live restaurants tailored to your diet and city.</div>
            ) : (
              <div className="card-grid discover-rest-grid">
                {discoverRests.map((r) => (
                  <article key={r.id} className="rest-card">
                    <FoodImg src={restaurantImg(r.cuisine, r.id)} alt={r.name} />
                    <div className="card-body">
                      <div className="card-meta"><strong>{r.name}</strong><span className="rating-pill">★ {r.rating}</span></div>
                      <div className="card-meta">
                        <span>{r.cuisine} · {r.city}</span>
                        <span>{r.is_open ? `${r.min_eta_mins || r.travel_time_mins + 15} mins` : <span className="badge badge-closed">Closed</span>}</span>
                      </div>
                      <p className="muted small">{r.description}</p>
                      <div className="card-meta" style={{ marginTop: "auto" }}>
                        <span>{r.min_price ? `From ₹${r.min_price}` : `Band ${r.price_band}/4`}</span>
                        <button className="btn btn-soft btn-sm" onClick={() => { setSelectedRestId(r.id); setView("restaurant-detail"); }}>View Menu</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}

            <div className="section-header"><h2>Popular Safe Dishes</h2></div>
            {!token ? (
              <div className="empty-state">Safe dish recommendations appear once signed in.</div>
            ) : (
              <div className="card-grid">
                {discoverDishes.map((d) => (
                  <article key={d.id} className="dish-card">
                    <FoodImg src={cuisineImg(d.cuisine)} alt={d.name} />
                    <div className="card-body">
                      <div className="card-meta"><strong>{d.name}</strong><DietBadges vegType={d.veg_type} jain={d.jain_friendly} /></div>
                      <div className="card-meta"><span>{d.restaurant_name}</span><span>{d.eta_mins} mins</span></div>
                      <div className="card-meta"><span>Spice {d.spice_level}/5 · ★ {d.rating}</span><strong>₹{d.price}</strong></div>
                      <button className="btn btn-primary btn-sm" style={{ marginTop: "auto" }} onClick={() => addDishToCart(d.id, 1)}>Add to Cart</button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 2. RESTAURANTS */}
        {view === "restaurants" && (
          <section className="view restaurants-view">
            <div className="page-head">
              <div>
                <h1>Restaurants</h1>
                <p className="muted">Real-time availability, distance-based ETA, and safety-filtered menus.</p>
              </div>
              <div className="filters-bar">
                <input type="search" value={restSearch} onChange={(e) => setRestSearch(e.target.value)} placeholder="Search restaurants..." />
                <select value={restCity} onChange={(e) => setRestCity(e.target.value)}>
                  <option value="">My City</option>
                  {["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"].map((c) => <option key={c}>{c}</option>)}
                </select>
                <select value={restCuisine} onChange={(e) => setRestCuisine(e.target.value)}>
                  <option value="">All Cuisines</option>
                  {Object.keys(CUISINE_IMAGES).map((c) => <option key={c}>{c}</option>)}
                </select>
                <select value={restRating} onChange={(e) => setRestRating(e.target.value)}>
                  <option value="">Any Rating</option>
                  <option value="4.0">4.0+</option>
                  <option value="4.3">4.3+</option>
                  <option value="4.5">4.5+</option>
                </select>
                <label className="toggle-pill"><input type="checkbox" checked={restVegOnly} onChange={(e) => setRestVegOnly(e.target.checked)} /> Veg Only</label>
              </div>
            </div>
            {!token ? (
              <div className="empty-state">Please sign in to browse restaurants.</div>
            ) : (
              <div className="card-grid">
                {restaurants.map((r) => (
                  <article key={r.id} className="rest-card">
                    <FoodImg src={restaurantImg(r.cuisine, r.id)} alt={r.cuisine + " food"} />
                    <div className="card-body">
                      <div className="card-meta"><strong>{r.name}</strong><span className="rating-pill">★ {r.rating}</span></div>
                      <div className="card-meta">
                        <span>{r.cuisine} · {r.city}</span>
                        <span>{r.is_open ? `${r.min_eta_mins || r.travel_time_mins + 15} mins` : <span className="badge badge-closed">Closed</span>}</span>
                      </div>
                      <p className="muted small">{r.description}</p>
                      <div className="card-meta" style={{ marginTop: "auto" }}>
                        <span>{r.min_price ? `From ₹${r.min_price}` : `Band ${r.price_band}/4`}</span>
                        <button className="btn btn-soft btn-sm" onClick={() => { setSelectedRestId(r.id); setView("restaurant-detail"); }}>View Menu</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 3. RESTAURANT DETAIL */}
        {view === "restaurant-detail" && menuData && (
          <section className="view">
            <button className="btn btn-ghost btn-sm" onClick={() => setView("restaurants")}>← Back to Restaurants</button>
            <div className="detail-hero card">
              <FoodImg src={cuisineImg(menuData.restaurant.cuisine)} alt={menuData.restaurant.name} />
              <div>
                <div className="card-meta"><h1>{menuData.restaurant.name}</h1><span className="rating-pill">★ {menuData.restaurant.rating}</span></div>
                <p className="muted">{menuData.restaurant.cuisine} · {menuData.restaurant.city} · Hours: {menuData.restaurant.open_hours} · Travel ~{menuData.restaurant.travel_time_mins} mins</p>
                <p style={{ margin: "8px 0" }}>{menuData.restaurant.description}</p>
                {menuData.restaurant.is_open ? <span className="badge badge-veg">Open Now</span> : <span className="badge badge-closed">Currently Closed</span>}
              </div>
            </div>
            <div className="section-header">
              <h2>Menu</h2>
              <div className="filter-inline">
                <input type="search" value={menuSearch} onChange={(e) => setMenuSearch(e.target.value)} placeholder="Filter dishes..." />
                <label className="toggle-pill"><input type="checkbox" checked={menuSafeOnly} onChange={(e) => setMenuSafeOnly(e.target.checked)} /> Safe for my diet &amp; allergens</label>
              </div>
            </div>
            <div className="menu-grid">
              {menuData.dishes.map((d) => (
                <div key={d.id} className="menu-item-card">
                  <div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      <strong>{d.name}</strong>
                      <DietBadges vegType={d.veg_type} jain={d.jain_friendly} />
                    </div>
                    <p className="muted small">Spice {d.spice_level}/5 · ETA {d.eta_mins} mins · ★ {d.rating}</p>
                    <p className="muted small">Allergens: {d.allergens?.length ? d.allergens.join(", ") : "None listed"}</p>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", justifyContent: "space-between" }}>
                    <strong>₹{d.price}</strong>
                    <button className="btn btn-primary btn-sm" disabled={!menuData.restaurant.is_open || !d.is_available} onClick={() => addDishToCart(d.id, 1)}>Add</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 4. GENIE AI (3-COLUMN) */}
        {view === "genie" && (
          <section className="view">
            <div className="genie-mobile-tabs">
              {[["chat", "Chat"], ["sessions", "History"], ["cart", "Live Cart"]].map(([id, label]) => (
                <button key={id} className={`tab-btn ${genieTab === id ? "active" : ""}`} onClick={() => setGenieTab(id)}>{label}</button>
              ))}
            </div>
            <div className="genie-layout">
              <aside className={`genie-left card ${genieTab === "sessions" ? "active-panel" : ""}`}>
                <div className="panel-head">
                  <h2>Conversations</h2>
                  <button
                    className="btn btn-primary btn-xs"
                    onClick={() => {
                      const id = `chat-${Date.now()}`;
                      const next = [{ id, title: `Order Chat ${sessions.length + 1}` }, ...sessions].slice(0, 10);
                      setSessions(next);
                      setActiveSessionId(id);
                      localStorage.setItem("twiggy_sessions", JSON.stringify(next));
                      setMessages([{ role: "assistant", text: "Started a fresh conversation. What would you like to order?", tools: [] }]);
                    }}
                  >
                    + New
                  </button>
                </div>
                <div className="session-list">
                  {sessions.map((s) => <div key={s.id} className="session-entry"><button type="button" className={`session-item ${s.id === activeSessionId ? "active" : ""}`} onClick={() => setActiveSessionId(s.id)}>{s.title}</button><button type="button" className="session-delete" aria-label={`Delete ${s.title}`} title={`Delete ${s.title}`} onClick={() => deleteSession(s)}>&times;</button></div>)}
                                  </div>
                <div className="divider" />
              </aside>

              <section className={`genie-center card ${genieTab === "chat" ? "active-panel" : ""}`}>
                <div className="panel-head">
                  <div>
                    <h2>Twiggy Genie AI</h2>
                    <p className="muted small">{user ? `${user.city} · ${user.diet.toUpperCase()} · Budget ₹${user.budget}` : "Sign in to apply your dietary & allergen guardrails."}</p>
                  </div>
                  <div className="panel-actions">
                    <button
                      className="btn btn-soft btn-sm"
                      onClick={openOrCreateGroupOrder}
                    >
                      Group Link
                    </button>
                  </div>
                </div>

                <div className="chat-messages">
                  {messages.map((m, idx) => (
                    <div key={idx} className={`msg ${m.role}`}>
                      {m.tools?.length > 0 && (
                        <div className="muted small" style={{ marginBottom: 4 }}>
                          {m.tools.map((tc) => humanizeToolCall(tc)).join(" · ")}
                        </div>
                      )}
                      <div className="msg-bubble" dangerouslySetInnerHTML={{ __html: formatSafeMarkdown(m.text) }} />
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>

                {!chatInput && <div className="starter-list" aria-label="Starter prompts"><span className="starter-label">Try:</span>{[["Spicy under ₹300", "Order something spicy under ₹300."], ["Jain, no peanuts", "Find Jain-friendly food without peanuts."], ["Make it two", "Make it two."], ["Less spicy paneer", "Swap the paneer for something less spicy."], ["Previous order", "Show me my previous order."], ["Spicy veg", "Kuch spicy veg suggest karo."]].map(([label, prompt]) => <button type="button" key={label} className="starter-btn" title={prompt} onClick={() => sendGenieMessage(prompt)}>{label}</button>)}</div>}
                                {(activeOrder || messages.some((m) => m.tools?.some((t) => t.result && ["preview_order", "place_order"].includes(t.tool) && !t.result?.error))) && (<div className="quick-replies">
                  {[["yes", "Yes, confirm"], ["no, cancel", "No, cancel"], ["Make it two.", "Make it two"], ["Track my order.", "Track order"]].map(([p, label]) => (
                    <button key={label} className="chip" onClick={() => sendGenieMessage(p)}>{label}</button>
                  ))}
                </div>)}

                <form
                  className="chat-input-bar"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatInput.trim()) return;
                    const t = chatInput.trim();
                    setChatInput("");
                    sendGenieMessage(t);
                  }}
                >
                  <button
                    type="button"
                    className={`btn btn-mic ${isListening ? "listening" : "btn-ghost"}`}
                    aria-label="Voice order"
                    title="Speak your order (auto-reads reply)"
                    onClick={() => {
                      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
                      if (!SpeechRec) return showToast("Web Speech API not supported in this browser.", "error");
                      const rec = new SpeechRec();
                      rec.lang = "en-IN";
                      setIsListening(true);
                      rec.onresult = (ev) => {
                        setIsListening(false);
                        sendGenieMessage(ev.results[0][0].transcript, { autoSpeak: true });
                      };
                      rec.onerror = () => setIsListening(false);
                      rec.onend = () => setIsListening(false);
                      rec.start();
                    }}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                      <line x1="12" y1="19" x2="12" y2="23" />
                      <line x1="8" y1="23" x2="16" y2="23" />
                    </svg>
                  </button>
                  <input type="text" value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder={isListening ? "Listening..." : "Ask Genie in English or Hinglish..."} />
                  <button type="submit" className="btn btn-primary">Send</button>
                </form>
              </section>

{!!cart?.items?.length && (              <aside className={`genie-right card ${genieTab === "cart" ? "active-panel" : ""}`}>
                <div className="panel-head">
                  <h2>Live Cart</h2>
                  <button className="btn btn-ghost btn-xs" onClick={clearCart}>Clear</button>
                </div>
                <div className="safety-box">
                  {user ? (
                    <><strong>Dietary Guardrails Active</strong><div>Diet: {user.diet} · Allergens: {(user.allergens || []).join(", ") || "none"} · Max ₹{user.budget}</div></>
                  ) : (
                    <><strong>Not signed in</strong><div>Sign in to activate diet &amp; allergen protection.</div></>
                  )}
                </div>
                <div className="cart-body">
                  {!cart?.items?.length ? (
                    <div className="empty-state">Your cart is empty.</div>
                  ) : (
                    <>
                      <div className="muted small">From <strong>{cart.restaurant?.name}</strong></div>
                      {cart.items.map((i) => (
                        <div key={i.dish_id} className="cart-row">
                          <div><strong>{i.dish_name}</strong><div className="muted small">₹{i.unit_price} each</div></div>
                          <div className="qty-ctrl">
                            <button onClick={() => updateCartQty(i.dish_id, i.quantity - 1)}>-</button>
                            <span>{i.quantity}</span>
                            <button onClick={() => updateCartQty(i.dish_id, i.quantity + 1)}>+</button>
                          </div>
                        </div>
                      ))}
                      <div className="small" style={{ marginTop: 8 }}>
                        <div>Subtotal: ₹{cart.subtotal} · Fee: ₹{cart.delivery_fee}</div>
                        <strong>Total: ₹{cart.total_amount} · ETA {cart.eta_mins} mins</strong>
                      </div>
                    </>
                  )}
                </div>
                <div className="cart-cta">
                  <button className="btn btn-soft" disabled={!cart?.items?.length} onClick={async () => { await triggerPreview(); setView("cart"); }}>Preview Order</button>
                  <button className="btn btn-primary" disabled={!cart?.items?.length} onClick={() => setView("cart")}>Checkout</button>
                </div>
              </aside>)}
            </div>
          </section>
        )}

        {/* 5. CART & CHECKOUT */}
        {view === "cart" && (
          <section className="view">
            <div className="page-head">
              <h1>Cart &amp; Checkout</h1>
              <p className="muted">Server-calculated totals, dietary verification, and explicit confirmation before ordering.</p>
            </div>
            <div className="checkout-layout">
              <div className="card">
                <h2>Your Items</h2>
                {!cart?.items?.length ? (
                  <div className="empty-state">Your cart is empty.</div>
                ) : (
                  cart.items.map((i) => (
                    <div key={i.dish_id} className="cart-row">
                      <div>
                        <strong>{i.dish_name}</strong> <DietBadges vegType={i.veg_type} jain={i.jain_friendly} />
                        <div className="muted small">₹{i.unit_price} · ETA {i.eta_mins}m</div>
                      </div>
                      <div className="qty-ctrl">
                        <button onClick={() => updateCartQty(i.dish_id, i.quantity - 1)}>-</button>
                        <span>{i.quantity}</span>
                        <button onClick={() => updateCartQty(i.dish_id, i.quantity + 1)}>+</button>
                        <strong style={{ marginLeft: 8 }}>₹{i.line_total}</strong>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="card">
                <h2>Order Summary &amp; Preview</h2>
                {cart?.items?.length ? (
                  <>
                    <p>Subtotal: <strong>₹{cart.subtotal}</strong></p>
                    <p>Delivery Fee: <strong>₹{cart.delivery_fee}</strong></p>
                    <p style={{ fontSize: 18, margin: "6px 0" }}>Total: <strong>₹{cart.total_amount}</strong></p>
                    <p className="muted small">Estimated Delivery: {cart.eta_mins} mins</p>
                    {preview && (
                      <div className="preview-box">
                        <strong>Order Preview Ready</strong>
                        <div>Confirmation ID: <code>{preview.confirmation_id}</code></div>
                        <div>Delivering to: {preview.delivery_address}</div>
                        {preview.requires_extra_confirmation && <div style={{ color: "var(--danger)", marginTop: 6 }}><strong>High-value order (&gt; ₹2,000):</strong> Second confirmation required.</div>}
                      </div>
                    )}
                    <div className="checkout-actions">
                      {preview ? (
                        <>
                          <button className="btn btn-primary" onClick={confirmCheckout}>{awaitingExtraConfirm ? "Final Confirm (> ₹2,000)" : "Confirm Order"}</button>
                          <button className="btn btn-ghost" onClick={() => { setPreview(null); setAwaitingExtraConfirm(false); }}>Cancel / Go Back</button>
                        </>
                      ) : (
                        <>
                          <button className="btn btn-primary" onClick={triggerPreview}>Preview Order</button>
                          <button className="btn btn-ghost" onClick={clearCart}>Clear Cart</button>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <button className="btn btn-primary" onClick={() => setView("restaurants")}>Browse Restaurants</button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* 6. MY ORDERS */}
        {view === "orders" && (
          <section className="view orders-view">
            <div className="page-head">
              <div><span className="orders-eyebrow">YOUR ORDER JOURNAL</span><h1>My Orders</h1><p>Follow every meal from kitchen to doorstep.</p></div>
              <span className={`status-pill ${sseLive ? "live" : ""}`}>{sseLive ? "SSE Live" : "SSE Disconnected"}</span>
            </div>
            <div className="orders-list">
              {!orders.length ? (
                <div className="empty-state">You have no orders yet.</div>
              ) : (
                orders.map((o) => {
                  const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
                  const idx = stages.indexOf(o.status);
                  const canCancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(o.status);
                  return (
                    <article key={o.order_id} className="card order-card">
                      <div className="card-meta">
                        <strong>Order #{o.order_id} · {o.restaurant_name}</strong>
                        <strong>₹{o.total_amount} · ETA {o.eta_mins} mins</strong>
                      </div>
                      <div className="muted small">{o.items.map((i) => `${i.quantity}x ${i.dish_name}`).join(", ")}</div>
                      <div className="timeline">
                        {o.status === "CANCELLED" ? (
                          <div className="timeline-step cancelled" style={{ gridColumn: "1/-1" }}>CANCELLED</div>
                        ) : (
                          stages.map((s, i) => (
                            <div key={s} className={`timeline-step ${i <= idx ? "done" : ""}`}>{s.replaceAll("_", " ")}</div>
                          ))
                        )}
                      </div>
                      {canCancel && (
                        <div>
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={async () => {
                              await apiFetch(`/api/orders/${o.order_id}/cancel`, token, { method: "POST" });
                              showToast(`Order #${o.order_id} cancelled.`, "success");
                              syncOrders(token);
                            }}
                          >
                            Cancel Order
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* 7. PROFILE */}
        {view === "profile" && (
          <section className="view">
            <div className="page-head">
              <div><h1>My Profile &amp; Safety Preferences</h1><p className="muted">Your diet, allergens, and budget are enforced in backend code across both Web and MCP.</p></div>
            </div>
            <div className="profile-grid">
              <form
                className="card form-stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!requireAuth()) return;
                  try {
                    const addressChanged = profileForm.address !== user?.address || profileForm.city !== user?.city;
                    const needsLookup = addressChanged || profileForm.latitude === "" || profileForm.longitude === "";
                    const coordinates = needsLookup ? await findDropoffCoordinates("profile") : null;
                    const latitude = coordinates?.latitude ?? (addressChanged ? null : profileForm.latitude);
                    const longitude = coordinates?.longitude ?? (addressChanged ? null : profileForm.longitude);
                    const data = await apiFetch("/api/auth/profile", token, {
                      method: "PUT",
                      body: JSON.stringify({
                        name: profileForm.name,
                        city: profileForm.city,
                        diet: profileForm.diet,
                        allergens: profileForm.allergens.split(",").map((s) => s.trim()).filter(Boolean),
                        budget: Number(profileForm.budget),
                        address: profileForm.address,
                        latitude: latitude === "" || latitude === null ? null : Number(latitude),
                        longitude: longitude === "" || longitude === null ? null : Number(longitude),
                      }),
                    });
                    setUser(data.user);
                    showToast("Profile & guardrails updated.", "success");
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                }}
              >
                <h2>Account &amp; Guardrails</h2>
                <label>Full Name <input type="text" value={profileForm.name} onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} required /></label>
                <label>Email <input type="email" value={profileForm.email} disabled /></label>
                <div className="form-row">
                  <label>City
                    <select value={profileForm.city} onChange={(e) => setProfileForm({ ...profileForm, city: e.target.value, latitude: "", longitude: "" })}>
                      {["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"].map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </label>
                  <label>Dietary Preference
                    <select value={profileForm.diet} onChange={(e) => setProfileForm({ ...profileForm, diet: e.target.value })}>
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Vegetarian</option>
                    </select>
                  </label>
                </div>
                <label>Allergens <input type="text" value={profileForm.allergens} onChange={(e) => setProfileForm({ ...profileForm, allergens: e.target.value })} /></label>
                <label>Default Budget (₹) <input type="number" min="50" step="50" value={profileForm.budget} onChange={(e) => setProfileForm({ ...profileForm, budget: e.target.value })} required /></label>
                <label>Delivery Address <input type="text" value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} required /></label>
                <p className="muted">Look up your address to fill the drop-off pin automatically, or leave coordinates blank to estimate from the city center.</p>
                <button type="button" className="btn btn-ghost" disabled={geocodingTarget === "profile"} onClick={() => findDropoffCoordinates("profile")}>
                  {geocodingTarget === "profile" ? "Finding address…" : "Find pin from address"}
                </button>
                <small className="muted">Address lookup uses OpenStreetMap. Enter a full address for the best result.</small>
                <div className="form-row">
                  <label>Drop-off latitude <input type="number" min="-90" max="90" step="any" value={profileForm.latitude ?? ""} onChange={(e) => setProfileForm({ ...profileForm, latitude: e.target.value })} /></label>
                  <label>Drop-off longitude <input type="number" min="-180" max="180" step="any" value={profileForm.longitude ?? ""} onChange={(e) => setProfileForm({ ...profileForm, longitude: e.target.value })} /></label>
                </div>
                <button type="submit" className="btn btn-primary">Save Preferences</button>
              </form>
              <div className="card">
                <h2>Saved Preferences &amp; Usual Order</h2>
                <div className="safety-box">
                  <strong>Active Safety Rules</strong>
                  <div>Diet: <strong>{user?.diet}</strong></div>
                  <div>Blocked Allergens: <strong>{(user?.allergens || []).join(", ") || "None"}</strong></div>
                  <div>Max Budget: <strong>₹{user?.budget}</strong></div>
                </div>
                <div className="usual-box">
                  {orders[0] ? (
                    <><strong>Last Order ({orders[0].restaurant_name})</strong><div>{orders[0].items.map((i) => `${i.quantity}x ${i.dish_name}`).join(", ")} · ₹{orders[0].total_amount}</div></>
                  ) : (
                    <span className="muted">No past orders yet.</span>
                  )}
                </div>
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    localStorage.removeItem("twiggy_token");
                    setToken("");
                    setUser(null);
                    setCart(null);
                    setActiveOrder(null);
                    setView("discover");
                  }}
                >
                  Sign Out
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* AUTOMATIC FLOATING LIVE ORDER TRACKER WIDGET */}
      {activeOrder && token && widgetDismissedId !== activeOrder.order_id && (
        <div id="live-order-widget" className={`live-widget ${widgetMinimized ? "minimized" : ""}`} aria-live="polite">
          {widgetMinimized ? (
            <div className="lw-head">
              <span className="lw-live-dot">LIVE</span>
              <strong className="small">#{activeOrder.order_id} · {activeOrder.restaurant_name}</strong>
              <button className="btn btn-ghost btn-xs" onClick={() => setWidgetMinimized(false)}>Expand</button>
            </div>
          ) : (
            (() => {
              const stages = [
                { key: "PLACED", label: "Placed", pct: 20 },
                { key: "ACCEPTED", label: "Accepted", pct: 40 },
                { key: "PREPARING", label: "Preparing", pct: 65 },
                { key: "OUT_FOR_DELIVERY", label: "On Way", pct: 85 },
                { key: "DELIVERED", label: "Delivered", pct: 100 },
              ];
              const idx = stages.findIndex((s) => s.key === activeOrder.status);
              const pct = activeOrder.status === "CANCELLED" ? 100 : (idx >= 0 ? stages[idx].pct : 20);
              const isActive = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(activeOrder.status);
              const canCancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(activeOrder.status);
              return (
                <>
                  <div className="lw-head">
                    <span className="lw-live-dot">{isActive ? "LIVE TRACKING" : activeOrder.status}</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button className="btn btn-ghost btn-xs" onClick={() => setWidgetMinimized(true)}>_</button>
                      {!isActive && <button className="btn btn-ghost btn-xs" onClick={() => setWidgetDismissedId(activeOrder.order_id)}>✕</button>}
                    </div>
                  </div>
                  <div className="lw-current"><span>ORDER STATUS</span><strong>{idx >= 0 ? stages[idx].label : activeOrder.status}</strong></div>
                  <div className="lw-order-summary">
                    <strong>Order #{activeOrder.order_id} · {activeOrder.restaurant_name}</strong>
                    <span className="muted small">ETA {activeOrder.eta_mins}m</span>
                  </div>
                  <div className="muted small" style={{ marginTop: 2 }}>
                    {(activeOrder.items || []).map((i) => `${i.quantity}x ${i.dish_name}`).join(", ")} · ₹{activeOrder.total_amount}
                  </div>
                  <div className="lw-progress-track"><div className="lw-progress-fill" style={{ width: `${pct}%` }} /></div>
                  {activeOrder.status === "CANCELLED" ? (
                    <div className="badge badge-nonveg" style={{ marginBottom: 8 }}>Order Cancelled</div>
                  ) : (
                    <div className="lw-steps">
                      {stages.map((s, i) => (
                        <div key={s.key} className={`lw-step ${i === idx ? "current" : i < idx ? "done" : ""}`}>{s.label}</div>
                      ))}
                    </div>
                  )}
                  <div className="lw-actions">
                    <button className="btn btn-soft btn-xs" onClick={() => setView("orders")}>Details</button>
                    {canCancel && (
                      <button
                        className="btn btn-danger btn-xs"
                        onClick={async () => {
                          await apiFetch(`/api/orders/${activeOrder.order_id}/cancel`, token, { method: "POST" });
                          syncOrders(token);
                          showToast(`Order #${activeOrder.order_id} cancelled.`, "success");
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </>
              );
            })()
          )}
        </div>
      )}

      {/* SHARED GROUP ORDER MODAL */}
      {groupData && (
        <div className="modal" role="dialog" aria-modal="true">
          <div className="modal-card card">
            <div className="panel-head">
              <h2>Group Order ({groupData.group_id})</h2>
              <button className="btn btn-ghost btn-xs" onClick={() => { setGroupData(null); setGroupOrderId(""); }}>✕</button>
            </div>
            <p className="muted small">City: {groupData.city} · Share link with friends:</p>
            <div style={{ display: "flex", gap: 6, margin: "6px 0 10px" }}>
              <input
                type="text"
                readOnly
                value={`${window.location.origin}/?group=${groupData.group_id}`}
                style={{ flex: 1, fontSize: 12, padding: "6px 8px", borderRadius: 8, border: "1px solid var(--glacier-200)" }}
              />
              <button
                type="button"
                className="btn btn-soft btn-xs"
                onClick={() => {
                  navigator.clipboard?.writeText(`${window.location.origin}/?group=${groupData.group_id}`);
                  showToast("Group link copied!", "success");
                }}
              >
                Copy
              </button>
            </div>
            <div style={{ margin: "12px 0", maxHeight: 180, overflowY: "auto" }}>
              {!groupData.items?.length ? (
                <div className="empty-state">No items added yet.</div>
              ) : (
                groupData.items.map((it, idx) => (
                  <div key={idx} className="cart-row">
                    <div><strong>{it.quantity}x {it.dish_name}</strong><div className="muted small">Added by {it.added_by} · {it.restaurant_name}</div></div>
                    <strong>₹{it.price * it.quantity}</strong>
                  </div>
                ))
              )}
            </div>
            <form
              className="form-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await fetch(`/api/group-orders/${encodeURIComponent(groupData.group_id)}/add`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ dish_id: groupDishId, quantity: 1, added_by: groupFriendName || "Friend" }),
                  });
                  const d = await res.json();
                  if (!res.ok) throw new Error(d.detail || "Failed to add item");
                  setGroupData(d);
                  showToast("Added to group order!", "success");
                } catch (err) {
                  showToast(err.message, "error");
                }
              }}
            >
              <div className="form-row">
                <label>Your Name <input type="text" value={groupFriendName} onChange={(e) => setGroupFriendName(e.target.value)} required /></label>
                <label>
                  Dish
                  {groupDishes.length > 0 ? (
                    <select value={groupDishId} onChange={(e) => setGroupDishId(e.target.value)}>
                      {groupDishes.slice(0, 20).map((d) => (
                        <option key={d.id} value={d.id}>{d.name} (₹{d.price})</option>
                      ))}
                    </select>
                  ) : (
                    <input type="text" value={groupDishId} onChange={(e) => setGroupDishId(e.target.value.toUpperCase())} placeholder="D0001" required />
                  )}
                </label>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>Add Dish to Group Cart</button>
                {token && groupData.items?.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-soft"
                    onClick={async () => {
                      for (const it of groupData.items) {
                        await addDishToCart(it.dish_id, it.quantity);
                      }
                      setGroupData(null);
                      setView("cart");
                    }}
                  >
                    Import to My Cart
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AUTH MODAL */}
      {authModalOpen && (
        <div className="modal" role="dialog" aria-modal="true">
          <div className="modal-card card">
            <div className="panel-head">
              <h2>Welcome to Twiggy Genie</h2>
              <button className="btn btn-ghost btn-xs" onClick={() => setAuthModalOpen(false)}>✕</button>
            </div>
            <div className="auth-tabs">
              <button className={`tab-btn ${authTab === "login" ? "active" : ""}`} onClick={() => setAuthTab("login")}>Log In</button>
              <button className={`tab-btn ${authTab === "signup" ? "active" : ""}`} onClick={() => setAuthTab("signup")}>Sign Up</button>
            </div>

            {authTab === "login" ? (
              <form
                className="form-stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const d = await apiFetch("/api/auth/login", "", { method: "POST", body: JSON.stringify({ email: loginEmail, password: loginPassword }) });
                    await handleAuthSuccess(d, "Signed in successfully.");
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                }}
              >
                <label>Email <input type="email" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} required /></label>
                <label>Password <input type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} required /></label>
                <button type="submit" className="btn btn-primary">Log In</button>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={async () => {
                    const d = await apiFetch("/api/auth/login", "", { method: "POST", body: JSON.stringify({ email: "demo@twiggy.in", password: "demo1234" }) });
                    await handleAuthSuccess(d, "Signed in as Aarav Sharma (Demo).");
                  }}
                >
                  One-Click Demo User (Aarav · Veg · No Peanut)
                </button>
              </form>
            ) : (
              <form
                className="form-stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const coordinates = signupForm.latitude === "" || signupForm.longitude === ""
                      ? await findDropoffCoordinates("signup")
                      : null;
                    const d = await apiFetch("/api/auth/signup", "", {
                      method: "POST",
                      body: JSON.stringify({
                        ...signupForm,
                        budget: Number(signupForm.budget),
                        allergens: signupForm.allergens.split(",").map((s) => s.trim()).filter(Boolean),
                        latitude: (coordinates?.latitude ?? signupForm.latitude) === "" ? null : Number(coordinates?.latitude ?? signupForm.latitude),
                        longitude: (coordinates?.longitude ?? signupForm.longitude) === "" ? null : Number(coordinates?.longitude ?? signupForm.longitude),
                      }),
                    });
                    await handleAuthSuccess(d, "Account created and signed in!");
                  } catch (err) {
                    showToast(err.message, "error");
                  }
                }}
              >
                <label>Full Name <input type="text" value={signupForm.name} onChange={(e) => setSignupForm({ ...signupForm, name: e.target.value })} required /></label>
                <label>Email <input type="email" value={signupForm.email} onChange={(e) => setSignupForm({ ...signupForm, email: e.target.value })} required /></label>
                <label>Password <input type="password" minLength={12} maxLength={128} value={signupForm.password} onChange={(e) => setSignupForm({ ...signupForm, password: e.target.value })} required /></label>
                <div className="form-row">
                  <label>City
                    <select value={signupForm.city} onChange={(e) => setSignupForm({ ...signupForm, city: e.target.value, latitude: "", longitude: "" })}>
                      {["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"].map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </label>
                  <label>Diet
                    <select value={signupForm.diet} onChange={(e) => setSignupForm({ ...signupForm, diet: e.target.value })}>
                      <option value="veg">Veg</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </label>
                </div>
                <label>Allergens <input type="text" value={signupForm.allergens} onChange={(e) => setSignupForm({ ...signupForm, allergens: e.target.value })} /></label>
                <label>Budget (₹) <input type="number" min="50" value={signupForm.budget} onChange={(e) => setSignupForm({ ...signupForm, budget: e.target.value })} /></label>
                <label>Address <input type="text" value={signupForm.address} onChange={(e) => setSignupForm({ ...signupForm, address: e.target.value })} required /></label>
                <p className="muted">Look up your address to fill the drop-off pin automatically, or leave coordinates blank to estimate from the city center.</p>
                <button type="button" className="btn btn-ghost" disabled={geocodingTarget === "signup"} onClick={() => findDropoffCoordinates("signup")}>
                  {geocodingTarget === "signup" ? "Finding address…" : "Find pin from address"}
                </button>
                <small className="muted">Address lookup uses OpenStreetMap. Enter a full address for the best result.</small>
                <div className="form-row">
                  <label>Drop-off latitude <input type="number" min="-90" max="90" step="any" value={signupForm.latitude ?? ""} onChange={(e) => setSignupForm({ ...signupForm, latitude: e.target.value })} /></label>
                  <label>Drop-off longitude <input type="number" min="-180" max="180" step="any" value={signupForm.longitude ?? ""} onChange={(e) => setSignupForm({ ...signupForm, longitude: e.target.value })} /></label>
                </div>
                <button type="submit" className="btn btn-primary">Create Account</button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
