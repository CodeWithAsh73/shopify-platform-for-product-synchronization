import { randomUUID } from 'node:crypto';
import type { Prisma } from '@relay/database';
import { generateMarketCopy, marketCopyVersion, marketLocale, marketRegion, supportsMarketRules } from './market-copy.js';

type Product = { id: string; organizationId: string; revision: number; title: string; description: string; archivedAt: Date | null };
type Listing = { id: string; storeId: string; desiredRevision: number; enabled: boolean };

// Called inside the transaction holding the product lock. No external requests occur here.
export async function createMarketCandidates(tx: Prisma.TransactionClient, product: Product, listings: Listing[], actorId: string) {
  return createMarketCandidateBatch(tx, product.organizationId, listings.map(listing => ({ product, listing })), actorId);
}

export async function createMarketCandidateBatch(tx: Prisma.TransactionClient, organizationId: string,
  targets: { product: Product; listing: Listing }[], actorId: string, expectedRegion?: string) {
  const active = targets.filter(({ product, listing }) => !product.archivedAt && listing.enabled);
  if (!active.length) return 0;
  const stores = await tx.store.findMany({ where: { organizationId,
    id: { in: [...new Set(active.map(({ listing }) => listing.storeId))] }, status: 'connected',
    contentRegion: expectedRegion ?? { not: null } },
    select: { id: true, contentRegion: true } });
  const regions = new Map(stores.map(s => [s.id, marketRegion.safeParse(s.contentRegion)]));
  const eligible = active.filter(({ listing }) => regions.get(listing.storeId)?.success);
  if (!eligible.length) return 0;
  const previous = await tx.localizationCandidate.findMany({ where: { organizationId,
    listingId: { in: eligible.map(({ listing }) => listing.id) }, provider: 'regional-rules', templateVersion: marketCopyVersion },
    select: { listingId: true, listingRevision: true, productRevision: true, locale: true, state: true, source: true } });
  const data = eligible.flatMap(({ product, listing: l }) => {
    const region = regions.get(l.storeId);
    if (!region?.success || !supportsMarketRules(region.data)) return [];
    const locale = marketLocale(region.data);
    const source = { title: product.title, description: product.description };
    if (previous.some(p => p.listingId === l.id && p.locale === locale && p.source &&
      typeof p.source === 'object' && !Array.isArray(p.source) &&
      p.source.title === source.title && p.source.description === source.description &&
      (p.state !== 'PENDING' || (p.listingRevision === l.desiredRevision && p.productRevision === product.revision)))) return [];
    const { title, description } = generateMarketCopy(source, region.data);
    return [{ id: randomUUID(), organizationId: product.organizationId, productId: product.id,
      listingId: l.id, productRevision: product.revision, listingRevision: l.desiredRevision,
      locale, templateVersion: marketCopyVersion, provider: 'regional-rules', source, candidate: { title, description }, createdBy: actorId }];
  });
  if (data.length) await tx.localizationCandidate.createMany({ data });
  return data.length;
}
