import { describe, expect, it, vi } from 'vitest';
import { generateMarketCopy, marketLocale, marketRegion, supportsMarketRules } from '../apps/backend/src/regional/market-copy.js';
import { createMarketCandidates } from '../apps/backend/src/regional/market-candidates.js';
import type { Prisma } from '../packages/database/src/index.js';

describe('regional product copy', () => {
  it('rewrites the hoodie example for India and preserves its supplied features', () => {
    const source = { title: 'Unisex Cotton Pullover Hoodie',
      description: 'Soft cotton pullover hoodie with a front kangaroo pocket, adjustable drawstring hood and ribbed cuffs.' };
    expect(generateMarketCopy(source, 'IN')).toEqual({
      title: 'Unisex Cotton Hooded Pullover Sweatshirt',
      description: 'This soft cotton hooded pullover sweatshirt features a front kangaroo pocket, adjustable drawstring hood and ribbed cuffs.',
      keywords: ['hooded pullover sweatshirt'],
    });
    expect(generateMarketCopy(source, 'US').description)
      .toBe('This soft cotton pullover hoodie features a front kangaroo pocket, adjustable drawstring hood and ribbed cuffs.');
    expect(generateMarketCopy({ title: 'White Canvas Sneakers', description: '' }, 'IN').title)
      .toBe('White Canvas Casual Shoes');
  });
  it('uses regional terminology while retaining product facts', () => {
    const source = { title: 'Blue mobile phone', description: 'A 256 GB mobile phone in grey.' };
    expect(generateMarketCopy(source, 'US')).toEqual({ title: 'Blue cell phone',
      description: 'A 256 GB cell phone in gray.', keywords: ['cell phone', 'gray'] });
    expect(generateMarketCopy(source, 'IN').title).toBe(source.title);
    expect(generateMarketCopy({ title: 'Cotton trousers', description: '' }, 'US').description).toBe('Cotton pants');
    expect(generateMarketCopy({ title: 'Cotton pants', description: '' }, 'IN').title).toBe('Cotton trousers');
    expect(generateMarketCopy({ title: 'Sweatpants', description: '' }, 'IN').title).toBe('Sweatpants');
    expect(marketLocale('IN')).toBe('en-IN');
    expect(marketRegion.safeParse('USD').success).toBe(false);
    expect(generateMarketCopy({ title: 'Gray cell phone', description: '' }, 'GB').title).toBe('Grey mobile phone');
    expect(marketLocale('JP')).toBe('ja-JP');
    expect(supportsMarketRules('JP')).toBe(false);
  });
  it('creates separate pending candidates for configured stores and skips duplicates', async () => {
    const createMany = vi.fn(async () => ({ count: 2 }));
    const tx = { store: { findMany: async () => [{ id: 'us', contentRegion: 'US' }, { id: 'in', contentRegion: 'IN' }] },
      localizationCandidate: { findMany: async () => [{
        listingId: 'old', listingRevision: 1, productRevision: 2, locale: 'en-US', state: 'PENDING',
        source: { title: 'Mobile phone', description: '256 GB' },
      }], createMany } };
    const product = { id: 'p', organizationId: 'org', revision: 2, title: 'Mobile phone', description: '256 GB', archivedAt: null };
    const listings = ['us', 'in', 'old'].map(id => ({ id, storeId: id === 'old' ? 'us' : id, desiredRevision: 1, enabled: true }));
    expect(await createMarketCandidates(tx as unknown as Prisma.TransactionClient, product, listings, 'actor')).toBe(2);
    const data = (createMany.mock.calls as unknown as [{ data: { locale: string; candidate: { title: string } }[] }][])[0]![0].data;
    expect(data.map(c => [c.locale, c.candidate.title])).toEqual([['en-US', 'Cell phone'], ['en-IN', 'Mobile phone']]);
  });
});
