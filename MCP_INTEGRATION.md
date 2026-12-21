# MCP Integration Guide — Twiggy Genie

- **Endpoint**: `/mcp` (and `/mcp/`, handled directly without 307 redirects via `ExactMCPASGIRoute`)
- **Transport**: Streamable HTTP (`mcp.server.mcpserver.MCPServer` v2)
- **Authentication**: `Authorization: Bearer <jwt-token>` enforced on every HTTP request by `BearerAuthMCPMiddleware` (`contextvars.ContextVar` per-request user isolation). Unauthenticated or invalid tokens return `401`.

## Obtaining a Test Token

```bash
curl -X POST http://127.0.0.1:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

## Tool Schemas & Example Calls

Every tool defines typed Python/Pydantic input parameters (`input_schema`) and a Pydantic `BaseModel` return type (`output_schema`). Guardrail errors return `error: true`, `code`, and `message`.

### 1. `search_restaurants`
- **Input**: `{city?: str, cuisine?: str, query?: str, veg_only?: bool, max_price?: int, min_rating?: float, max_eta?: int, open_only: bool = true}`
- **Output (`SearchRestaurantsOut`)**: `{restaurants: RestaurantSummary[], count: int, error?, code?, message?}`
- **Example**: `{"city": "Bengaluru", "cuisine": "South Indian", "veg_only": true, "max_price": 400}`

### 2. `get_menu`
- **Input**: `{restaurant_id: str, cuisine?: str, spice_level?: str, max_price?: int, max_eta?: int, query?: str}`
- **Output (`GetMenuOut`)**: `{restaurant: RestaurantSummary, dishes: DishSummary[], total_dishes: int, error?, code?, message?}`
- **Example**: `{"restaurant_id": "R001"}`

### 3. `add_to_cart`
- **Input**: `{dish_id: str, quantity: int = 1}`
- **Output (`CartOut`)**: `{items: CartItemOut[], restaurant: CartRestaurantOut, subtotal: int, delivery_fee: int, total_amount: int, eta_mins: int, user_budget: int, exceeds_budget: bool, exceeds_high_value_threshold: bool, error?, code?, message?}`
- **Example**: `{"dish_id": "D0001", "quantity": 1}`

### 4. `view_cart`
- **Input**: `{}`
- **Output (`CartOut`)**: Same as `add_to_cart`.

### 5. `preview_order`
- **Input**: `{}`
- **Output (`PreviewOrderOut`)**: `{confirmation_id: str, expires_at: str, restaurant, items, subtotal, delivery_fee, total_amount, eta_mins, delivery_address, requires_extra_confirmation: bool, error?, code?, message?}`

### 6. `place_order`
- **Input**: `{confirmation_id: str, extra_confirm: bool = false}`
- **Output (`OrderOut`)**: `{order_id: int, status: str, restaurant_name: str, items, total_amount: int, eta_mins: int, delivery_address: str, created_at: str, error?, code?, message?}`
- **Example**: `{"confirmation_id": "conf_f52c92c853b64fda", "extra_confirm": false}`

### 7. `track_order`
- **Input**: `{order_id?: int}`
- **Output (`OrderOut`)**: Latest or specified order owned by the authenticated user.

### 8. `cancel_order`
- **Input**: `{order_id: int}`
- **Output (`CancelOrderOut`)**: `{order_id: int, status: "CANCELLED", message: str, error?, code?}`

*(Additional helpers `search_dishes` and `clear_cart` are also exposed with typed schemas.)*
