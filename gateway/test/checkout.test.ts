import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { Checkout, ErrorResponse, ProfileBusinessSchema } from "@ucp-js/sdk";
import { agentProfile, createApp } from "../src/app.js";
import { InMemoryAuditLog } from "../src/core/audit.js";
import { DEMO_CATALOG, FakePayments, InMemoryCatalog } from "../src/adapters/memory.js";
import { CheckoutService } from "../src/ucp/checkout.js";
import { InMemoryCheckoutStore } from "../src/ucp/store.js";
import { UCP_VERSION } from "../src/ucp/profile.js";

const GUMMIES = "gid://shopify/ProductVariant/1001";
const SERUM = "gid://shopify/ProductVariant/1002";
const KAJAL = "gid://shopify/ProductVariant/1003";
const BUYER = { email: "asha@example.com", phone_number: "+919800000000", first_name: "Asha" };
const AGENT = { "UCP-Agent": 'profile="https://agent.example/profile"', "Content-Type": "application/json" };
const SECRET = "whsec_test";

let payments: FakePayments;
let audit: InMemoryAuditLog;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  payments = new FakePayments();
  audit = new InMemoryAuditLog(() => new Date("2026-12-15T10:00:00Z"));
  let n = 0;
  const checkout = new CheckoutService({
    brandId: "demo",
    storeName: "Demo Brand",
    policy: { brandId: "demo", maxDiscountPercent: 10, maxQuantityPerLine: 5, reviewOrderValueAbove: 200_000, fastDeliveryPincodes: [] },
    catalog: new InMemoryCatalog(DEMO_CATALOG),
    payments,
    store: new InMemoryCheckoutStore(),
    audit,
    links: [{ type: "terms_of_service", url: "https://brand.example/terms" }],
    publicBaseUrl: "https://katzen.example",
    newId: () => `test${++n}`,
    now: () => new Date("2026-12-15T10:00:00Z"),
  });
  app = createApp({ checkout, publicBaseUrl: "https://katzen.example", razorpayWebhookSecret: SECRET });
});

const post = (path: string, body?: unknown) =>
  app.request(path, { method: "POST", headers: AGENT, ...(body ? { body: JSON.stringify(body) } : {}) });
const put = (path: string, body: unknown) => app.request(path, { method: "PUT", headers: AGENT, body: JSON.stringify(body) });

describe("discovery", () => {
  it("serves the business profile at /.well-known/ucp", async () => {
    const res = await app.request("/.well-known/ucp");
    const profile = (await res.json()) as ProfileBusinessSchema;
    expect(res.status).toBe(200);
    expect(profile.ucp.version).toBe(UCP_VERSION);
    expect(profile.ucp.services["dev.ucp.shopping"]?.[0]).toMatchObject({ transport: "rest", endpoint: "https://katzen.example" });
    expect(Object.keys(profile.ucp.capabilities ?? {})).toEqual(["dev.ucp.shopping.checkout"]);
  });
});

