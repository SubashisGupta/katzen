import { randomBytes } from "node:crypto";
import { InMemoryAuditLog } from "./core/audit.js";
import type { BrandPolicy } from "./core/policy.js";
import type { CatalogPort, PaymentPort } from "./core/types.js";
import { DEMO_CATALOG, FakePayments, InMemoryCatalog } from "./adapters/memory.js";
import { RazorpayPayments } from "./adapters/razorpay.js";
import { ShopifyCatalog } from "./adapters/shopify.js";
import { CheckoutService } from "./ucp/checkout.js";
import { InMemoryCheckoutStore } from "./ucp/store.js";

const env = (name: string) => process.env[name]?.trim() || undefined;

/**
 * Wires one brand from environment variables. Without Shopify or Razorpay
 * credentials it falls back to the demo catalog and fake payments, so the
 * gateway runs locally with no accounts.
 */
export function loadFromEnv() {
  const publicBaseUrl = env("PUBLIC_BASE_URL") ?? "http://localhost:8787";
  const brandId = env("BRAND_ID") ?? "demo-brand";

  const shopDomain = env("SHOPIFY_SHOP_DOMAIN");
  const shopToken = env("SHOPIFY_ADMIN_TOKEN");
  const catalog: CatalogPort =
    shopDomain && shopToken
      ? new ShopifyCatalog({ shopDomain, adminAccessToken: shopToken, apiVersion: env("SHOPIFY_API_VERSION") ?? "2026-10" })
      : new InMemoryCatalog(DEMO_CATALOG);

  const keyId = env("RAZORPAY_KEY_ID");
  const keySecret = env("RAZORPAY_KEY_SECRET");
  const payments: PaymentPort = keyId && keySecret ? new RazorpayPayments({ keyId, keySecret }) : new FakePayments();

  const policy: BrandPolicy = {
    brandId,
    maxDiscountPercent: Number(env("POLICY_MAX_DISCOUNT_PERCENT") ?? 10),
    maxQuantityPerLine: Number(env("POLICY_MAX_QTY_PER_LINE") ?? 5),
    reviewOrderValueAbove: Number(env("POLICY_REVIEW_ABOVE_PAISE") ?? 1_000_000),
    fastDeliveryPincodes: (env("POLICY_FAST_DELIVERY_PINCODES") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };

  const checkout = new CheckoutService({
    brandId,
    storeName: env("STORE_NAME") ?? "Demo Brand",
    policy,
    catalog,
    payments,
    store: new InMemoryCheckoutStore(),
    audit: new InMemoryAuditLog(),
    links: [
      { type: "terms_of_service", url: env("TERMS_URL") ?? `${publicBaseUrl}/terms` },
      { type: "privacy_policy", url: env("PRIVACY_URL") ?? `${publicBaseUrl}/privacy` },
    ],
    publicBaseUrl,
    newId: () => randomBytes(12).toString("hex"),
    now: () => new Date(),
  });

  return {
    checkout,
    publicBaseUrl,
    port: Number(env("PORT") ?? 8787),
    ...(env("RAZORPAY_WEBHOOK_SECRET") ? { razorpayWebhookSecret: env("RAZORPAY_WEBHOOK_SECRET") } : {}),
    usingDemoCatalog: !(shopDomain && shopToken),
    usingFakePayments: !(keyId && keySecret),
  };
}
