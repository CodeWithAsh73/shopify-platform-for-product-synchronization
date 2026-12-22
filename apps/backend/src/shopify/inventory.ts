import { z } from 'zod';

export const locationId = z.string().regex(/^gid:\/\/shopify\/Location\/\d+$/);
const itemId = z.string().regex(/^gid:\/\/shopify\/InventoryItem\/\d+$/);
export const inventoryInput = z.object({
  locationId,
  quantities: z.array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(0).max(1000000000) }).strict())
    .min(1).max(100).refine(rows => new Set(rows.map(r => r.variantId)).size === rows.length),
}).strict();
export const inventoryRequest = inventoryInput.extend({ operationId: z.string().uuid() });
export const inventoryPlan = z.array(z.object({
  variantId: z.string().uuid(), itemId, quantity: z.number().int().min(0), expected: z.number().int(),
  activate: z.boolean(), track: z.boolean(),
})).min(1).max(100);
export type InventoryRequest = z.infer<typeof inventoryRequest>;
export type InventoryPlan = z.infer<typeof inventoryPlan>;
