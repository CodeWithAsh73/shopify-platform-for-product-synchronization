import { Prisma } from "@relay/database";
import { z } from "zod";

const Decimal = Prisma.Decimal.clone({
  precision: 48,
  rounding: Prisma.Decimal.ROUND_HALF_UP,
});
export const currencyDigits: Record<string, number> = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  INR: 2,
  CAD: 2,
  AUD: 2,
  JPY: 0,
  KWD: 3,
  NZD: 2, SGD: 2, AED: 2, ZAR: 2, CHF: 2, SEK: 2, NOK: 2, DKK: 2,
  PLN: 2, BRL: 2, MXN: 2, CNY: 2, HKD: 2, KRW: 0, THB: 2, IDR: 2,
  MYR: 2, PHP: 2, TWD: 2, SAR: 2, QAR: 2, BHD: 3, OMR: 3,
};
const currency = z
  .string()
  .refine((c) => Object.hasOwn(currencyDigits, c), "Unsupported currency");
const amount = z.string().regex(/^\d{1,14}(\.\d{1,6})?$/);
const factor = z.string().regex(/^\d{1,8}(\.\d{1,10})?$/);
export const policySchema = z
  .object({
    baseCurrency: currency,
    currency,
    rate: factor.refine((v) => new Decimal(v).gt(0)),
    source: z.string().trim().min(1).max(120),
    observedAt: z.string().datetime(),
    fixed: amount,
    percent: factor,
    rounding: z.enum(["HALF_UP", "UP", "DOWN"]),
  })
  .strict()
  .refine(
    (p) => p.baseCurrency !== p.currency || new Decimal(p.rate).eq(1),
    "Same currency requires rate 1",
  );
export type Policy = z.infer<typeof policySchema> & { version: number };
export function policySnapshot(value: unknown): Policy | null {
  if (!value || typeof value !== "object") return null;
  const { version, ...fields } = value as Record<string, unknown>;
  const parsed = policySchema.safeParse(fields);
  return parsed.success &&
    typeof version === "number" &&
    Number.isInteger(version) &&
    version > 0
    ? { ...parsed.data, version }
    : null;
}
export function calculatePrice(base: string, policy: Policy): string | null {
  const p = policySnapshot(policy);
  if (!p || !amount.safeParse(base).success) return null;
  const digits = currencyDigits[p.currency];
  if (digits === undefined) return null;
  const result = new Decimal(base)
    .mul(p.rate)
    .mul(new Decimal(1).plus(new Decimal(p.percent).div(100)))
    .plus(p.fixed)
    .toDecimalPlaces(
      digits,
      p.rounding === "UP"
        ? Decimal.ROUND_CEIL
        : p.rounding === "DOWN"
          ? Decimal.ROUND_DOWN
          : Decimal.ROUND_HALF_UP,
    );
  if (result.gte("100000000000000")) return null;
  return result.toFixed(6);
}
