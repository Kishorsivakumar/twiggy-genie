# Architecture — Twiggy Genie

## System Overview

```text
+-------------------+       REST / SSE        +-----------------------+
|   Genie Web UI    | <---------------------> |   FastAPI App         |
|  (static/app.js)  |                         |   (app/main.py)       |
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
|   Genie Agent     | ---- invoke_mcp_tool -> |   Commerce Service    |
|  (app/agent.py)   |                         |   (app/commerce.py)   |
+-------------------+                         +-----------+-----------+
                                                          |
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
- `preview_order` creates an `OrderConfirmation` row with a UUID `confirmation_id`, a 300-second TTL, `used=False`, and `requires_extra_confirmation = (total_amount > 2000)`.
- `place_order` rejects any call without a matching, unexpired, unused `confirmation_id` belonging to the authenticated `user_id`.
- High-value orders (> ₹2,000) additionally require `extra_confirm=True` after a second user confirmation.

### 2. Code-Level Guardrails (`app/guardrails.py`)
- **Diet enforcement**: `jain` requires `diet_type == "veg"` AND `jain_friendly == True`; `veg` requires `diet_type == "veg"`; `eggetarian` allows `veg` and `eggetarian`; `nonveg` allows all.
- **Allergen blocking**: `add_to_cart` and `preview_order` reject any dish whose `allergens` intersect `user.allergens`.
- **Closed-restaurant & budget checks**: `add_to_cart`, `preview_order`, and `place_order` verify `restaurant.is_open` and `total_amount <= user.budget`.
- **Prompt injection sanitization**: `sanitize_untrusted_text()` strips injection directives from restaurant/dish descriptions before they reach any MCP client or agent context.

### 3. How Genie Decides to Ask vs. Act
- **Ask**: If the user's message lacks any actionable food constraint (no cuisine, dish keyword, spice level, budget, ETA, or rating), Genie asks **one clarifying question** rather than guessing.
- **Act & Preview**: When constraints are present, Genie searches via `search_restaurants` / `search_dishes`, adds the best safe match via `add_to_cart`, and calls `preview_order` — stopping before `place_order` until the user explicitly confirms (`yes` / `haan` / `confirm`).

### 4. Eval Failure Caught & Fixed
During our initial 40-intent eval run, intent `#19` (`"Get me something quick under 25 minutes"`) failed because `_extract_budget()` matched `"under 25"` as `max_price = 25` (₹25), returning zero dishes. Adding a negative lookahead `(?!\s*(?:min|mins|minutes)\b)` to `_extract_budget()` and expanding dish/trap keyword matching brought the eval score from 34/40 (85.0%) to **40/40 (100.0%)** with **0 constraint violations**.
