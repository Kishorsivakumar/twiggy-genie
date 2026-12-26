# Twiggy Genie — AI Food Ordering over MCP

## What Is Twiggy Genie?
**Twiggy Genie** is an AI-native food delivery platform built for the **India AI Open (2026)** challenge. It combines:
1. **Twiggy Commerce Backend** (`FastAPI` + `SQLAlchemy Async` + `SQLite`): 120 restaurants (`R001`–`R120`) across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune) and 3,000 dishes (`D0001`–`D3000`), with per-user authentication, Haversine ETA calculation, and a real-time background order simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
2. **Twiggy MCP Server** (`/mcp`, Streamable HTTP via official `mcp` Python SDK v2): exposes typed commerce tools with per-user Bearer authentication so external AI assistants (Claude Desktop, Cursor, MCP Inspector) can search, build carts, preview, and place orders safely.
3. **Genie Web App** (`React 18 + Vite` with Glacier Blue glassmorphic UI): a full food-ordering storefront (Discover, Restaurants, Restaurant Detail, 3-column Genie AI Chat, Cart & Checkout, My Orders, My Profile) plus an automatic floating **Live Order Tracker Widget** powered by Server-Sent Events (SSE).

---

## Why Was It Built?
In modern AI ecosystems, users expect to order food naturally—for example:
> *"Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian"*

Relying solely on LLM prompts for safety fails against prompt injections, allergen traps, closed restaurants, or accidental checkouts. Twiggy Genie was built to demonstrate **code-enforced AI safety**:
- **Guardrails live in backend code**, not just system prompts (dietary rules for `veg`, `jain`, `eggetarian`, `nonveg`; conservative allergen blocking; closed-restaurant blocking; budget enforcement; and prompt-injection sanitization on restaurant/dish descriptions).
- **Transaction security**: `place_order` cannot execute without an unexpired, unused, cart-hash-bound `confirmation_id` from `preview_order`, and orders above ₹2,000 require a second explicit confirmation.

---

## What Is Its Use?
- **For End Users**: Browse restaurants or chat with Genie in English or Hinglish (`"Kuch spicy veg suggest karo"`), make multi-turn edits (`"Make it two"`, `"Swap for something less spicy"`), confirm orders safely, and track deliveries automatically in real time.
- **For External AI Assistants & Developers**: Connect any MCP-compatible client to `http://127.0.0.1:8000/mcp` using a per-user Bearer token to discover and invoke all 10 typed ordering tools.
- **For Automated Evaluation**: Provision isolated test users on demand via `POST /api/eval/token` and verify guardrail compliance across all 6 cities.

---

## Tech Stack
- **Frontend**: React 18 + Vite (`frontend/`) built to `static/dist/`
- **Backend**: Python + FastAPI (`app/`)
- **Agent**: LangGraph `StateGraph` + Gemini (`gemini-3.5-flash-lite`) with deterministic NLU fallback (`app/agent.py`)
- **MCP Server**: Official MCP Python SDK v2 (`MCPServer`, Streamable HTTP at `/mcp`)
- **Database**: SQLite via SQLAlchemy Async (`aiosqlite`) — ready for PostgreSQL (`asyncpg`) via `DATABASE_URL`

## Authentication Security
- New passwords require 12–128 characters and use Argon2id. Existing PBKDF2 password hashes are upgraded to Argon2id after a successful login.
- Access tokens expire after 60 minutes. Production startup requires a unique random `SECRET_KEY` of at least 32 bytes; the development default is rejected when `APP_ENV=production` or `VERCEL_ENV=production`.
- The application does not yet issue refresh tokens, so users sign in again after the access token expires.

## Delivery Location and ETA
Users can save the latitude/longitude for their delivery drop-off pin in signup or profile settings. If coordinates are blank, saving the form automatically performs a one-time lookup with OpenStreetMap Nominatim; users can also request a lookup with **Find pin from address**. It does not search while the user types. Restaurant and dish ETAs use Haversine distance from that point. If no pin is supplied or lookup fails, the API uses a reference coordinate for the user's city, which preserves the city-only evaluation-token contract. The entered address is sent to OpenStreetMap for the lookup.

---

## How to Run — Complete Step-by-Step Guide

### Prerequisites
- **Python 3.11+** (tested on Python 3.14)
- **Node.js 18+ & npm** (optional — only needed if modifying `frontend/`, since the built bundle is already included in `static/dist/`)
- **Git**

### Step 1: Clone the Repository
```bash
git clone https://github.com/Kishorsivakumar/twiggy-genie.git
cd twiggy-genie
```

### Step 2: Create Virtual Environment & Install Backend Dependencies
```bash
python -m venv .venv

# Windows (PowerShell):
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
```

