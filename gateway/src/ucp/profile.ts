import type { ProfileBusinessSchema } from "@ucp-js/sdk";

/** UCP release this gateway implements. Matches @ucp-js/sdk 20260825.x. */
export const UCP_VERSION = "2026-08-25";

const spec = (path: string) => `https://ucp.dev/${UCP_VERSION}/${path}`;

/**
 * The business profile served at /.well-known/ucp. Agents read it to learn
 * which capabilities and transports this store supports.
 *
 * No inline payment handler is declared yet: Indian buyers pay by UPI on a
 * hosted Razorpay page reached through `continue_url` (see ADR 0002).
 */
export function businessProfile(baseUrl: string): ProfileBusinessSchema {
  const root = baseUrl.replace(/\/$/, "");
  return {
    ucp: {
      version: UCP_VERSION,
      services: {
        "dev.ucp.shopping": [
          {
            version: UCP_VERSION,
            spec: spec("specification/overview"),
            transport: "rest",
            endpoint: root,
            schema: spec("services/shopping/rest.openapi.json"),
          },
        ],
      },
      capabilities: {
        "dev.ucp.shopping.checkout": [
          {
            version: UCP_VERSION,
            spec: spec("specification/shopping/checkout"),
            schema: spec("schemas/shopping/checkout.json"),
          },
        ],
      },
      payment_handlers: {},
    },
  };
}
