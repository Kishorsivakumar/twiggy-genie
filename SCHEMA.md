# Twiggy Genie — Database Schema Documentation

Engine: SQLite via `sqlalchemy.ext.asyncio` (`aiosqlite`) with `PRAGMA foreign_keys=ON` and `PRAGMA busy_timeout=5000`.

## Tables

### `users`
- `id` (`INTEGER`, PK)
- `email` (`VARCHAR(255)`, unique, indexed)
- `password_hash` (`VARCHAR(255)`) — Argon2id for new passwords; legacy PBKDF2-HMAC-SHA256 (`salt$hex`) hashes are upgraded on successful login
- `name` (`VARCHAR(120)`), `address` (`VARCHAR(300)`), `city` (`VARCHAR(80)`)
- `latitude` / `longitude` (`FLOAT`, nullable) — optional delivery drop-off pin; when absent ETA uses the profile city's reference coordinate
- `diet` (`VARCHAR(32)`) — `veg` | `jain` | `eggetarian` | `nonveg`
- `allergens` (`JSON`) — normalized list of allergen strings
- `budget` (`INTEGER`, default `500`)
- `created_at` (`DATETIME`)

### `restaurants`
- `id` (`VARCHAR(32)`, PK) — `R001`..`R120`
- `name` (`VARCHAR(200)`, indexed), `city` (`VARCHAR(80)`, indexed), `cuisine` (`VARCHAR(80)`, indexed)
- `description` (`TEXT`) — sanitized before returning to clients/LLM
- `lat` (`FLOAT`), `lng` (`FLOAT`), `rating` (`FLOAT`), `open_hours` (`VARCHAR(64)`), `is_open` (`BOOLEAN`), `price_band` (`INTEGER`)

### `dishes`
- `id` (`VARCHAR(32)`, PK) — `D0001`..`D3000`
- `restaurant_id` (`VARCHAR(32)`, FK -> `restaurants.id`, indexed)
- `name` (`VARCHAR(200)`, indexed)
- `veg_type` (`VARCHAR(32)`, indexed) — `veg` | `egg` | `nonveg`
- `jain_friendly` (`BOOLEAN`, indexed)
- `spice_level` (`INTEGER`) — `0`..`5`
- `allergens` (`JSON`)
- `price` (`INTEGER`, indexed), `prep_minutes` (`INTEGER`), `rating` (`FLOAT`), `is_available` (`BOOLEAN`)

### `cart_items`
- `id` (`INTEGER`, PK)
- `user_id` (`INTEGER`, FK -> `users.id`, indexed)
- `dish_id` (`VARCHAR(32)`, FK -> `dishes.id`)
- `restaurant_id` (`VARCHAR(32)`, FK -> `restaurants.id`)
- `quantity` (`INTEGER`), `created_at` (`DATETIME`)
- Index: `ix_cart_items_user_dish (user_id, dish_id)`

### `order_confirmations`
- `id` (`VARCHAR(64)`, PK) — `conf_<hex>`
- `user_id` (`INTEGER`, FK -> `users.id`, indexed)
- `total_amount` (`INTEGER`), `cart_snapshot` (`JSON`), `cart_hash` (`VARCHAR(64)`)
- `requires_extra_confirmation` (`BOOLEAN`), `extra_confirmed` (`BOOLEAN`)
- `expires_at` (`DATETIME`), `used` (`BOOLEAN`), `invalidated` (`BOOLEAN`), `created_at` (`DATETIME`)
- Index: `ix_order_confirmations_user_used (user_id, used)`

### `orders`
- `id` (`INTEGER`, PK)
- `user_id` (`INTEGER`, FK -> `users.id`, indexed)
- `restaurant_id` (`VARCHAR(32)`, FK -> `restaurants.id`), `restaurant_name` (`VARCHAR(200)`)
- `items` (`JSON`), `total_amount` (`INTEGER`)
- `status` (`VARCHAR(32)`, indexed) — `PLACED` | `ACCEPTED` | `PREPARING` | `OUT_FOR_DELIVERY` | `DELIVERED` | `CANCELLED`
- `eta_mins` (`INTEGER`), `delivery_address` (`VARCHAR(300)`), `created_at` (`DATETIME`), `updated_at` (`DATETIME`)
- Index: `ix_orders_user_status (user_id, status)`

### `group_orders`
- `id` (`VARCHAR(32)`, PK), `creator_user_id` (`INTEGER`, FK -> `users.id`), `city` (`VARCHAR(80)`), `items` (`JSON`), `created_at` (`DATETIME`)
