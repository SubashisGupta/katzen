import { Hono, type Context } from "hono";
import type { CheckoutCreateRequest, CheckoutUpdateRequest } from "@ucp-js/sdk";
import type { CheckoutResult, CheckoutService } from "./ucp/checkout.js";
import { businessProfile } from "./ucp/profile.js";
import { parsePaymentLinkPaid, verifyRazorpayWebhook } from "./adapters/razorpay.js";

export interface AppDeps {
  checkout: CheckoutService;
  publicBaseUrl: string;
  razorpayWebhookSecret?: string;
}

/** Reads `UCP-Agent: profile="https://..."` into the profile URL. */
export function agentProfile(header: string | undefined): string | undefined {
  return header?.match(/profile="([^"]+)"/)?.[1];
}

export function createApp(deps: AppDeps) {
  const app = new Hono();
  const send = (c: Context, r: CheckoutResult) => c.json(r.body, r.status);
  const agent = (c: { req: { header(name: string): string | undefined } }) => agentProfile(c.req.header("UCP-Agent"));

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/.well-known/ucp", (c) => c.json(businessProfile(deps.publicBaseUrl)));

  app.post("/checkout-sessions", async (c) => {
    const body = await c.req.json<CheckoutCreateRequest>().catch(() => undefined);
    if (!body || !Array.isArray(body.line_items)) return c.json({ error: "line_items is required" }, 400);
    return send(c, await deps.checkout.create(body, agent(c)));
  });
  app.get("/checkout-sessions/:id", async (c) => send(c, await deps.checkout.get(c.req.param("id"))));
  app.put("/checkout-sessions/:id", async (c) => {
    const body = await c.req.json<CheckoutUpdateRequest>().catch(() => undefined);
    if (!body || !Array.isArray(body.line_items)) return c.json({ error: "line_items is required" }, 400);
    return send(c, await deps.checkout.update(c.req.param("id"), body, agent(c)));
  });
  app.post("/checkout-sessions/:id/complete", async (c) => send(c, await deps.checkout.complete(c.req.param("id"), agent(c))));
  app.post("/checkout-sessions/:id/cancel", async (c) => send(c, await deps.checkout.cancel(c.req.param("id"), agent(c))));

  app.post("/webhooks/razorpay", async (c) => {
    const secret = deps.razorpayWebhookSecret;
    if (!secret) return c.json({ error: "webhook not configured" }, 503);
    const raw = await c.req.text();
    if (!verifyRazorpayWebhook(raw, c.req.header("X-Razorpay-Signature"), secret)) {
      return c.json({ error: "invalid signature" }, 401);
    }
    const event = parsePaymentLinkPaid(JSON.parse(raw));
    if (event) await deps.checkout.markPaid(event.checkoutId, event.paymentLinkId, event.paymentId);
    return c.json({ received: true });
  });

  return app;
}
