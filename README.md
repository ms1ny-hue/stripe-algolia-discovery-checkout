# Stripe + Algolia Discovery Checkout

An independent, runnable application starter for searchable services, rentals, courses and experiences. **Search is not inventory.** Algolia finds items; the server determines their authoritative price and availability before creating a Stripe sandbox Checkout Session. Signed Stripe events update the order state.

![Discovery catalog preview](docs/preview.png)

## Prerequisites

- Node.js 22.13 or newer and npm. The pinned Algolia JavaScript SDK is 5.68.0; Stripe SDK is 23.4.0.
- The offline demonstration needs no provider accounts or API keys. Optional provider modes require your own authorized Algolia demo index and Stripe sandbox.
- Source is available under the [MIT license](LICENSE).

## Run without accounts

[Open the hosted no-credential demo](https://ms1ny-hue.github.io/stripe-algolia-discovery-checkout/). This static version never contacts Stripe or Algolia.

Requires Node.js 22.13 or newer (built-in SQLite). Clone this repository, then:

```sh
npm ci
npm test
npm start
```

Open http://127.0.0.1:8080. Filter by location, sector, price and availability, choose an offer and quantity, and preview checkout. No payment or external search occurs in default mode. The same front end can be served as static assets; append `?offline=1` to the URL to disable server and provider requests completely.

The 16 invented offers cover equipment rentals, workshops, local experiences and professional services. All prices use USD regardless of location. They are not real inventory or market prices. A reservation in the demo represents a unit/seat, not a dated booking or real service commitment.

## Architecture

```text
Browser -> GET /api/search -> Algolia search OR local fixtures
                             -> authoritative catalog + SQLite capacity
Browser -> POST /api/checkout { item, qty }
        -> reserve transaction -> server price -> Stripe Checkout (sandbox)
Stripe  -> POST /api/webhook (raw body + signed verification)
        -> match session/order/amount/currency -> idempotent order update
```

The Algolia index is a disposable discovery view, not a source of truth. `createSearch` only asks for record IDs and rehydrates from the server catalog. A request containing a client-supplied price is rejected. Inventory is computed from pending and paid reservations in a transaction. A duplicate verified event never updates a paid order twice. No browser code receives an Algolia key or Stripe secret. Only test-prefixed Stripe secret/restricted keys are accepted.

## Optional: connect Algolia

Use an account and dedicated demo index you are authorized to operate. Review your plan and any usage charges yourself. The server uses a search-only, index-restricted key. An indexing key is only needed temporarily to seed: grant `addObject`, `editSettings` and `search` only as appropriate. Use a custom restricted key rather than the default Admin API key. Never expose the indexing key to the application runtime or browser. The seed script enforces a `demo_` prefix and explicit confirmation flag; it updates records, does not replace/delete an entire index.

```sh
# Set these values securely in your shell; do not copy secret values into a repo.
# ALGOLIA_APP_ID, ALGOLIA_INDEX, ALGOLIA_INDEX_KEY
CONFIRM_SYNTHETIC_INDEX=yes npm run seed:algolia
# Remove the indexing key from your app environment after seeding.
# ALGOLIA_APP_ID, ALGOLIA_INDEX, ALGOLIA_SEARCH_KEY
npm start
```

When provider mode is enabled, the SDK adds the application/version identifier `agenticfinancehq_discovery_checkout_exchange_app/1.0.0` to its Algolia agent header. The offline demonstration makes no such requests.

The v5 adapter calls `searchSingleIndex` with query, validated filters, bounded hit count and record IDs. Availability is applied on the server after matches return, so this tiny fixture catalog is correct; a larger production catalog needs paging and a design for availability facets and search-index freshness. A configured service error is visible and does not quietly switch to a potentially misleading fixture result.

## Optional: Stripe sandbox checkout

Use sandbox credentials only and a dedicated test database. Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as environment variables via an appropriate secret mechanism. For local development, use the [Stripe CLI's webhook forwarding](https://docs.stripe.com/stripe-cli) to `http://127.0.0.1:8080/api/webhook`, and use its returned signing secret for this local environment. The example uses card-only sandbox Checkout and a fixed configured `APP_ORIGIN`; do not set it to a domain you don't own. No real cards, money or customer data should enter this starter.

The server creates a session after reserving inventory and sets an idempotency key. It verifies webhook signatures over raw request bytes using the official Stripe SDK, matches the session and order ID, requires a matching USD amount for paid state and refuses live-mode events. The browser redirect never grants fulfillment. Checkout expiration and asynchronous failure release a pending reservation. A late paid event after release is flagged for review. If session creation is uncertain, the reservation remains pending and the server logs its ID for review rather than blindly releasing stock or duplicating payment sessions. The demo does **not** automatically recover an unknown-outcome session; a production operator must reconcile Stripe's actual session status before releasing it. This avoids treating a network timeout as proof of no session.

## Limitations and what must change before a real launch

- The seed command is a one-time fixture upsert, not a production synchronization process. For changing catalog data, implement incremental partial updates and deletion handling, periodic reconciliation, per-language index configuration when needed, and plan-appropriate record sizes.
- Replace the static server catalog with an authenticated authoritative service and versioned prices; add calendar/time-slot capacity if the product needs dated availability.
- Add authentication, role-based access, order-ownership checks, rate limits, monitoring and a private operator reconciliation UI. Keep this local-only starter bound to loopback.
- Add a durable reconciliation job and transactional fulfillment/outbox, cancellation/refund handling, expiry recovery, and inventory-policy rules. An event receipt is a state update here, not actual shipment, access to a course or payout.
- Review accessibility, regional tax/pricing, service delivery obligations, privacy/security and provider terms; only develop a real-money integration after a clearly separated launch review. The supplied server intentionally refuses live keys.
- Test linked Algolia and Stripe sandbox accounts separately before claiming provider-to-provider operation. The supplied automated tests use a fake Algolia response, simulated Stripe session creation and genuine Stripe SDK local HMAC signature verification; no external vendor resources were created, no live nor sandbox API calls were made during this release.

## Official references

- [Algolia single-index search (JavaScript v5)](https://www.algolia.com/doc/libraries/sdk/methods/search/search-single-index)
- [Algolia indexing API](https://www.algolia.com/doc/guides/sending-and-managing-data/send-and-update-your-data/how-to/importing-with-the-api)
- [Algolia API key permissions](https://www.algolia.com/doc/guides/security/api-keys)
- [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment)
- [Stripe webhook signatures](https://docs.stripe.com/webhooks/signature)
- [Stripe sandbox testing](https://docs.stripe.com/testing)

Built independently by [Agentic Finance HQ](https://agenticfinancehq.com). No affiliation or endorsement by Stripe or Algolia is implied.

## Related implementation guides

- [Make a catalog ready for AI-assisted shopping](https://agenticfinancehq.com/resources/build-notes#agentic-commerce-catalog-checkout)
- [Reduce product and price lookup requests](https://agenticfinancehq.com/resources/build-notes#reduce-stripe-api-calls-expand-responses-caching)
