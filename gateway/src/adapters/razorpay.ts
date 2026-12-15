import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentLink, PaymentLinkRequest, PaymentPort } from "../core/types.js";

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

interface RazorpayLink {
  id: string;
  short_url: string;
  amount: number;
  status: PaymentLink["status"] | "partially_paid";
}

/**
 * Razorpay Payment Links: a hosted page where the buyer pays by UPI or card.
 * Katzen never touches funds; money settles to the brand's Razorpay account.
 */
export class RazorpayPayments implements PaymentPort {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  constructor(private readonly cfg: RazorpayConfig) {
    this.fetchImpl = cfg.fetch ?? fetch;
    this.baseUrl = cfg.baseUrl ?? "https://api.razorpay.com/v1";
  }

  async createLink(req: PaymentLinkRequest): Promise<PaymentLink> {
    const body = {
      amount: req.amount,
      currency: req.currency,
      accept_partial: false,
      reference_id: req.referenceId,
      description: req.description.slice(0, 2048),
      customer: {
        ...(req.customer.name ? { name: req.customer.name } : {}),
        ...(req.customer.email ? { email: req.customer.email } : {}),
        ...(req.customer.phone ? { contact: req.customer.phone } : {}),
      },
      notify: { sms: false, email: false },
      reminder_enable: false,
      ...(req.expiresAt ? { expire_by: Math.floor(req.expiresAt.getTime() / 1000) } : {}),
      ...(req.callbackUrl ? { callback_url: req.callbackUrl, callback_method: "get" } : {}),
    };
    const link = await this.call<RazorpayLink>("POST", "/payment_links", body);
    return { id: link.id, url: link.short_url, amount: link.amount, status: link.status === "partially_paid" ? "created" : link.status };
  }

  async cancelLink(id: string): Promise<void> {
    await this.call("POST", `/payment_links/${encodeURIComponent(id)}/cancel`);
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const auth = Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString("base64");
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`Razorpay ${method} ${path} returned ${res.status}`);
    return (await res.json()) as T;
  }
}

/** Verifies the X-Razorpay-Signature header against the raw request body. */
export function verifyRazorpayWebhook(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface PaymentLinkPaidEvent {
  checkoutId: string;
  paymentLinkId: string;
  paymentId: string;
}

/** Extracts what we need from a `payment_link.paid` event, else undefined. */
export function parsePaymentLinkPaid(payload: unknown): PaymentLinkPaidEvent | undefined {
  const p = payload as {
    event?: string;
    payload?: {
      payment_link?: { entity?: { id?: string; reference_id?: string } };
      payment?: { entity?: { id?: string } };
    };
  };
  if (p?.event !== "payment_link.paid") return undefined;
  const link = p.payload?.payment_link?.entity;
  const payment = p.payload?.payment?.entity;
  if (!link?.id || !link.reference_id || !payment?.id) return undefined;
  return { checkoutId: link.reference_id, paymentLinkId: link.id, paymentId: payment.id };
}
