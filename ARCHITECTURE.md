# Architecture

## Components

The Express process serves the commerce API, the Streamable HTTP MCP endpoint and the Genie web app. SQLite stores users, sessions, restaurants, dishes, carts, confirmation records, orders and chat state. The database uses foreign keys and WAL. A persistent volume retains data across container restarts.

The web agent connects to the same /mcp endpoint through the official MCP client SDK. The deterministic interpreter handles common ordering language and edits without an API key. An optional OpenAI-compatible tool-calling model extracts structured intent. Model output is validated and explicit constraints parsed from the user message take precedence. The model never receives restaurant descriptions or authority to place an order.

## Trust boundaries

Bearer tokens are random 256-bit secrets. Only their SHA-256 hashes are stored. Passwords use salted scrypt. Browser sessions use HttpOnly SameSite=Strict cookies. MCP requires a bearer token on every request. Every cart, confirmation and order query is scoped to the authenticated user.

Restaurant descriptions are untrusted strings. They are returned as data and never interpreted as instructions. The web agent selects dishes using structured fields. Diet and allergen checks run again at cart mutation, preview and placement. Unknown allergens are rejected at profile creation. A cart contains items from one restaurant.

## Confirmation

Preview creates a random, five-minute, single-use confirmation tied to the user and a digest of cart version, contents, prices and profile. Placement checks the digest and consumes the confirmation in one transaction. Any cart or profile change invalidates the preview. Totals above ₹2,000 require an additional acknowledgement. Genie only calls placement after an affirmative reply to a preview, and asks twice for a high total.

A remote MCP client must show the preview and obtain consent. The server can validate the confirmation and high-budget acknowledgement, but cannot independently verify a human interaction in a third-party client.

## Ordering and tracking

ETA combines dish preparation time with travel time derived from the distance between the profile coordinates and restaurant. The simulator derives status from elapsed time since placement. Cancellation is allowed before preparation begins. Server-sent events expose status changes to the browser.

## Deployment boundaries

This single-process implementation targets a small demonstration. SQLite and in-memory request locks are intended for one instance. A production deployment should use a shared transactional database, distributed rate limiting, HTTPS, managed secrets and a real location service. The public evaluation-token endpoint is intentionally unauthenticated for the test contract and should be disabled in a real service.

## Evaluation lesson

The initial evaluation could not preview chicken biryani for cases 15 and 29 because those cities had no matching dish. Genie now offers available alternatives and waits for an explicit selection. The evaluation records when a simulated user chooses an alternative.
