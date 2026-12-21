import { afterEach, expect, it, vi } from 'vitest';
import { referenceRate } from '../apps/backend/src/regional/exchange-rate.js';
import { calculatePrice, type Policy } from '../apps/backend/src/regional/money.js';

afterEach(() => vi.unstubAllGlobals());
it('loads a dated reference rate for the requested pair', async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ base: 'USD', quote: 'INR', date: '2025-01-01', rate: 83.25 })));
  vi.stubGlobal('fetch', fetch);
  expect(await referenceRate('USD', 'INR')).toEqual({ rate: '83.25', source: 'Frankfurter reference rate', observedAt: '2025-01-01T00:00:00.000Z' });
  expect(fetch).toHaveBeenCalledWith('https://api.frankfurter.dev/v2/rate/USD/INR', expect.any(Object));
});
it('rejects mismatched rates and avoids external requests for the same currency', async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ base: 'EUR', quote: 'INR', date: '2025-01-01', rate: 83 })));
  vi.stubGlobal('fetch', fetch);
  await expect(referenceRate('USD', 'INR')).rejects.toMatchObject({ code: 'RATE_UNAVAILABLE' });
  expect((await referenceRate('USD', 'USD')).rate).toBe('1');
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('converts each variant with the saved rate and markup', () => {
  const policy: Policy = { baseCurrency: 'USD', currency: 'INR', rate: '80', source: 'test', observedAt: '2025-01-01T00:00:00.000Z',
    fixed: '5', percent: '10', rounding: 'HALF_UP', version: 1 };
  expect(['10', '20'].map(price => calculatePrice(price, policy))).toEqual(['885.000000', '1765.000000']);
});
