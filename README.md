# Twiggy Genie — AI Food Ordering over MCP

Twiggy Genie is a full-stack food delivery platform exposing:
1. **Twiggy Commerce API** (`FastAPI` + `SQLAlchemy Async` + `SQLite`): seeded from `twiggy_genie_v1_dataset/` (120 restaurants `R001`–`R120`, 3,000 dishes `D0001`–`D3000`), per-user auth/profiles, Haversine ETA calculation, and a live background order-status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
2. **Twiggy MCP Server** (`/mcp`, Streamable HTTP via official `mcp` Python SDK v2 `MCPServer`): per-user Bearer token authentication, typed Pydantic input/output schemas, and code-level safety guardrails.
3. **Genie Web App** (`/`): streaming SSE chat with visible tool-call traces, live cart panel, and live SSE order tracker.

---

## Quick Start

```bash
python -m venv .venv
# Windows:
.\.venv\Scripts\activate
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Open `http://localhost:8000` and click **Demo Login**.

---

## MCP Server Setup & Test Token

### 1. Obtain a Bearer Token (`POST /api/eval/token`)
Each call creates an isolated user with the requested profile and returns a JWT bearer token:

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:
```json
{
  "token": "<jwt-bearer-token>",
  "user_id": 2,
  "profile": { ... }
}
```

### 2. Connect with MCP Inspector
1. Start the server: `uvicorn app.main:app --host 127.0.0.1 --port 8000`
2. Launch MCP Inspector: `npx @modelcontextprotocol/inspector`
3. Select **Transport Type**: `Streamable HTTP`
4. **URL**: `http://127.0.0.1:8000/mcp` (both `/mcp` and `/mcp/` work without redirects)
5. Under **Authentication / Headers**, add:
   `Authorization: Bearer <your-token>`
6. Click **Connect** -> **List Tools** -> invoke `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, `place_order`, etc.

### 3. External Client Configuration (Cursor / Claude Desktop)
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

---

## MCP Tools & Confirmation Security Flow

| Tool | Purpose |
| --- | --- |
| `search_restaurants` | Filter open restaurants by `city`, `cuisine`, `query`, `veg_only`, `max_price`, `min_rating`, `max_eta`. |
| `get_menu` | Retrieve restaurant menu (`R001`–`R120`) safely filtered for user's diet & allergens, with spice, price, and ETA. |
| `search_dishes` | Search safe dishes across open restaurants in a city. |
| `add_to_cart` | Add dish (`D0001`–`D3000`) & quantity (`1..20`); enforces diet, allergen, availability, budget, and single-restaurant rules. |
| `view_cart` | Return current user's cart items, subtotal, delivery fee, total, and ETA. |
| `clear_cart` | Clear cart and invalidate any pending confirmation IDs. |
| `preview_order` | Validate cart and generate a short-lived `confirmation_id` bound to `user_id` and `cart_hash`. |
| `place_order` | Atomically consume `confirmation_id` (`extra_confirm=true` required above ₹2,000). Rejects expired/reused/invalidated IDs. |
| `track_order` | Track order status (`PLACED` -> `DELIVERED`) with ownership enforcement. |
| `cancel_order` | Cancel an active order before `OUT_FOR_DELIVERY` with ownership enforcement. |

See [MCP_INTEGRATION.md](file:///c:/Users/DELL/Downloads/AI-Open/MCP_INTEGRATION.md) for full schemas and example calls.

---

## Tests

```bash
pytest -v
```
Observed result: **15/15 tests passed** (`tests/test_twiggy.py` + `tests/test_mcp_server.py`).
