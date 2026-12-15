import type {
  Checkout,
  CheckoutCreateRequest,
  CheckoutUpdateRequest,
  ErrorResponse,
  LineItem,
  Link,
  Message,
} from "@ucp-js/sdk";
import type { AuditLog } from "../core/audit.js";
import { evaluate, type AgentAction, type BrandPolicy } from "../core/policy.js";
import type { CatalogPort, PaymentPort } from "../core/types.js";
import { UCP_VERSION } from "./profile.js";
import type { CheckoutRecord, CheckoutStore } from "./store.js";

export interface CheckoutDeps {
  brandId: string;
  storeName: string;
  policy: BrandPolicy;
  catalog: CatalogPort;
  payments: PaymentPort;
  store: CheckoutStore;
  audit: AuditLog;
  /** Terms of service, privacy policy and similar; UCP requires them. */
  links: Link[];
  publicBaseUrl: string;
  newId: () => string;
  now: () => Date;
}

export type CheckoutResult =
  | { ok: true; status: 200 | 201; body: Checkout }
  | { ok: false; status: 200 | 404 | 409; body: ErrorResponse };

type Buyer = NonNullable<CheckoutCreateRequest["buyer"]>;
type LineRequest = CheckoutCreateRequest["line_items"][number];

const TTL_MS = 6 * 60 * 60 * 1000; // UCP default session lifetime
const TERMINAL = new Set<Checkout["status"]>(["completed", "canceled"]);

const errorResponse = (messages: Message[], continueUrl?: string): ErrorResponse => ({
  ucp: { version: UCP_VERSION, status: "error" },
  messages,
  ...(continueUrl ? { continue_url: continueUrl } : {}),
});

const err = (
  code: string,
  content: string,
  severity: "recoverable" | "requires_buyer_input" | "requires_buyer_review" | "unrecoverable",
  path?: string,
): Message => ({ type: "error", code, content, severity, ...(path ? { path } : {}) });

/** Echo contact fields only; consent capture comes with the consent ledger. */
const echoBuyer = (b: Buyer): NonNullable<Checkout["buyer"]> => ({
  ...(b.first_name ? { first_name: b.first_name } : {}),
  ...(b.last_name ? { last_name: b.last_name } : {}),
  ...(b.email ? { email: b.email } : {}),
  ...(b.phone_number ? { phone_number: b.phone_number } : {}),
});

export class CheckoutService {
  constructor(private readonly deps: CheckoutDeps) {}

