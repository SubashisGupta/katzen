# ADR 0001: One gateway, deterministic policy gate, standards over a private protocol

Date: 2026-12-15. Status: accepted.

## Context

Earlier Katzen documents described a swarm of negotiating LLM agents speaking a private
protocol (KSP). Since then UCP, MCP, A2A and AP2 have become the standards that Google,
Shopify and the payment networks use for agent commerce. The team is two people.

## Decision

- Build one TypeScript service, the gateway, that speaks UCP (REST first, MCP next).
- Keep all agent-facing rules in `core/policy.ts`: pure functions, no model calls, no I/O.
  Models may propose actions; only actions the policy engine allows take effect.
- Log every decision to an append-only audit log.
- Use the official `@ucp-js/sdk` types so the compiler checks our payloads against the spec.
- Money is always integer paise.
- Ports and adapters: `CatalogPort`, `PaymentPort` and `CheckoutStore` keep Shopify,
  Razorpay and storage swappable (WooCommerce and Postgres come next).

## Consequences

The KSP ideas survive as event names and policy rules, not as a wire protocol. Multi-agent
negotiation is out of scope until there is volume that needs it.
