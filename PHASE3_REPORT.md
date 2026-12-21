# Phase 3 Report — Intelligent AI Agent & Guardrails

## 1. Implemented Changes

### Structured Agent Workflow (`app/agent.py`)
- All commerce actions route exclusively through `invoke_mcp_tool()` -> `mcp_server.call_tool(...)`, using the exact same MCP tools exposed to external clients (`search_restaurants`, `get_menu`, `search_dishes`, `add_to_cart`, `view_cart`, `clear_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`).
- Added `AgentSession.constraints` and `last_restaurant_id` to preserve multi-turn constraints (`cuisine`, `spice_level`, `max_price`, `max_eta`, `min_rating`, `keep_same_restaurant`).
- Added `_redact_sensitive()` on all tool call arguments and results so tokens, passwords, and secrets are never leaked in traces.
- Added `type: "understood"` SSE event to `stream_genie_turn()` showing extracted intent/filters and execution mode (`llm` vs `deterministic_fallback`).

### NLU, Hinglish, Clarifications & Confirmation Safety
- Added support for `"Remove the first item"`, `"Actually, keep the same restaurant"`, `"Show me my previous order"`, `"Isko two quantity kar do"`, `"Kuch spicy veg suggest karo"`, `"Budget 300 ke andar hona chahiye"`, and `"Order track karo"`.
- Added `_is_unclear_confirmation()` so ambiguous replies (`"maybe"`, `"looks good"`, `"hmm"`, `"ok"`, `"sure"`) **never** place an order and instead ask for explicit `"yes"` / `"haan"`.
- Added explicit `D\d{4}` / `R\d{3}` handling and fixed `"without peanuts"` / `"no peanuts"` so allergen exclusions do not trigger false-positive peanut-dish traps.
- Added prompt-injection & credential-exfiltration refusal for malicious user prompts, backed by code-level guardrails in `app/guardrails.py` and `app/commerce.py`.

## 2. Tests Executed & Actual Results

Executed command:
```powershell
.\.venv\Scripts\python.exe -m pytest -v
```
Result: **43 passed in 11.05s** (0 failures, 0 skipped):
- `tests/test_agent_phase3.py`: **28 passed** (25 diverse NL/Hinglish/trap/clarification requests + unclear confirmation gate + multi-turn edits/Hinglish/preference memory + > ₹2,000 double confirmation & streaming SSE trace without secret leak).
- `tests/test_mcp_server.py`: **3 passed** (MCP auth rejection, discovery/schemas/lifecycle, concurrent sessions & high-value guardrail).
- `tests/test_twiggy.py`: **12 passed** (dataset IDs, auth/JWT expiration, cross-user isolation, all diets, allergen/missing-metadata blocking, closed restaurants, budget, confirmation invalidation/expiration, concurrent race, > ₹2,000, lifecycle/cancellation, search filters/sanitizer, `/mcp` auth).

## 3. Known Limitations

- **LLM vs. Deterministic Fallback**: No `OPENAI_API_KEY`, `GEMINI_API_KEY`, or `GROQ_API_KEY` is configured in the local environment, so all 43 tests executed against the deterministic NLU fallback engine (`mode: "deterministic_fallback"`). The OpenAI-compatible tool-calling loop in `_run_llm_turn()` is implemented for when a key is supplied, and was not live-tested against an external LLM API in this phase.
- **UI**: Frontend streaming display for the new `"understood"` SSE event and saved preference management UI will be addressed in the Web UI phase.
