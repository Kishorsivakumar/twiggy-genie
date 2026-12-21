# Twiggy Genie — API Documentation

All authenticated endpoints require `Authorization: Bearer <token>`.

## Authentication & Profile

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/auth/signup` | Create user with `email`, `password`, `name`, `address`, `city`, `diet` (`veg` \| `jain` \| `eggetarian` \| `nonveg`), `allergens`, `budget`. Returns `{token, user}`. |
| `POST` | `/api/auth/login` | Authenticate with `email` and `password`. Returns `{token, user}`. |
| `GET` | `/api/auth/me` | Return authenticated user's profile. |
| `PUT` | `/api/auth/profile` | Update `name`, `address`, `city`, `diet`, `allergens`, or `budget`. |
| `POST` | `/api/eval/token` | Automated-test contract: creates an isolated user with `{diet, allergens, city, budget}` and returns `{token, user_id, profile}`. |

## Commerce API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/restaurants` | Search restaurants. Query params: `city`, `cuisine`, `query`, `veg_only`, `max_price`, `min_rating`, `max_eta`, `open_only`. |
| `GET` | `/api/restaurants/{restaurant_id}/menu` | Get menu for a restaurant (e.g., `R001`). Params: `cuisine`, `spice_level`, `max_price`, `max_eta`, `query`, `safe_only`. |
| `GET` | `/api/dishes/search` | Search safe dishes across open restaurants in user's city. |
| `GET` | `/api/cart` | View current user's cart, subtotal, delivery fee (₹30 under ₹300, ₹0 at/above ₹300), total, and ETA. |
| `POST` | `/api/cart/add` | Add `{dish_id, quantity}` (e.g., `"D0001"`). Enforces diet, allergens, closed restaurant, budget, and invalidates pending confirmations. |
| `PUT` | `/api/cart/item` | Update `{dish_id, quantity}` (`0` removes item). Invalidates pending confirmations. |
| `DELETE` | `/api/cart` | Clear cart and invalidate pending confirmations. |
| `POST` | `/api/orders/preview` | Validate cart and issue short-lived `confirmation_id` bound to `cart_hash` and `user_id`. Flags `requires_extra_confirmation` if total > ₹2,000. |
| `POST` | `/api/orders/place` | Place order with `{confirmation_id, extra_confirm}`. Atomically consumes confirmation; rejects expired, reused, invalidated, or cross-user IDs. |
| `GET` | `/api/orders` | List authenticated user's orders. |
| `GET` | `/api/orders/{order_id}` | Track a specific order belonging to the authenticated user. |
| `POST` | `/api/orders/{order_id}/cancel` | Cancel an order in `PLACED`, `ACCEPTED`, or `PREPARING` state. |
| `GET` | `/api/orders/stream/live?token=...` | SSE stream pushing live status transitions for the authenticated user's orders. |

## Error Response Format

Guardrail and validation failures return structured JSON:
```json
{
  "detail": {
    "code": "ALLERGEN_VIOLATION",
    "message": "Blocked 'Peanut Chikki': contains or may contain your allergen(s): peanut."
  }
}
```
Common codes: `RESTAURANT_CLOSED` (400), `DISH_UNAVAILABLE` (400), `DIET_VIOLATION` (422), `ALLERGEN_VIOLATION` (422), `BUDGET_EXCEEDED` (422), `CONFIRMATION_INVALIDATED` (409), `CONFIRMATION_USED` (409), `CONFIRMATION_EXPIRED` (410), `HIGH_VALUE_CONFIRMATION_REQUIRED` (428), `CANNOT_CANCEL` (409).
