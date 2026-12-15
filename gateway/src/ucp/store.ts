import type { Checkout } from "@ucp-js/sdk";

/** Server-side state we keep next to the UCP checkout resource. */
export interface CheckoutRecord {
  checkout: Checkout;
  brandId: string;
  agentProfile?: string;
  paymentLink?: { id: string; url: string; amount: number };
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutStore {
  get(id: string): Promise<CheckoutRecord | undefined>;
  put(record: CheckoutRecord): Promise<void>;
}

/** Development store. Replaced by Postgres before the first live brand. */
export class InMemoryCheckoutStore implements CheckoutStore {
  private readonly records = new Map<string, CheckoutRecord>();
  async get(id: string) {
    const r = this.records.get(id);
    return r ? structuredClone(r) : undefined;
  }
  async put(record: CheckoutRecord) {
    this.records.set(record.checkout.id, structuredClone(record));
  }
}
