# Phase 2 Report — Production-Ready MCP Server

## 1. Implemented Changes

1. **Typed Input & Output Schemas (`app/mcp_server.py`)**:
   - Added Pydantic `BaseModel` output schemas (`SearchRestaurantsOut`, `GetMenuOut`, `SearchDishesOut`, `CartOut`, `PreviewOrderOut`, `OrderOut`, `CancelOrderOut`) for all 10 MCP tools so `tools/list` exposes both `input_schema` and `output_schema`.
   - Standardized structured error fields (`error`, `code`, `message`) via `MCPToolBaseOut`.

2. **Redirect-Free `/mcp` Routing (`app/main.py`, `app/mcp_server.py`)**:
   - Replaced `app.mount("/mcp", ...)` (which returned `307 Temporary Redirect` on `POST /mcp`) with `ExactMCPASGIRoute`, routing both `/mcp` and `/mcp/` directly to `BearerAuthMCPMiddleware` -> `MCPServer.streamable_http_app()` without redirects.

3. **Per-User Authentication & Concurrent Session Isolation**:
   - Verified `BearerAuthMCPMiddleware` resolves `Authorization: Bearer <token>` on every HTTP request and binds `user_id` via `contextvars.ContextVar` (no shared mutable global user state).
   - Verified concurrent `ClientSession`s for distinct users remain strictly isolated.

## 2. External MCP Client Interoperability Verification

Verified live against `uvicorn app.main:app --host 127.0.0.1 --port 8000` using `mcp.client.streamable_http.streamable_http_client` + `mcp.ClientSession`:
- `initialize()` -> `Twiggy Genie MCP`
- `list_tools()` -> all 10 tools discovered with `output_schema` present on every tool
- End-to-end tool execution: `search_restaurants` -> `get_menu("R001")` -> `add_to_cart("D0001", 1)` -> `view_cart()` -> `preview_order()` -> `place_order(confirmation_id)` -> `track_order(order_id)` -> `cancel_order(order_id)` -> `CANCELLED`.

## 3. Automated Test Results

Executed:
```powershell
.\.venv\Scripts\python.exe -m pytest -v
```
Result: **15 passed in 6.88s** (`tests/test_mcp_server.py` + `tests/test_twiggy.py`):
- `test_mcp_auth_rejection` — PASSED
- `test_mcp_discovery_schemas_and_full_order_lifecycle` — PASSED
- `test_mcp_concurrent_sessions_and_high_value_guardrail` — PASSED
- All 12 Phase 1 backend/guardrail/security tests — PASSED

## 4. Unresolved Issues

- `MCPServer.session_manager.run()` in `mcp` 2.4.0 can only be entered once per `MCPServer` instance; tests share a session-scoped `TestClient` fixture (`tests/conftest.py`) to reflect single-process server lifecycle.
- `evals/run_evals.py` alignment with `twiggy_genie_v1_dataset/intents.json` remains scheduled for the Agent/Evals phase.