### Step 3: Configure Environment Variables (Optional LLM Key)
Copy `.env.example` to `.env`:
```bash
cp .env.example .env   # Windows PowerShell: Copy-Item .env.example .env
```
To enable **LangGraph + Gemini Flash-Lite**, set your key in `.env`:
```env
GEMINI_API_KEY=your-gemini-api-key
LLM_PROVIDER=gemini
LLM_MODEL=gemini-3.5-flash-lite
```
*(If `GEMINI_API_KEY` is left empty, Genie automatically runs its deterministic NLU fallback over the exact same MCP tools.)*

### Step 4: Build the React Frontend (Optional)
The prebuilt React bundle is already in `static/dist/`. If you edit `frontend/src/*`, rebuild it with:
```bash
cd frontend
npm install
npm run build
cd ..
```

### Step 5: Start the Twiggy Genie Server
```bash
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
On startup, FastAPI automatically initializes `twiggy.db`, seeds the official dataset (`twiggy_genie_v1_dataset/`), starts the background order simulator, and mounts the Streamable HTTP MCP server at `/mcp`.

Open your browser at **http://127.0.0.1:8000** and click **Sign In → One-Click Demo User (Aarav · Veg · No Peanut)** (or create your own account via **Sign Up**).

### Step 6: Run the Automated Test Suite & M6 Evals
```bash
pytest -v
python evals/run_evals.py
```
Runs all **46 tests** across backend reliability/security (`tests/test_twiggy.py`), Streamable HTTP MCP (`tests/test_mcp_server.py`), and Genie agent intelligence (`tests/test_agent_phase3.py`), plus all **40 official intents** in `twiggy_genie_v1_dataset/intents.json`.

#### M6 Evaluation Results (`twiggy_genie_v1_dataset/intents.json`)

| Metric | Observed Result |
| --- | --- |
| Intents Evaluated | **40 / 40** |
| Task Success Rate | **100.0%** (40/40) with the stricter outcome checks in `evals/run_evals.py` |
| Constraint Violations | **0** |
| Avg Tool Calls / Intent | **3.08** |
| Avg Latency | **275.6 ms** |
| Avg Cost | \$0.00000 (deterministic fallback) / ~\$0.0001 (Gemini Flash-Lite) |

---

## Good-to-Have & Bonus Features Implemented
- **G1 Streaming & Readable Tool Activity**: SSE streaming chat (`/api/chat/stream`) with concise 1-line readable tool activity summaries.
- **G2 Preference Memory**: Remembers and surfaces past orders (`"Show me my previous order"` / `"your usual"`).
- **G3 Live Order Tracking in Chat & Floating Widget**: Real-time SSE updates (`/api/orders/stream/live`) push directly into Genie Chat, **My Orders**, and the automatic floating **Live Order Tracker Widget**.
- **Bonus — Voice Ordering (Speech In & Out)**: Web Speech API voice input (`Voice`) + spoken TTS replies (`Voice Out` toggle).
- **Bonus — Hinglish**: Native understanding of Hinglish queries (`"Kuch spicy veg suggest karo"`, `"Budget 300 ke andar"`, `"Isko two quantity kar do"`, `"Order track karo"`).
- **Bonus — Group Orders via Shared Link**: Create a shared group-order link (`/?group=grp_...`) where friends can view the shared cart and add dishes.
- **Bonus — Time-of-Day & Weather Suggestions**: Live Open-Meteo weather + time-of-day food recommendations on Discover.

---

## Connecting External MCP Clients & Getting a Test Token

### Obtain a Per-User Bearer Token (`POST /api/eval/token`)
```bash
curl -X POST http://127.0.0.1:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```
Returns `{"token": "<jwt-bearer-token>", "user_id": ..., "profile": {...}}`.

### MCP Inspector / Cursor / Claude Desktop Configuration
- **Transport**: Streamable HTTP
- **URL**: `http://127.0.0.1:8000/mcp`
- **Header**: `Authorization: Bearer <your-token>`

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:8000/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

### Exposed MCP Tools
`search_restaurants`, `get_menu`, `search_dishes`, `add_to_cart`, `update_cart_quantity`, `view_cart`, `clear_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Quantity edits set an absolute item quantity; swaps replace only the selected item and preserve the rest of the cart. `/api/chat/stream` forwards provider token chunks and MCP tool events while the turn is executing.

See [MCP_INTEGRATION.md](file:///c:/Users/DELL/Downloads/AI-Open/MCP_INTEGRATION.md), [API_DOCS.md](file:///c:/Users/DELL/Downloads/AI-Open/API_DOCS.md), and [SCHEMA_DOCS.md](file:///c:/Users/DELL/Downloads/AI-Open/SCHEMA_DOCS.md) for full details.
