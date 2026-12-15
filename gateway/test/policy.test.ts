import { describe, expect, it } from "vitest";
import { evaluate, type BrandPolicy } from "../src/core/policy.js";

const policy: BrandPolicy = {
  brandId: "b1",
  maxDiscountPercent: 10,
  maxQuantityPerLine: 5,
  reviewOrderValueAbove: 1_000_000,
  fastDeliveryPincodes: ["560102"],
};

describe("policy engine", () => {
  it("allows a clean order", () => {
    const d = evaluate(policy, [
      { kind: "set_quantity", variantId: "v", quantity: 2, inventory: 10 },
      { kind: "order_total", total: 139_800 },
    ]);
    expect(d).toEqual({ allowed: true, needsReview: false, violations: [] });
  });

  it("blocks a discount above the cap", () => {
    const d = evaluate(policy, [{ kind: "apply_discount", orderValue: 100_000, discount: 10_001 }]);
    expect(d.allowed).toBe(false);
    expect(d.violations[0]?.rule).toBe("discount.cap");
  });

  it("allows a discount exactly at the cap", () => {
    expect(evaluate(policy, [{ kind: "apply_discount", orderValue: 100_000, discount: 10_000 }]).allowed).toBe(true);
  });

  it("blocks a quoted price that differs from the catalog", () => {
    const d = evaluate(policy, [{ kind: "quote_price", variantId: "v", quoted: 49_900, catalog: 54_900 }]);
    expect(d.violations.map((v) => v.rule)).toEqual(["price.matches_catalog"]);
  });

  it("blocks quantities over the cap or over stock", () => {
    const d = evaluate(policy, [
      { kind: "set_quantity", variantId: "a", quantity: 6 },
      { kind: "set_quantity", variantId: "b", quantity: 4, inventory: 3 },
      { kind: "set_quantity", variantId: "c", quantity: 0 },
    ]);
    expect(d.violations.map((v) => [v.actionIndex, v.rule])).toEqual([
      [0, "quantity.cap"],
      [1, "quantity.in_stock"],
      [2, "quantity.positive"],
    ]);
  });

  it("flags large orders for buyer review without blocking", () => {
    const d = evaluate(policy, [{ kind: "order_total", total: 1_000_001 }]);
    expect(d).toMatchObject({ allowed: true, needsReview: true });
  });

  it("only promises fast delivery to serviceable pincodes", () => {
    expect(evaluate(policy, [{ kind: "promise_delivery", pincode: "560102", window: "60m" }]).allowed).toBe(true);
    expect(evaluate(policy, [{ kind: "promise_delivery", pincode: "110001", window: "60m" }]).allowed).toBe(false);
  });

  it("rejects false or unverifiable urgency claims", () => {
    expect(evaluate(policy, [{ kind: "urgency_claim", variantId: "v", claimedRemaining: 3, actualRemaining: 3 }]).allowed).toBe(true);
    expect(evaluate(policy, [{ kind: "urgency_claim", variantId: "v", claimedRemaining: 2, actualRemaining: 30 }]).allowed).toBe(false);
    expect(evaluate(policy, [{ kind: "urgency_claim", variantId: "v", claimedRemaining: 2 }]).allowed).toBe(false);
  });

  it("requires consent for marketing messages", () => {
    expect(evaluate(policy, [{ kind: "send_marketing", customerId: "c", hasConsent: false }]).allowed).toBe(false);
    expect(evaluate(policy, [{ kind: "send_marketing", customerId: "c", hasConsent: true }]).allowed).toBe(true);
  });
});
