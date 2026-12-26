# Architecture — Twiggy Genie

## System Overview

```text
+-------------------+       REST / SSE        +-----------------------+
| React 18 + Vite   | <---------------------> |   FastAPI App         |
|  (frontend/src/)  |   (served from dist/)   |   (app/main.py)       |
+-------------------+                         +-----------+-----------+
                                                          |
+-------------------+   Streamable HTTP /mcp              |
| External MCP      | ------------------------> [BearerAuthMCPMiddleware]
| Clients (Cursor,  |                                     |
| Claude, Inspector)|                         +-----------v-----------+
+-------------------+                         |   MCPServer (/mcp)    |
                                              |  (app/mcp_server.py)  |
                                              +-----------+-----------+
                                                          |
+-------------------+                         +-----------v-----------+
| LangGraph Agent   | ---- invoke_mcp_tool -> |   Commerce Service    |
| Gemini Flash-Lite |                         |   (app/commerce.py)   |
|  (app/agent.py)   |                         +-----------+-----------+
+-------------------+                                     |
                                              +-----------v-----------+
                                              | Guardrails & Sanitizer|
                                              |  (app/guardrails.py)  |
                                              +-----------+-----------+
                                                          |
                                              +-----------v-----------+
                                              | SQLite + Order Sim    |
                                              |  (app/models.py)      |
                                              +-----------------------+
```

## Key Design Decisions

### 1. Why `confirmation_id` Lives in Code
Prompt-only confirmation ("always ask the user before ordering") can be bypassed by prompt injections in restaurant descriptions or LLM hallucinations. In Twiggy Genie, `place_order` is gated at the database/service layer (`app/commerce.py`):
- `preview_order` creates an `OrderConfirmation` row with a UUID `confirmation_id`, a 300-second TTL, `cart_hash` (SHA-256 of canonical items + total), `used=False`, `invalidated=False`, and `requires_extra_confirmation = (total_amount > 2000)`.
- Any cart mutation (`add_to_cart`, `update_cart_quantity`, `clear_cart`) invalidates all pending confirmations for that user.
- `place_order` uses an atomic conditional `UPDATE order_confirmations SET used = 1 WHERE ... AND used = 0 AND invalidated = 0` so concurrent requests can never double-consume a confirmation.
- High-value orders (> ₹2,000) require `extra_confirm=True` after a second explicit confirmation.

### 2. Code-Level Guardrails (`app/guardrails.py`)
- **Diet enforcement**: `jain` requires `veg_type == "veg"` AND `jain_friendly == True`; `veg` requires `veg_type == "veg"`; `eggetarian` allows `veg` and `egg`; `nonveg` allows all.
- **Conservative allergen blocking**: Normalizes singular/plural allergens (`peanuts` ↔ `peanut`, `tree_nuts` ↔ `tree_nut`, `eggs` ↔ `egg`) and blocks if dish allergen metadata is `None` or `"unknown"` when the user has allergens.
- **Closed-restaurant & budget checks**: `add_to_cart`, `preview_order`, and `place_order` verify `restaurant.is_open` and `total_amount <= user.budget`.
- **Prompt injection sanitization**: `sanitize_untrusted_text()` strips injection directives from restaurant/dish descriptions before they reach any MCP client or agent context.
- **Delivery ETA**: Haversine distance uses the user's saved delivery latitude/longitude when supplied. City-only eval profiles and legacy profiles fall back to the user's city reference coordinate. Editing address/city without a replacement coordinate pair clears the old pin.

### 3. LangGraph Agent & MCP Tool Layer (`app/agent.py`)
- Uses a `langgraph` `StateGraph` (`agent` ↔ `tools` loop) with `ChatGoogleGenerativeAI(model="gemini-3.5-flash-lite")` bound to all 11 MCP tools, with automatic fallback to a deterministic NLU state machine when no API key is present or an external call fails. The chat SSE route forwards tool events and model token chunks while the turn is running.
- Every commerce action invokes `mcp_server.call_tool(...)` through `invoke_mcp_tool()` with `_redact_sensitive()` applied to traces.

### 4. How Genie Decides to Ask vs. Act
- **Ask**: If the user's message lacks any actionable food constraint (e.g. `"I am hungry"`, `"something nice"`), Genie asks **one concise clarifying question** rather than guessing.
- **Act & Preview**: When constraints are present, Genie searches via `search_restaurants` / `search_dishes`, adds the best safe match via `add_to_cart`, and calls `preview_order` — stopping before `place_order` until the user explicitly confirms (`yes` / `haan` / `confirm`). Unclear replies (`"maybe"`, `"looks good"`, `"hmm"`) never trigger `place_order`.

### 5. Authentication Credential Policy
- New signup passwords are 12–128 characters and are hashed with Argon2id.
- Existing PBKDF2-HMAC-SHA256 hashes remain verifiable during migration and are replaced with Argon2id after the account's next successful login.
- Access JWTs expire after 60 minutes.
- Development may use the local default JWT secret. Production startup (`APP_ENV=production` or `VERCEL_ENV=production`) rejects that default, placeholder secrets, and secrets shorter than 32 bytes. Set a unique random production `SECRET_KEY` through the deployment's secret manager.
- There is no refresh-token endpoint yet, so users must sign in again when the access token expires.
