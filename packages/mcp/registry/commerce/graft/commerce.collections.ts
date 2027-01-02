/**
 * commerce — the collections (owned code; edit freely).
 *
 * products — file-authoritative: author MDX under content/products/*.mdx
 * orders   — db-authoritative: rows in Postgres via the functions in graft/commerce.ts
 *
 * Kept apart from the functions so the browser can import it: this file holds
 * no functions and no server-only imports. Keep it that way.
 */
import { defineCollection, field } from "@usegraft/core";

/**
 * products — catalog as files. Agents author content/products/<slug>.mdx;
 * git is the version history. Compile projects into content_index.
 */
export const products = defineCollection({
  name: "products",
  description: "Sellable catalog items (file-authoritative). Author under content/products/.",
  fields: {
    title: field.string({ maxLength: 200, description: "Product name." }),
    description: field.text({ maxLength: 2000, description: "Short product description." }),
    priceCents: field.number({
      int: true,
      min: 0,
      max: 100_000_000,
      description: "Price in the smallest currency unit (e.g. cents).",
    }),
    currency: field.string({
      optional: true,
      // Exactly three letters: Intl.NumberFormat throws a RangeError on
      // anything else, and one malformed product used to break the whole
      // catalog page at render time.
      pattern: /^[A-Za-z]{3}$/,
      description: 'ISO currency code (default "USD").',
    }),
    image: field.asset({ optional: true, description: "Product image." }),
    active: field.boolean({
      optional: true,
      description: "When false, placeOrder rejects this product. Default true when omitted.",
    }),
  },
});

/**
 * orders — operational data. Written only through placeOrder / updateOrderStatus /
 * cancelOrder. No content/orders/ folder (AUTHORITY_MISMATCH if files appear).
 */
export const orders = defineCollection({
  name: "orders",
  authority: "db-authoritative",
  description: "Customer orders. Place via placeOrder; admin via list/update/cancel.",
  fields: {
    email: field.string({ maxLength: 320, description: "Buyer email." }),
    items: field.array({
      description: "Line items snapshotted at order time (price locked).",
      of: field.object({
        fields: {
          productSlug: field.string({ maxLength: 200, description: "Catalog product slug." }),
          qty: field.number({ int: true, min: 1, max: 10_000, description: "Quantity (1-10000)." }),
          unitPriceCents: field.number({
            int: true,
            min: 0,
            description: "Unit price at order time.",
          }),
        },
      }),
    }),
    status: field.string({
      description: "pending | paid | cancelled | fulfilled",
    }),
    totalCents: field.number({ int: true, min: 0, description: "Sum of qty * unitPriceCents." }),
  },
});

export const collections = { products, orders };
