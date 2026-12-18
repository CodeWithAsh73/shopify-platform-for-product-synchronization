import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { PrismaClient, MemberRole } from '@relay/database';

const createInput = z.object({
  name: z.string().trim().min(2).max(100),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/).default('USD'),
}).strict();
const uuid = z.string().uuid();
export type Membership = { organizationId: string; userId: string; role: MemberRole };

export async function findMembership(db: PrismaClient, organizationId: string, userId: string) {
  if (!uuid.safeParse(organizationId).success) return null;
  return db.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } } });
}

export function organizationsRouter(db: PrismaClient): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const memberships = await db.organizationMember.findMany({
      where: { userId: req.identity!.userId },
      include: { organization: true },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ organizations: memberships.map(m => ({ ...m.organization, role: m.role })) });
  });
  router.post('/', async (req, res) => {
    const input = createInput.safeParse(req.body);
    if (!input.success) { res.status(422).json({ code: 'INVALID_INPUT', message: 'Enter a valid name and currency.' }); return; }
    const userId = req.identity!.userId;
    const slug = input.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'workspace';
    const organization = await db.$transaction(async tx => {
      const org = await tx.organization.create({
        data: { ...input.data, slug: slug + '-' + randomBytes(4).toString('hex'),
          members: { create: { userId, role: 'OWNER' } } },
      });
      await tx.auditLog.create({ data: { organizationId: org.id, actorId: userId, action: 'organization.created' } });
      return org;
    });
    res.status(201).json({ organization: { ...organization, role: 'OWNER' } });
  });
  router.get('/:id', async (req, res) => {
    const membership = await findMembership(db, req.params.id, req.identity!.userId);
    if (!membership) { res.status(404).json({ code: 'NOT_FOUND', message: 'Workspace not found.' }); return; }
    const organization = await db.organization.findUniqueOrThrow({ where: { id: membership.organizationId },
      include: { _count: { select: { members: true } } } });
    res.json({ organization: { ...organization, role: membership.role } });
  });
  return router;
}

