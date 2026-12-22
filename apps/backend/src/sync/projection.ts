import { z } from "zod";

const draft = z.object({
  id: z.string().uuid(),
  storeId: z.string().uuid(),
  productId: z.string().uuid(),
  desiredRevision: z.number().int(),
  productRevision: z.number().int(),
  publicationState: z.literal("DRAFT"),
  currency: z.string(),
  title: z.string(),
  description: z.string(),
  optionNames: z.array(z.string()).optional(),
  variants: z
    .array(
      z.object({
        id: z.string().uuid(),
        label: z.string(),
        optionValues: z.array(z.string()).optional(),
        sku: z.string(),
        price: z
          .string()
          .regex(/^\d{1,14}\.\d{6}$/)
          .nullable(),
      }),
    )
    .min(1),
});
export type Document = {
  status: "DRAFT" | "ARCHIVED";
  title: string;
  description: string;
  currency: string;
  optionNames?: string[];
  variantOrder?: string[];
  variants: Record<
    string,
    { externalId: string; label: string; sku: string; price: string; optionValues?: string[] }
  >;
};
export type Destination = {
  organizationId: string;
  storeId: string;
  listingId: string;
  productId: string;
  revision: number;
  productRevision: number;
  applied: number;
  enabled: boolean;
  archived: boolean;
  connected: boolean;
  authorized: boolean;
  currency: string;
  snapshot: unknown;
  checkOnly: boolean;
};
export type Remote = {
  externalId: string;
  revision: number;
  document: Document;
};
export type Result =
  | "VERIFIED"
  | "MATCHED"
  | "DRIFTED"
  | "PAUSED"
  | "ARCHIVED"
  | "OFFLINE"
  | "ACCESS"
  | "PRICING"
  | "INVALID"
  | "SUPERSEDED"
  | "MISSING"
  | "RATE_LIMIT"
  | "TIMEOUT"
  | "UNAVAILABLE";
export type Projection = { result: Result; write?: Remote };
export function project(d: Destination, remote: Remote | null): Projection {
  if (!d.authorized) return { result: "ACCESS" };
  if (!d.archived && !d.enabled) return { result: "PAUSED" };
  if (!d.connected) return { result: "OFFLINE" };
  const externalId = "mock-product-" + d.listingId;
  if (
    remote &&
    (remote.externalId !== externalId || remote.revision > d.revision)
  )
    return { result: "DRIFTED" };
  if (!remote && d.applied > 0) return { result: "MISSING" };
  if (d.archived) {
    if (!remote || remote.document.status === "ARCHIVED")
      return { result: "ARCHIVED" };
    if (d.checkOnly) return { result: "DRIFTED" };
    return {
      result: "ARCHIVED",
      write: {
        externalId,
        revision: d.revision,
        document: { ...remote.document, status: "ARCHIVED" },
      },
    };
  }
  const parsed = draft.safeParse(d.snapshot);
  if (!parsed.success) return { result: "INVALID" };
  const s = parsed.data;
  if (
    s.id !== d.listingId ||
    s.storeId !== d.storeId ||
    s.productId !== d.productId ||
    s.desiredRevision !== d.revision ||
    s.productRevision !== d.productRevision
  )
    return { result: "INVALID" };
  if (s.currency !== d.currency) return { result: "PRICING" };
  const old = remote?.document;
  const variants = { ...old?.variants };
  const variantOrder = [...s.variants.map(v => v.id),
    ...(old?.variantOrder ?? Object.keys(variants)).filter(id => !s.variants.some(v => v.id === id))];
  let matched =
    remote?.revision === d.revision &&
    old?.title === s.title &&
    old.description === s.description &&
    old.currency === s.currency &&
    JSON.stringify(old.optionNames) === JSON.stringify(s.optionNames) &&
    JSON.stringify(old.variantOrder) === JSON.stringify(variantOrder) &&
    old.status === "DRAFT";
  for (const v of s.variants) {
    if (v.price === null) return { result: "PRICING" };
    const key = "mock-variant-" + s.id + "-" + v.id;
    const previous = variants[v.id];
    if (previous && previous.externalId !== key) return { result: "DRIFTED" };
    if (
      !previous ||
      previous.label !== v.label ||
      JSON.stringify(previous.optionValues) !== JSON.stringify(v.optionValues) ||
      previous.sku !== v.sku ||
      previous.price !== v.price
    )
      matched = false;
    variants[v.id] = {
      externalId: key,
      label: v.label,
      sku: v.sku,
      price: v.price,
      ...(v.optionValues ? { optionValues: v.optionValues } : {}),
    };
  }
  if (matched) return { result: "MATCHED" };
  if (d.checkOnly) return { result: "DRIFTED" };
  return {
    result: "VERIFIED",
    write: {
      externalId,
      revision: d.revision,
      document: {
        title: s.title,
        description: s.description,
        currency: s.currency,
        ...(s.optionNames ? { optionNames: s.optionNames } : {}),
        variantOrder,
        status: "DRAFT",
        variants,
      },
    },
  };
}
export function outcome(
  result: Result,
  attempt: number,
  random = Math.random(),
) {
  const transient = ["RATE_LIMIT", "TIMEOUT", "UNAVAILABLE"].includes(result);
  const state = transient
    ? attempt >= 5
      ? "FAILED"
      : "RETRY"
    : ["VERIFIED", "MATCHED"].includes(result)
      ? "SYNCED"
      : ["DRIFTED", "MISSING"].includes(result)
        ? "DRIFTED"
        : ["PAUSED", "ARCHIVED", "SUPERSEDED"].includes(result)
          ? result
          : "BLOCKED";
  const delay =
    state === "RETRY" ? Math.ceil((10 + random * 5) * 2 ** (attempt - 1)) : 0;
  return { state, delay };
}
