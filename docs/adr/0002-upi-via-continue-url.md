# ADR 0002: UPI payments through continue_url handoff

Date: 2026-12-15. Status: accepted.

## Context

Google's UCP checkout currently takes card credentials from Google Wallet. Most Indian
buyers pay by UPI, which needs the buyer to approve in their UPI app. Katzen must not hold
funds, which would need an RBI payment aggregator licence.

## Decision

When a checkout has valid items and buyer contact details, the gateway creates a Razorpay
Payment Link for the exact total and returns `status: "requires_escalation"` with the link as
`continue_url` and a `requires_buyer_input` message. The agent hands the buyer to that page.
Razorpay's signed `payment_link.paid` webhook moves the checkout to `completed`.

- A changed total cancels the old link and issues a new one.
- `complete` cannot finish payment by itself, so it returns the session unchanged.
- No inline payment handler is declared in the profile yet.

## Consequences

Agents that support UCP handoff work today. When UCP or AP2 gain a UPI payment handler
(for example UPI Reserve Pay mandates), we add it as a declared handler and keep this
flow as the fallback.
