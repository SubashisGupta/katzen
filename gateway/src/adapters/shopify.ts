import { rupeesToPaise, type CatalogPort, type CatalogVariant } from "../core/types.js";

export interface ShopifyConfig {
  /** e.g. "my-brand.myshopify.com" */
  shopDomain: string;
  adminAccessToken: string;
  apiVersion: string;
  fetch?: typeof fetch;
}

const VARIANTS_QUERY = /* GraphQL */ `
  query KatzenVariants($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        title
        price
        availableForSale
        inventoryQuantity
        image { url }
        product { title }
      }
    }
  }
`;

interface VariantNode {
  id: string;
  title: string;
  price: string;
  availableForSale: boolean;
  inventoryQuantity: number | null;
  image: { url: string } | null;
  product: { title: string };
}

/** Reads variants from the Shopify Admin GraphQL API. Prices are INR. */
export class ShopifyCatalog implements CatalogPort {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly cfg: ShopifyConfig) {
    this.fetchImpl = cfg.fetch ?? fetch;
  }

  async getVariants(ids: string[]): Promise<Map<string, CatalogVariant>> {
    const wanted = [...new Set(ids)].filter((id) => id.startsWith("gid://shopify/ProductVariant/"));
    const out = new Map<string, CatalogVariant>();
    if (wanted.length === 0) return out;

    const res = await this.fetchImpl(
      `https://${this.cfg.shopDomain}/admin/api/${this.cfg.apiVersion}/graphql.json`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": this.cfg.adminAccessToken },
        body: JSON.stringify({ query: VARIANTS_QUERY, variables: { ids: wanted } }),
      },
    );
    if (!res.ok) throw new Error(`Shopify API returned ${res.status}`);
    const json = (await res.json()) as { data?: { nodes: (VariantNode | null)[] }; errors?: unknown };
    if (json.errors) throw new Error(`Shopify API error: ${JSON.stringify(json.errors)}`);

    for (const node of json.data?.nodes ?? []) {
      if (!node?.id) continue;
      out.set(node.id, {
        id: node.id,
        title: node.title === "Default Title" ? node.product.title : `${node.product.title} - ${node.title}`,
        price: rupeesToPaise(node.price),
        currency: "INR",
        availableForSale: node.availableForSale,
        ...(node.inventoryQuantity !== null ? { inventory: node.inventoryQuantity } : {}),
        ...(node.image?.url ? { imageUrl: node.image.url } : {}),
      });
    }
    return out;
  }
}
