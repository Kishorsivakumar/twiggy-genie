# Phase 1 Report — Codebase Audit & Backend Reliability

## 1. Implemented Changes

### Official Competition Dataset Integration (`app/models.py`, `app/seed.py`, `app/database.py`)
- Discovered the official dataset in `twiggy_genie_v1_dataset/` (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`, `40` intents).
- Updated `Restaurant.id`, `Dish.id`, `Dish.restaurant_id`, `CartItem.dish_id`, `CartItem.restaurant_id`, and `Order.restaurant_id` from integer to `String(32)` so exact competition IDs (`R001`, `D0001`) are preserved.
- Updated `app/seed.py` with `validate_official_dataset()` to validate non-empty unique IDs, valid `veg_type` (`veg | egg | nonveg`), valid `spice_level` (`0..5`), positive prices/prep times, valid ratings (`0..5`), and valid `restaurant_id` foreign keys.
- Implemented Haversine-based travel time from restaurant `(lat, lng)` to city center in `app/commerce.py` (`eta_mins = prep_minutes + travel_time_mins`).

### Commerce API & Lifecycle Hardening (`app/commerce.py`, `app/commerce_routes.py`, `app/order_simulator.py`)
- Added `veg_only` and `max_price` filters directly to `commerce.search_restaurants()`, `GET /api/restaurants`, and the `search_restaurants` MCP tool.
- Enforced service-layer quantity bounds (`1..20` per dish) across both REST and MCP.
- Added explicit state-machine transition validation (`VALID_TRANSITIONS` and `can_transition()`) for `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` and `CANCELLED`.
- Verified `order_simulator.py` publishes SSE updates strictly to `order.user_id`.

## 2. Security Fixes

1. **Cart-Snapshot Binding & Confirmation Invalidation (`app/commerce.py`, `app/models.py`)**:
   - Added `cart_hash` (SHA-256 of canonical `(dish_id, quantity, unit_price)` + `total_amount`) and `invalidated` boolean to `OrderConfirmation`.
   - Any cart mutation (`add_to_cart`, `update_cart_quantity`, `clear_cart`) invalidates all pending confirmations for that user.
   - `place_order` verifies `conf.invalidated == False` and `conf.cart_hash == current_cart_hash`, rejecting stale previews with `409 CONFIRMATION_INVALIDATED`.

2. **Atomic Concurrency Guard on `place_order` (`app/commerce.py`)**:
   - Replaced read-then-write confirmation consumption with an atomic conditional `UPDATE order_confirmations SET used = 1 WHERE id = :id AND user_id = :uid AND used = 0 AND invalidated = 0`.
   - Concurrent `place_order` requests with the same `confirmation_id` can no longer double-consume a confirmation.

3. **Conservative Allergen & Diet Guardrails (`app/guardrails.py`)**:
   - Added `normalize_allergen()` so singular/plural variants (`peanuts`/`peanut`, `tree_nuts`/`tree_nut`, `eggs`/`egg`) are treated identically.
   - Missing (`None`) or `"unknown"` allergen metadata on a dish now blocks orders for users with registered allergens.
   - Expanded `INJECTION_PATTERNS` in `sanitize_untrusted_text()`.

4. **Database Pragmas & Safe Schema Upgrades (`app/database.py`)**:
   - Enabled SQLite `PRAGMA foreign_keys=ON` and `PRAGMA busy_timeout=5000`.
   - Added `_run_safe_migrations()` for idempotent column additions and index creation without data loss (plus clean upgrade from legacy pre-v1 integer restaurant IDs to `twiggy_genie_v1_dataset` string IDs).

## 3. Tests Executed & Actual Results

Executed command:
```powershell
.\.venv\Scripts\python.exe -m pytest -v
```
Result: **12 passed in 9.23s** (0 failures, 0 skipped):
- `test_official_dataset_loaded_with_exact_ids` — PASSED
- `test_auth_signup_login_profile_and_token_expiration` — PASSED
- `test_cross_user_isolation` — PASSED
- `test_all_dietary_restrictions` — PASSED
- `test_allergen_blocking_and_conservative_missing_metadata` — PASSED
- `test_closed_restaurant_and_budget_enforcement` — PASSED
- `test_cart_modification_invalidates_confirmation_and_expiration` — PASSED
- `test_concurrent_order_placement_prevents_double_use` — PASSED
- `test_high_value_above_2000_requires_extra_confirm` — PASSED
- `test_order_lifecycle_and_cancellation_rules` — PASSED
- `test_restaurant_search_filters_and_sanitizer` — PASSED
- `test_mcp_endpoint_requires_bearer_token` — PASSED

## 4. Remaining Issues / Next-Phase Notes

- `evals/run_evals.py` and `app/agent.py` should be aligned with `twiggy_genie_v1_dataset/intents.json` (which uses `R001`/`D0001` IDs and `spice_level` 0–5) in Phase 2 (Agent & Evals).
- `pytest-asyncio` emits a deprecation notice because `asyncio_default_fixture_loop_scope` is not set in `pyproject.toml`/`pytest.ini`.
- User delivery distance currently uses city-center coordinates as the user's reference point; geocoding arbitrary street addresses is out of scope for Phase 1.
