import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadFromEnv } from "./config.js";

const cfg = loadFromEnv();
const app = createApp(cfg);

serve({ fetch: app.fetch, port: cfg.port }, (info) => {
  console.log(`Katzen gateway on :${info.port} (base ${cfg.publicBaseUrl})`);
  if (cfg.usingDemoCatalog) console.log("Using the demo catalog: set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_TOKEN for a real store.");
  if (cfg.usingFakePayments) console.log("Using fake payments: set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET for real UPI links.");
});