  async create(req: CheckoutCreateRequest, agentProfile?: string): Promise<CheckoutResult> {
    const id = `chk_${this.deps.newId()}`;
    const now = this.deps.now().toISOString();
    const built = await this.build(id, req.line_items ?? [], req.buyer, undefined);
    if (built.line_items.length === 0) {
      await this.log(agentProfile, "checkout.create.rejected", id, { messages: built.messages });
      // No resource is created, so item problems become unrecoverable.
      const itemErrors = built.messages
        .filter((m) => m.code === "not_found" || m.code === "out_of_stock")
        .map((m) => ({ ...m, severity: "unrecoverable" as const }));
      return { ok: false, status: 200, body: errorResponse(itemErrors, this.deps.publicBaseUrl) };
    }
    const record: CheckoutRecord = {
      checkout: built.checkout,
      brandId: this.deps.brandId,
      ...(agentProfile ? { agentProfile } : {}),
      ...(built.paymentLink ? { paymentLink: built.paymentLink } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.store.put(record);
    await this.log(agentProfile, "checkout.create", id, { status: built.checkout.status });
    return { ok: true, status: 201, body: built.checkout };
  }

  async get(id: string): Promise<CheckoutResult> {
    const record = await this.deps.store.get(id);
    if (!record) return this.notFound(id);
    return { ok: true, status: 200, body: record.checkout };
  }

  /** Full replacement, per the UCP spec. */
  async update(id: string, req: CheckoutUpdateRequest, agentProfile?: string): Promise<CheckoutResult> {
    const record = await this.deps.store.get(id);
    if (!record) return this.notFound(id);
    const current = record.checkout;
    if (TERMINAL.has(current.status) || current.status === "complete_in_progress") {
      const msg = err("invalid_state", `Checkout is ${current.status} and cannot be updated`, "recoverable");
      return { ok: true, status: 200, body: { ...current, messages: [msg] } };
    }
    const built = await this.build(id, req.line_items ?? [], req.buyer, record.paymentLink);
    const next: CheckoutRecord = {
      ...record,
      checkout: { ...built.checkout, expires_at: current.expires_at },
      updatedAt: this.deps.now().toISOString(),
    };
    if (built.paymentLink) next.paymentLink = built.paymentLink;
    else delete next.paymentLink;
    await this.deps.store.put(next);
    await this.log(agentProfile, "checkout.update", id, { status: next.checkout.status });
    return { ok: true, status: 200, body: next.checkout };
  }

  /**
   * Payment happens on a hosted UPI page, so an agent cannot finish the
   * purchase alone. Complete returns the session unchanged, pointing the
   * agent at `continue_url`, until the payment webhook marks it completed.
   */
  async complete(id: string, agentProfile?: string): Promise<CheckoutResult> {
    const record = await this.deps.store.get(id);
    if (!record) return this.notFound(id);
    await this.log(agentProfile, "checkout.complete.requested", id, { status: record.checkout.status });
    return { ok: true, status: 200, body: record.checkout };
  }

  async cancel(id: string, agentProfile?: string): Promise<CheckoutResult> {
    const record = await this.deps.store.get(id);
    if (!record) return this.notFound(id);
    if (record.checkout.status === "completed") {
      const msg = err("invalid_state", "A completed checkout cannot be canceled", "unrecoverable");
      return { ok: true, status: 200, body: { ...record.checkout, messages: [msg] } };
    }
    if (record.paymentLink) await this.deps.payments.cancelLink(record.paymentLink.id);
    const { continue_url: _drop, ...rest } = record.checkout;
    const checkout: Checkout = { ...rest, status: "canceled", messages: [] };
    await this.deps.store.put({ ...record, checkout, updatedAt: this.deps.now().toISOString() });
    await this.log(agentProfile, "checkout.cancel", id);
    return { ok: true, status: 200, body: checkout };
  }

  /** Called from the verified payment-provider webhook. Idempotent. */
  async markPaid(id: string, paymentLinkId: string, paymentId: string): Promise<boolean> {
    const record = await this.deps.store.get(id);
    if (!record || record.paymentLink?.id !== paymentLinkId) return false;
    if (record.checkout.status === "completed") return true;
    const orderId = `ord_${id.replace(/^chk_/, "")}`;
    const { continue_url: _drop, ...rest } = record.checkout;
    const checkout: Checkout = {
      ...rest,
      status: "completed",
      messages: [],
      order: { id: orderId, permalink_url: `${this.base()}/orders/${orderId}` },
    };
    await this.deps.store.put({ ...record, checkout, updatedAt: this.deps.now().toISOString() });
    await this.log(undefined, "checkout.paid", id, { paymentId, orderId });
    return true;
  }

  private async build(
    id: string,
    lineRequests: LineRequest[],
    buyer: Buyer | undefined,
    existingLink: CheckoutRecord["paymentLink"],
  ) {
    const messages: Message[] = [];
    const ids = lineRequests.map((l) => l.item.id);
    const variants = await this.deps.catalog.getVariants(ids);
    const actions: AgentAction[] = [];
    const actionPaths: string[] = [];
    const lineItems: LineItem[] = [];

    lineRequests.forEach((line, i) => {
      const v = variants.get(line.item.id);
      if (!v) {
        messages.push(err("not_found", `Item ${line.item.id} is not sold by ${this.deps.storeName}`, "recoverable"));
        return;
      }
      if (!v.availableForSale) {
        messages.push(err("out_of_stock", `${v.title} is out of stock`, "recoverable"));
        return;
      }
      actions.push({ kind: "set_quantity", variantId: v.id, quantity: line.quantity, ...(v.inventory !== undefined ? { inventory: v.inventory } : {}) });
      actionPaths.push(`$.line_items[${lineItems.length}].quantity`);
      const amount = v.price * line.quantity;
      lineItems.push({
        id: `li_${lineItems.length + 1}`,
        item: { id: v.id, title: v.title, price: v.price, ...(v.imageUrl ? { image_url: v.imageUrl } : {}) },
        quantity: line.quantity,
        totals: [
          { type: "subtotal", amount },
          { type: "total", amount },
        ],
      });
    });

    // Prices in India are GST-inclusive (MRP), so no separate tax line yet.
    const subtotal = lineItems.reduce((s, l) => s + l.item.price * l.quantity, 0);
    actions.push({ kind: "order_total", total: subtotal });
    actionPaths.push("$.totals");

    const decision = evaluate(this.deps.policy, actions);
    for (const v of decision.violations) {
      const path = actionPaths[v.actionIndex];
      messages.push(
        v.severity === "review"
          ? err("review_required", "This order needs your review before payment.", "requires_buyer_review")
          : err("invalid", v.message, "recoverable", path),
      );
    }
    await this.log(undefined, "policy.evaluate", id, { decision });

    if (!buyer?.email) messages.push(err("missing", "Buyer email is required", "recoverable", "$.buyer.email"));
    if (!buyer?.phone_number) {
      messages.push(err("missing", "Buyer phone number is required for delivery", "recoverable", "$.buyer.phone_number"));
    }

    const blocking = messages.some((m) => m.type === "error" && m.severity === "recoverable");
    let paymentLink = existingLink;
    let status: Checkout["status"] = "incomplete";

    if (!blocking && lineItems.length > 0) {
      if (!paymentLink || paymentLink.amount !== subtotal) {
        if (paymentLink) await this.deps.payments.cancelLink(paymentLink.id);
        const link = await this.deps.payments.createLink({
          referenceId: id,
          amount: subtotal,
          currency: "INR",
          description: `${this.deps.storeName} order ${id}`,
          customer: {
            ...(buyer?.email ? { email: buyer.email } : {}),
            ...(buyer?.phone_number ? { phone: buyer.phone_number } : {}),
            ...(buyer?.first_name ? { name: [buyer.first_name, buyer.last_name].filter(Boolean).join(" ") } : {}),
          },
          expiresAt: new Date(this.deps.now().getTime() + TTL_MS),
        });
        paymentLink = { id: link.id, url: link.url, amount: link.amount };
      }
      messages.push(
        err("payment_handoff", "Pay with UPI or card on the secure payment page at continue_url.", "requires_buyer_input"),
      );
      status = "requires_escalation";
    } else if (paymentLink) {
      await this.deps.payments.cancelLink(paymentLink.id);
      paymentLink = undefined;
    }

    const checkout: Checkout = {
      ucp: {
        version: UCP_VERSION,
        capabilities: { "dev.ucp.shopping.checkout": [{ version: UCP_VERSION }] },
        payment_handlers: {},
      },
      id,
      status,
      currency: "INR",
      line_items: lineItems,
      ...(buyer ? { buyer: echoBuyer(buyer) } : {}),
      totals: [
        { type: "subtotal", amount: subtotal },
        { type: "total", amount: subtotal },
      ],
      links: this.deps.links,
      messages,
      expires_at: new Date(this.deps.now().getTime() + TTL_MS).toISOString(),
      ...(status === "requires_escalation" && paymentLink ? { continue_url: paymentLink.url } : {}),
    };
    return { checkout, line_items: lineItems, messages, paymentLink };
  }

  private base() {
    return this.deps.publicBaseUrl.replace(/\/$/, "");
  }

  private notFound(id: string): CheckoutResult {
    return { ok: false, status: 404, body: errorResponse([err("not_found", `Checkout ${id} not found`, "unrecoverable")]) };
  }

  private log(agentProfile: string | undefined, action: string, subjectId: string, data?: Record<string, unknown>) {
    return this.deps.audit.append({
      brandId: this.deps.brandId,
      actor: agentProfile ? `agent:${agentProfile}` : "system",
      action,
      subjectId,
      ...(data ? { data } : {}),
    });
  }
}
