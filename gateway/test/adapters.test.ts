import { describe, expect, it, vi } from "vitest";
import { ShopifyCatalog } from "../src/adapters/shopify.js";
import { RazorpayPayments, parsePaymentLinkPaid, verifyRazorpayWebhook } from "../src/adapters/razorpay.js";
import { rupeesToPaise } from "../src/core/types.js";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("rupeesToPaise", () => {
  it("converts decimal strings without float drift", () => {
    expect(rupeesToPaise("1299.00")).toBe(129_900);
    expect(rupeesToPaise("0.29")).toBe(29);
    expect(() => rupeesToPaise("abc")).toThrow();
  });
});

describe("ShopifyCatalog", () => {
  it("maps Admin API variants to catalog variants", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        data: {
          nodes: [
            {
              id: "gid://shopify/ProductVariant/1",
              title: "30 ml",
              price: "549.00",
              availableForSale: true,
              inventoryQuantity: 7,
              image: { url: "https://cdn.shopify.com/serum.jpg" },
              product: { title: "Vitamin C Serum" },
            },
            {
              id: "gid://shopify/ProductVariant/2",
              title: "Default Title",
              price: "299.00",
              availableForSale: false,
              inventoryQuantity: null,
              image: null,
              product: { title: "Kajal" },
            },
            null,
          ],
        },
      }),
    );
    const catalog = new ShopifyCatalog({ shopDomain: "b.myshopify.com", adminAccessToken: "t", apiVersion: "2026-10", fetch: fetchMock });
    const out = await catalog.getVariants(["gid://shopify/ProductVariant/1", "gid://shopify/ProductVariant/2", "not-a-gid"]);

    expect(out.get("gid://shopify/ProductVariant/1")).toEqual({
      id: "gid://shopify/ProductVariant/1",
      title: "Vitamin C Serum - 30 ml",
      price: 54_900,
      currency: "INR",
      availableForSale: true,
      inventory: 7,
      imageUrl: "https://cdn.shopify.com/serum.jpg",
    });
    expect(out.get("gid://shopify/ProductVariant/2")).toMatchObject({ title: "Kajal", availableForSale: false });
    expect(out.get("gid://shopify/ProductVariant/2")?.inventory).toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://b.myshopify.com/admin/api/2026-10/graphql.json");
    expect(JSON.parse(init.body as string).variables.ids).toEqual(["gid://shopify/ProductVariant/1", "gid://shopify/ProductVariant/2"]);
  });

  it("skips the network when no Shopify ids are requested", async () => {
    const fetchMock = vi.fn();
    const catalog = new ShopifyCatalog({ shopDomain: "b", adminAccessToken: "t", apiVersion: "2026-10", fetch: fetchMock });
    expect((await catalog.getVariants(["x"])).size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces GraphQL errors", async () => {
    const catalog = new ShopifyCatalog({
      shopDomain: "b",
      adminAccessToken: "t",
      apiVersion: "2026-10",
      fetch: async () => jsonResponse({ errors: [{ message: "Access denied" }] }),
    });
    await expect(catalog.getVariants(["gid://shopify/ProductVariant/1"])).rejects.toThrow("Access denied");
  });
});

describe("RazorpayPayments", () => {
  it("creates a payment link with paise amount and basic auth", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ id: "plink_1", short_url: "https://rzp.io/i/abc", amount: 69_900, status: "created" }));
    const rp = new RazorpayPayments({ keyId: "rzp_test_k", keySecret: "s", fetch: fetchMock });
    const link = await rp.createLink({
      referenceId: "chk_1",
      amount: 69_900,
      currency: "INR",
      description: "Order",
      customer: { phone: "+919800000000", email: "a@example.com" },
      expiresAt: new Date("2026-12-15T16:00:00Z"),
    });
    expect(link).toEqual({ id: "plink_1", url: "https://rzp.io/i/abc", amount: 69_900, status: "created" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.razorpay.com/v1/payment_links");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("rzp_test_k:s").toString("base64")}`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      amount: 69_900,
      currency: "INR",
      reference_id: "chk_1",
      customer: { contact: "+919800000000", email: "a@example.com" },
      expire_by: Date.parse("2026-12-15T16:00:00Z") / 1000,
    });
  });

  it("throws on provider errors", async () => {
    const rp = new RazorpayPayments({ keyId: "k", keySecret: "s", fetch: async () => jsonResponse({}, 400) });
    await expect(rp.cancelLink("plink_1")).rejects.toThrow("400");
  });
});

describe("Razorpay webhooks", () => {
  it("verifies signatures in constant time", () => {
    const raw = '{"a":1}';
    const sig = "b0a7b0c8f1e6d6f5b1b5f0b2a0f7b0d7f2b3c1e4a9d8c7b6a5f4e3d2c1b0a9f8";
    expect(verifyRazorpayWebhook(raw, sig, "secret")).toBe(false);
    expect(verifyRazorpayWebhook(raw, undefined, "secret")).toBe(false);
  });

  it("ignores events other than payment_link.paid", () => {
    expect(parsePaymentLinkPaid({ event: "payment.captured" })).toBeUndefined();
  });
});
