/**
 * Money is always an integer number of minor units. For INR that is paise
 * (₹1 = 100 paise). UCP uses the same convention for `amount` fields.
 */
export type Paise = number;

export interface CatalogVariant {
  /** Stable id exposed to agents (for Shopify, the ProductVariant GID). */
  id: string;
  title: string;
  price: Paise;
  currency: "INR";
  availableForSale: boolean;
  /** Units on hand, when the store tracks inventory. */
  inventory?: number;
  imageUrl?: string;
}

/** Read-only view of a brand's catalog. Implemented by store adapters. */
export interface CatalogPort {
  getVariants(ids: string[]): Promise<Map<string, CatalogVariant>>;
}

export interface PaymentLinkRequest {
  /** Our reference, echoed back by the provider (we use the checkout id). */
  referenceId: string;
  amount: Paise;
  currency: "INR";
  description: string;
  customer: { name?: string; email?: string; phone?: string };
  callbackUrl?: string;
  expiresAt?: Date;
}

export interface PaymentLink {
  id: string;
  url: string;
  amount: Paise;
  status: "created" | "paid" | "cancelled" | "expired";
}

/** Creates hosted payment pages (UPI, cards) for buyer handoff. */
export interface PaymentPort {
  createLink(req: PaymentLinkRequest): Promise<PaymentLink>;
  cancelLink(id: string): Promise<void>;
}

export function rupeesToPaise(value: string | number): Paise {
  const n = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid rupee amount: ${value}`);
  return Math.round(n * 100);
}