describe("checkout sessions", () => {
  it("creates an incomplete checkout and asks for buyer contact details", async () => {
    const res = await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 2 }] });
    const body = (await res.json()) as Checkout;
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ id: "chk_test1", status: "incomplete", currency: "INR" });
    expect(body.line_items[0]?.item).toMatchObject({ title: "Ashwagandha Gummies - 30 day pack", price: 69_900 });
    expect(body.totals).toEqual([
      { type: "subtotal", amount: 139_800 },
      { type: "total", amount: 139_800 },
    ]);
    expect(body.messages?.map((m) => m.path)).toEqual(["$.buyer.email", "$.buyer.phone_number"]);
    expect(body.continue_url).toBeUndefined();
    expect(payments.created).toHaveLength(0);
  });

  it("hands off to a UPI payment page once the checkout is complete", async () => {
    const res = await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 1 }], buyer: BUYER });
    const body = (await res.json()) as Checkout;
    expect(body.status).toBe("requires_escalation");
    expect(body.continue_url).toBe("https://rzp.io/test/plink_test_1");
    expect(body.messages).toEqual([expect.objectContaining({ code: "payment_handoff", severity: "requires_buyer_input" })]);
    expect(payments.created[0]).toMatchObject({ referenceId: "chk_test1", amount: 69_900, currency: "INR", customer: { phone: "+919800000000" } });
  });

  it("rejects quantities over stock with a recoverable error on the right path", async () => {
    const body = (await (await post("/checkout-sessions", { line_items: [{ item: { id: SERUM }, quantity: 4 }], buyer: BUYER })).json()) as Checkout;
    expect(body.status).toBe("incomplete");
    expect(body.messages?.[0]).toMatchObject({ code: "invalid", path: "$.line_items[0].quantity", severity: "recoverable" });
    expect(payments.created).toHaveLength(0);
  });

  it("asks for buyer review on high-value orders", async () => {
    const body = (await (await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 3 }], buyer: BUYER })).json()) as Checkout;
    expect(body.status).toBe("requires_escalation");
    expect(body.messages?.map((m) => m.severity)).toEqual(["requires_buyer_review", "requires_buyer_input"]);
  });

  it("returns an error response when nothing in the cart can be sold", async () => {
    const res = await post("/checkout-sessions", { line_items: [{ item: { id: KAJAL }, quantity: 1 }, { item: { id: "nope" }, quantity: 1 }] });
    const body = (await res.json()) as ErrorResponse;
    expect(body.ucp.status).toBe("error");
    expect(body.messages.map((m) => m.code)).toEqual(["out_of_stock", "not_found"]);
  });

  it("replaces the cart on update and issues a new payment link when the total changes", async () => {
    await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 1 }], buyer: BUYER });
    const res = await put("/checkout-sessions/chk_test1", { line_items: [{ item: { id: GUMMIES }, quantity: 2 }], buyer: BUYER });
    const body = (await res.json()) as Checkout;
    expect(body.continue_url).toBe("https://rzp.io/test/plink_test_2");
    expect(payments.cancelled).toEqual(["plink_test_1"]);
  });

  it("keeps the same payment link when an update does not change the total", async () => {
    await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 1 }], buyer: BUYER });
    await put("/checkout-sessions/chk_test1", { line_items: [{ item: { id: GUMMIES }, quantity: 1 }], buyer: { ...BUYER, last_name: "Rao" } });
    expect(payments.created).toHaveLength(1);
  });

  it("returns 404 for unknown sessions", async () => {
    expect((await app.request("/checkout-sessions/chk_missing")).status).toBe(404);
  });

  it("cancels a session and its payment link", async () => {
    await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 1 }], buyer: BUYER });
    const body = (await (await post("/checkout-sessions/chk_test1/cancel")).json()) as Checkout;
    expect(body.status).toBe("canceled");
    expect(body.continue_url).toBeUndefined();
    expect(payments.cancelled).toEqual(["plink_test_1"]);
  });

  it("logs agent actions with the agent's profile", async () => {
    await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 1 }] });
    const events = await audit.list({ subjectId: "chk_test1" });
    expect(events.map((e) => e.action)).toEqual(["policy.evaluate", "checkout.create"]);
    expect(events[1]?.actor).toBe("agent:https://agent.example/profile");
  });
});

describe("razorpay webhook", () => {
  const paidEvent = {
    event: "payment_link.paid",
    payload: {
      payment_link: { entity: { id: "plink_test_1", reference_id: "chk_test1", status: "paid" } },
      payment: { entity: { id: "pay_123" } },
    },
  };
  const sign = (raw: string) => createHmac("sha256", SECRET).update(raw).digest("hex");

  it("completes the checkout when a signed payment_link.paid event arrives", async () => {
    await post("/checkout-sessions", { line_items: [{ item: { id: GUMMIES }, quantity: 1 }], buyer: BUYER });
    const raw = JSON.stringify(paidEvent);
    const res = await app.request("/webhooks/razorpay", { method: "POST", body: raw, headers: { "X-Razorpay-Signature": sign(raw) } });
    expect(res.status).toBe(200);
    const body = (await (await app.request("/checkout-sessions/chk_test1")).json()) as Checkout;
    expect(body.status).toBe("completed");
    expect(body.order).toEqual({ id: "ord_test1", permalink_url: "https://katzen.example/orders/ord_test1" });
    expect(body.continue_url).toBeUndefined();
  });

  it("rejects unsigned events", async () => {
    const res = await app.request("/webhooks/razorpay", { method: "POST", body: JSON.stringify(paidEvent), headers: { "X-Razorpay-Signature": "bad" } });
    expect(res.status).toBe(401);
  });
});

describe("agentProfile", () => {
  it("parses the UCP-Agent header", () => {
    expect(agentProfile('profile="https://p.example/x"')).toBe("https://p.example/x");
    expect(agentProfile(undefined)).toBeUndefined();
  });
});
