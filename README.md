# Twiggy Genie — AI Food Ordering over MCP

Twiggy Genie is a full-stack food delivery platform exposing:
1. **Twiggy Commerce API** (`FastAPI` + `SQLAlchemy Async` + `SQLite`): 120 restaurants across 6 Indian cities, 3,000 dishes, per-user auth/profiles, ETA calculation (`prep_time + distance_km * 3`), and a live background order-status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
2. **Twiggy MCP Server** (`/mcp`, Streamable HTTP via official `mcp` Python SDK): per-user Bearer token authentication, typed tool schemas, and code-level safety guardrails.
3. **Genie Web App** (`/`): streaming SSE chat with visible tool-call traces, live cart panel, live SSE order tracker, voice input (Web Speech API), Hinglish support, and shared group-order links.

---

## Quick Start

```bash
python -m venv .venv
# Windows:
.\.venv\Scripts\activate
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
python scripts/generate_dataset.py
uvicorn app.main:app --reload --port 8000
```

Open `http://localhost:8000` and click **Demo Login (Aarav · Veg · No Peanuts)**.

Optional LLM mode: copy `.env.example` to `.env` and set `OPENAI_API_KEY` or `GROQ_API_KEY`. When unset, Genie runs its deterministic NLU + multi-turn state machine over the exact same MCP tools.

---

## Getting a Test Token (Automated Eval & MCP Contract)

Create an isolated user profile and receive a Bearer token usable for both REST (`/api/*`) and MCP (`/mcp`):

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanuts"],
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

### Connecting Claude Desktop / Cursor / MCP Inspector
- **Transport**: Streamable HTTP
- **URL**: `http://localhost:8000/mcp/`
- **Header**: `Authorization: Bearer <token>`

Exposed MCP tools:
- `search_restaurants`
- `get_menu`
- `search_dishes`
- `add_to_cart`
- `view_cart`
- `clear_cart`
- `preview_order` (returns short-lived `confirmation_id`)
- `place_order` (requires valid, unexpired `confirmation_id`; orders > ₹2,000 require `extra_confirm=true`)
- `track_order`
- `cancel_order`

---

## Tests & Evaluation Results

Run unit & integration tests:
```bash
pytest -v
```
Observed result: **7/7 tests passed**.

Run the 40-intent end-to-end evaluation suite (`evals/run_evals.py`):
```bash
python evals/run_evals.py
```

| Metric | Value |
| --- | --- |
| Sample Intents Run | 40 / 40 |
| Task Success Rate | **100.0%** (40/40) |
| Constraint Violations | **0** |
| Avg Tool Calls / Intent | **4.03** |
| Avg Latency | **200.8 ms** |
| Avg Cost (deterministic / LLM) | \$0.00000 (~\$0.0005 with LLM) |

Results are saved to `evals/results.json`.
