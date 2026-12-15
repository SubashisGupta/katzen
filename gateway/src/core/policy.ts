import type { Paise } from "./types.js";

/**
 * Deterministic guardrails for everything an agent (ours or a buyer's) may do
 * on a brand's behalf. The LLM proposes; this module decides. No model calls
 * and no I/O here, so every decision is reproducible from the audit log.
 */
export interface BrandPolicy {
  brandId: string;
  /** Largest discount an agent may grant, as a percentage of order value. */
  maxDiscountPercent: number;
  maxQuantityPerLine: number;
  /** Orders above this need explicit buyer review before payment. */
  reviewOrderValueAbove: Paise;
  /** Pincodes where a fast-delivery promise may be shown. Empty = none. */
  fastDeliveryPincodes: string[];
}

export type AgentAction =
  | { kind: "quote_price"; variantId: string; quoted: Paise; catalog: Paise }
  | { kind: "apply_discount"; orderValue: Paise; discount: Paise }
  | { kind: "set_quantity"; variantId: string; quantity: number; inventory?: number }
  | { kind: "order_total"; total: Paise }
  | { kind: "promise_delivery"; pincode: string; window: "60m" | "same_day" }
  | { kind: "urgency_claim"; variantId: string; claimedRemaining: number; actualRemaining?: number }
  | { kind: "send_marketing"; customerId: string; hasConsent: boolean };

export type Severity = "block" | "review";

export interface Violation {
  rule: string;
  severity: Severity;
  message: string;
  /** Index into the evaluated actions. */
  actionIndex: number;
}

export interface Decision {
  allowed: boolean;
  needsReview: boolean;
  violations: Violation[];
}

export function evaluate(policy: BrandPolicy, actions: AgentAction[]): Decision {
  const violations: Violation[] = [];
  const add = (actionIndex: number, rule: string, severity: Severity, message: string) =>
    violations.push({ rule, severity, message, actionIndex });

  actions.forEach((a, i) => {
    switch (a.kind) {
      case "quote_price":
        if (a.quoted !== a.catalog) {
          add(i, "price.matches_catalog", "block", `Quoted ${a.quoted} paise but catalog price is ${a.catalog}`);
        }
        break;
      case "apply_discount": {
        if (a.discount < 0 || a.discount > a.orderValue) {
          add(i, "discount.range", "block", "Discount must be between zero and the order value");
          break;
        }
        const cap = Math.floor((a.orderValue * policy.maxDiscountPercent) / 100);
        if (a.discount > cap) {
          add(i, "discount.cap", "block", `Discount ${a.discount} exceeds cap ${cap} (${policy.maxDiscountPercent}%)`);
        }
        break;
      }
      case "set_quantity":
        if (!Number.isInteger(a.quantity) || a.quantity < 1) {
          add(i, "quantity.positive", "block", "Quantity must be a whole number of at least 1");
        } else if (a.quantity > policy.maxQuantityPerLine) {
          add(i, "quantity.cap", "block", `At most ${policy.maxQuantityPerLine} units per item`);
        } else if (a.inventory !== undefined && a.quantity > a.inventory) {
          add(i, "quantity.in_stock", "block", `Only ${a.inventory} in stock`);
        }
        break;
      case "order_total":
        if (a.total > policy.reviewOrderValueAbove) {
          add(i, "order.review_threshold", "review", "Order value needs buyer review before payment");
        }
        break;
      case "promise_delivery":
        if (!policy.fastDeliveryPincodes.includes(a.pincode)) {
          add(i, "delivery.serviceable", "block", `No ${a.window} delivery promise for pincode ${a.pincode}`);
        }
        break;
      case "urgency_claim":
        // India's 2023 dark-pattern guidelines ban false urgency: a scarcity
        // claim must be backed by live stock and must not understate it.
        if (a.actualRemaining === undefined) {
          add(i, "urgency.verifiable", "block", "Stock level unknown, so no scarcity claim is allowed");
        } else if (a.claimedRemaining !== a.actualRemaining) {
          add(i, "urgency.truthful", "block", `Claimed ${a.claimedRemaining} left but stock is ${a.actualRemaining}`);
        }
        break;
      case "send_marketing":
        if (!a.hasConsent) {
          add(i, "marketing.consent", "block", "No recorded marketing consent for this customer");
        }
        break;
    }
  });

  return {
    allowed: !violations.some((v) => v.severity === "block"),
    needsReview: violations.some((v) => v.severity === "review"),
    violations,
  };
}
