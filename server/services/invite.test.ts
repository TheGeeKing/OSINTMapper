import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'crypto';
import type { Invite } from '@prisma/client';
import { createInvite, verifyInvite, consumeInvite, revokeInvite, type InviteStore } from './invite.ts';

/** Faux Prisma en mémoire, limité à la table invite. */
function fauxPrisma() {
  const rows = new Map<string, Invite>();
  const store: InviteStore & { rows: typeof rows } = {
    rows,
    invite: {
      create: async ({ data }) => {
        const r = { usedCount: 0, revokedAt: null, createdAt: new Date(), ...data } as Invite;
        rows.set(r.id, r);
        return r;
      },
      findUnique: async ({ where }) => rows.get(where.id) || null,
      update: async ({ where, data }) => {
        const r = rows.get(where.id)!;
        const inc = data.usedCount as { increment?: number } | undefined;
        if (inc?.increment) r.usedCount += inc.increment;
        if (data.revokedAt) r.revokedAt = data.revokedAt as Date;
        return r;
      },
    },
  };
  return store;
}
let prisma: ReturnType<typeof fauxPrisma>;
beforeEach(() => { prisma = fauxPrisma(); });

describe('invitations', () => {
  it('rôle par défaut : VIEWER', async () => {
    expect((await createInvite(prisma, 'c1', 'u1')).role).toBe('VIEWER');
  });
  it('accorde ANALYST sur demande explicite', async () => {
    expect((await createInvite(prisma, 'c1', 'u1', 'ANALYST')).role).toBe('ANALYST');
  });
  it.each(['OWNER', 'ADMIN', '', null, undefined, 'analyst'])('rétrograde le rôle %j en VIEWER', async (role) => {
    expect((await createInvite(prisma, 'c1', 'u1', role as string)).role).toBe('VIEWER');
  });
  it('ne stocke pas le secret en clair', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    const secret = token.split('.')[1];
    expect(JSON.stringify([...prisma.rows.values()])).not.toContain(secret);
  });
  it('expire dans 7 jours', async () => {
    const { expiresAt } = await createInvite(prisma, 'c1', 'u1');
    const jours = (expiresAt.getTime() - Date.now()) / 86400000;
    expect(jours).toBeGreaterThan(6.99); expect(jours).toBeLessThanOrEqual(7);
  });
  it('un jeton valide se vérifie', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    expect(await verifyInvite(prisma, token, 'c1')).toMatchObject({ caseId: 'c1', role: 'VIEWER' });
  });
  it('refuse une autre enquête', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    expect(await verifyInvite(prisma, token, 'c2')).toBeNull();
  });
  it.each([undefined, null, 42, '', 'sans-point', '.', 'a.', '.b', {}])('refuse le jeton mal formé %j', async (t) => {
    expect(await verifyInvite(prisma, t, 'c1')).toBeNull();
  });
  it('refuse un secret qui ne correspond pas à l’identifiant', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    const [id] = token.split('.');
    expect(await verifyInvite(prisma, `${id}.${crypto.randomBytes(24).toString('base64url')}`, 'c1')).toBeNull();
  });
  it('refuse une invitation révoquée', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    const id = token.split('.')[0];
    expect(await revokeInvite(prisma, id, 'c1')).toBe(true);
    expect(await verifyInvite(prisma, token, 'c1')).toBeNull();
  });
  it('refuse une invitation expirée', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    prisma.rows.get(token.split('.')[0])!.expiresAt = new Date(Date.now() - 1000);
    expect(await verifyInvite(prisma, token, 'c1')).toBeNull();
  });
  it('revokeInvite refuse une autre enquête et un id inconnu', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    expect(await revokeInvite(prisma, token.split('.')[0], 'c2')).toBe(false);
    expect(await revokeInvite(prisma, 'inconnu', 'c1')).toBe(false);
  });
  it('consumeInvite incrémente le compteur', async () => {
    const { token } = await createInvite(prisma, 'c1', 'u1');
    const id = token.split('.')[0];
    await consumeInvite(prisma, id); await consumeInvite(prisma, id);
    expect(prisma.rows.get(id)!.usedCount).toBe(2);
  });
  it('deux invitations ont des jetons distincts', async () => {
    const a = await createInvite(prisma, 'c1', 'u1'); const b = await createInvite(prisma, 'c1', 'u1');
    expect(a.token).not.toBe(b.token);
  });
});
