import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@relay/database';
import { createMarketCandidates } from '../apps/backend/src/regional/market-candidates.js';

describe('market copy generation', () => {
  const product = {
    id: 'product', organizationId: 'org', revision: 3,
    title: 'Gray cell phone', description: 'A gray cell phone.', archivedAt: null,
  };
  const listing = { id: 'listing', storeId: 'store', desiredRevision: 7, enabled: true };

  it('skips previously reviewed source copy after a listing revision changes', async () => {
    const createMany = vi.fn();
    const tx = {
      store: { findMany: vi.fn().mockResolvedValue([{ id: 'store', contentRegion: 'IN' }]) },
      localizationCandidate: {
        findMany: vi.fn().mockResolvedValue([{
          listingId: 'listing', locale: 'en-IN', state: 'APPROVED', listingRevision: 6, productRevision: 3,
          source: { title: product.title, description: product.description },
        }]),
        createMany,
      },
    } as unknown as Prisma.TransactionClient;

    expect(await createMarketCandidates(tx, product, [listing], 'actor')).toBe(0);
    expect(createMany).not.toHaveBeenCalled();

    expect(await createMarketCandidates(tx, { ...product, title: 'Gray tablet' }, [listing], 'actor')).toBe(1);
    expect(createMany).toHaveBeenCalledOnce();
  });
});
