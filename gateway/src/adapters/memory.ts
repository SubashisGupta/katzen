import type { CatalogPort, CatalogVariant, PaymentLink, PaymentLinkRequest, PaymentPort } from "../core/types.js";

/** Fixed catalog for local development and tests. */
export class InMemoryCatalog implements CatalogPort {
  private readonly byId: Map<string, CatalogVariant>;
  constructor(variants: CatalogVariant[]) {
    this.byId = new Map(variants.map((v) => [v.id, v]));
  }
  async getVariants(ids: string[]) {
    const out = new Map<string, CatalogVariant>();
    for (const id of ids) {
      const v = this.byId.get(id);
      if (v) out.set(id, v);
    }
    return out;
  }
}

/** Records payment links instead of calling a provider. */
export class FakePayments implements PaymentPort {
  readonly created: PaymentLinkRequest[] = [];
  readonly cancelled: string[] = [];
  private seq = 0;
  async createLink(req: PaymentLinkRequest): Promise<PaymentLink> {
    this.created.push(req);
    const id = `plink_test_${++this.seq}`;
    return { id, url: `https://rzp.io/test/${id}`, amount: req.amount, status: "created" };
  }
  async cancelLink(id: string) {
    this.cancelled.push(id);
  }
}

export const DEMO_CATALOG: CatalogVariant[] = [
  {
    id: "gid://shopify/ProductVariant/1001",
    title: "Ashwagandha Gummies - 30 day pack",
    price: 69900,
    currency: "INR",
    availableForSale: true,
    inventory: 40,
  },
  {
    id: "gid://shopify/ProductVariant/1002",
    title: "Vitamin C Face Serum - 30 ml",
    price: 54900,
    currency: "INR",
    availableForSale: true,
    inventory: 3,
  },
  {
    id: "gid://shopify/ProductVariant/1003",
    title: "Kohl Kajal - Midnight",
    price: 29900,
    currency: "INR",
    availableForSale: false,
    inventory: 0,
  },
];
