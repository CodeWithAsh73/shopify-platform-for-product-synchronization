import { z } from 'zod';
import { CatalogError } from '../catalog-error.js';
import { currencyDigits } from './money.js';

const responseSchema = z.object({ base: z.string(), quote: z.string(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rate: z.number().finite().positive() });
export async function referenceRate(base: string, quote: string) {
  if (!Object.hasOwn(currencyDigits, base) || !Object.hasOwn(currencyDigits, quote))
    throw new CatalogError(422, 'CURRENCY', 'This currency is not supported for automatic conversion.');
  if (base === quote) return { rate: '1', source: 'Same currency', observedAt: new Date().toISOString() };
  try {
    const res = await fetch('https://api.frankfurter.dev/v2/rate/' + base + '/' + quote, {
      redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw Error();
    const data = responseSchema.parse(await res.json());
    if (data.base !== base || data.quote !== quote || data.rate >= 100000000) throw Error();
    const observed = new Date(data.date + 'T00:00:00.000Z');
    const rate = data.rate.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
    if (!Number.isFinite(+observed) || +observed > Date.now() || Number(rate) <= 0) throw Error();
    return { rate, source: 'Frankfurter reference rate', observedAt: observed.toISOString() };
  } catch {
    throw new CatalogError(503, 'RATE_UNAVAILABLE', 'Reference rate unavailable. Enter a verified rate manually or retry.');
  }
}
