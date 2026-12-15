# Katzen

Katzen makes Indian D2C brands buyable by AI agents. A brand's Shopify store gets a
[Universal Commerce Protocol](https://ucp.dev) (UCP) endpoint, so agents such as Google
AI Mode, Gemini, ChatGPT and Claude can build a cart and check out. Buyers pay by UPI on
a hosted Razorpay page. Every agent action passes a deterministic policy engine and is
written to an audit log.

## What is here

| Path | What it is |
| --- | --- |
| `gateway/` | UCP gateway service (TypeScript, Hono, Node 22): discovery, checkout sessions, Razorpay webhook |
| `gateway/src/core/policy.ts` | Policy engine: discount caps, catalog prices, stock, review thresholds, truthful urgency, marketing consent |
| `gateway/src/adapters/` | Shopify Admin API catalog, Razorpay Payment Links, in-memory fakes for local work |
| `docs/adr/` | Architecture decisions |

## Run it locally

```bash
cd gateway
npm install
npm run dev        # http://localhost:8787, demo catalog and fake payments
npm test
```

Try it:

```bash
curl localhost:8787/.well-known/ucp
curl -X POST localhost:8787/checkout-sessions \
  -H 'Content-Type: application/json' \
  -H 'UCP-Agent: profile="https://agent.example/profile"' \
  -d '{"line_items":[{"item":{"id":"gid://shopify/ProductVariant/1001"},"quantity":1}],
       "buyer":{"email":"asha@example.com","phone_number":"+919800000000"}}'
```

The response has `status: "requires_escalation"` and a `continue_url` where the buyer pays.

To use a real store and real UPI links, copy `gateway/.env.example` to `gateway/.env` and
fill in a Shopify custom-app Admin token and Razorpay test keys.

## Status

Implemented: UCP `2026-08-25` discovery and checkout over REST, UPI handoff through
Razorpay Payment Links, payment webhook, policy engine, audit log (in memory).

Next: Postgres storage, Shopify order creation after payment, MCP transport, UCP
conformance suite in CI, catalog search, then the WhatsApp concierge.

Plan and rationale: [Katzen chief architect report](https://claude.ai/artifact/6b1VDys5vZMWHSfidR3Vei).
