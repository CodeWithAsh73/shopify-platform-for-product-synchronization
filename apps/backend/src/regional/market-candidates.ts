import { randomUUID } from 'node:crypto';
import type { Prisma } from '@relay/database';
import { generateMarketCopy, marketCopyVersion, marketLocale, marketRegion, supportsMarketRules } from './market-copy.js';

type Product = { id: string; organizationId: string; revision: number; title: string; description: string; archivedAt: Date | null };
type Listing = { id: string; storeId: string; desiredRevision: number; enabled: boolean };

// Called inside the transaction holding the product lock. No external requests occur here.
export async function createMarketCandidates(tx: Prisma.TransactionClient, product: Product, listings: Listing[], actorId: string) {
  if (product.archivedAt || !listings.length) return 0;
  const stores = await tx.store.findMany({ where: { organizationId: product.organizationId,
    id: { in: listings.map(l => l.storeId) }, status: 'connected', contentRegion: { not: null } },
    select: { id: true, contentRegion: true } });
  const regions = new Map(stores.map(s => [s.id, marketRegion.safeParse(s.contentRegion)]));
  const eligible = listings.filter(l => l.enabled && regions.get(l.storeId)?.success);
  if (!eligible.length) return 0;
  const previous = await tx.localizationCandidate.findMany({ where: { organizationId: product.organizationId,
    listingId: { in: eligible.map(l => l.id) }, provider: 'regional-rules', templateVersion: marketCopyVersion, state: 'PENDING' },
    select: { listingId: true, listingRevision: true, locale: true } });
  const source = { title: product.title, description: product.description };
  const data = eligible.flatMap(l => {
    const region = regions.get(l.storeId);
    if (!region?.success || !supportsMarketRules(region.data)) return [];
    const locale = marketLocale(region.data);
    if (previous.some(p => p.listingId === l.id && p.listingRevision === l.desiredRevision && p.locale === locale)) return [];
    const { title, description } = generateMarketCopy(source, region.data);
    return [{ id: randomUUID(), organizationId: product.organizationId, productId: product.id,
      listingId: l.id, productRevision: product.revision, listingRevision: l.desiredRevision,
      locale, templateVersion: marketCopyVersion, provider: 'regional-rules', source, candidate: { title, description }, createdBy: actorId }];
  });
  if (data.length) await tx.localizationCandidate.createMany({ data });
  return data.length;
}
