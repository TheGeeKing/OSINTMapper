import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
vi.mock('@prisma/client', async () => (await import('../testing/fakePrisma.ts')).prismaMock());
vi.mock('../ws/yjs.ts', () => ({ closeYjsRoom: () => 0, reconnectYjsUser: () => 0, resumeRoom: async () => true }));
vi.mock('../ws/custom.ts', () => ({ expulserDeLaSalle: () => 0 }));
vi.mock('../services/snapshots.ts', () => ({ createSnapshot: async () => null, maybeAutoSnapshot: async () => null, listSnapshots: async () => [], restoreSnapshot: async () => ({}), deleteSnapshots: async () => {} }));
const { db, reset } = await import('../testing/fakePrisma.ts');
const { serve, addUser, addCase, grant } = await import('../testing/http.ts');
const { setSessionKey, getSessionKey, clearSessionKeys } = await import('../services/sessionKeys.ts');
const router = (await import('./cases.ts')).default;

let s: { close: any; call: any; }, owner: { id: any; username?: string; displayName?: string; passwordHash?: string; role?: string; active?: boolean; protected?: boolean; tokenVersion?: number; createdAt?: Date; }, analyst: { id: any; username?: string; displayName?: string; passwordHash?: string; role?: string; active?: boolean; protected?: boolean; tokenVersion?: number; createdAt?: Date; }, viewer: { id: any; username?: string; displayName?: string; passwordHash?: string; role?: string; active?: boolean; protected?: boolean; tokenVersion?: number; createdAt?: Date; }, outsider: { id: any; active: any; username?: string; displayName?: string; passwordHash?: string; role?: string; protected?: boolean; tokenVersion?: number; createdAt?: Date; }, c: { id: any; status: any; encrypted: any; title?: string; tags?: string; settings?: null; description?: null; createdAt?: Date; };
beforeAll(async () => { s = await serve('/api/cases', router); });
afterAll(() => s.close());
beforeEach(() => {
  reset();
  owner = addUser({ username: 'owner' }); analyst = addUser({ username: 'an' }); viewer = addUser({ username: 'vw', role: 'VIEWER' }); outsider = addUser({ username: 'out' });
  c = addCase(owner.id); grant(c.id, analyst.id, 'ANALYST'); grant(c.id, viewer.id, 'VIEWER');
});
const url = (p = '') => `/api/cases/${c.id}${p}`;

describe('accès aux enquêtes', () => {
  it('404 (jamais 403) pour un non-membre', async () => {
    for (const [m, p] of [['GET', ''], ['GET', '/export'], ['POST', '/ws-ticket'], ['POST', '/unlock']]) {
      expect((await s.call(m, url(p), { as: outsider, body: {} })).status).toBe(404);
    }
  });
  it('404 pour une enquête supprimée ou inconnue', async () => {
    expect((await s.call('GET', '/api/cases/nope', { as: owner })).status).toBe(404);
    c.status = 'DELETED';
    expect((await s.call('GET', url(), { as: owner })).status).toBe(404);
  });
  it('401 sans session', async () => { expect((await s.call('GET', url())).status).toBe(401); });
  it('un admin accède sans être membre', async () => {
    const a = addUser({ role: 'ADMIN' });
    expect((await s.call('GET', url(), { as: a })).status).toBe(200);
  });
  it('la liste ne montre que les enquêtes accessibles', async () => {
    addCase(addUser().id, { title: 'autre' });
    const r = await s.call('GET', '/api/cases', { as: analyst });
    expect(r.body.map((x: any) => x.id)).toEqual([c.id]);
  });
  it('un admin voit tout, hors supprimées', async () => {
    addCase(null, { status: 'DELETED' }); addCase(null);
    const a = addUser({ role: 'ADMIN' });
    expect((await s.call('GET', '/api/cases', { as: a })).body).toHaveLength(2);
  });
});

describe('rôles sur les routes d’écriture', () => {
  it('un VIEWER ne peut ni sauvegarder, ni modifier, ni supprimer', async () => {
    expect((await s.call('POST', url('/save'), { as: viewer, body: {} })).status).toBe(403);
    expect((await s.call('PUT', url(), { as: viewer, body: { title: 'x' } })).status).toBe(403);
    expect((await s.call('DELETE', url(), { as: viewer })).status).toBe(403);
  });
  it('un ANALYST ne peut pas supprimer ni gérer les accès', async () => {
    expect((await s.call('DELETE', url(), { as: analyst })).status).toBe(403);
    expect((await s.call('POST', url('/access'), { as: analyst, body: { userId: outsider.id } })).status).toBe(403);
  });
  it('un VIEWER ne crée pas d’invitation', async () => {
    expect((await s.call('POST', url('/invite'), { as: viewer })).status).toBe(403);
  });
  it('un ANALYST plateforme-VIEWER ne crée pas d’enquête', async () => {
    expect((await s.call('POST', '/api/cases', { as: viewer, body: { title: 'x' } })).status).toBe(403);
  });
});

describe('PUT /:id (métadonnées)', () => {
  it.each([
    [{ title: '' }, 'title_required'], [{ title: 'x'.repeat(201) }, 'title_required'], [{ title: 5 }, 'title_required'],
    [{ description: 'x'.repeat(10001) }, 'bad_description'], [{ tags: 'a' }, 'bad_tags'], [{ tags: Array(51).fill('a') }, 'bad_tags'],
    [{ status: 'DELETED' }, 'bad_status'], [{ status: 'nope' }, 'bad_status'],
  ])('refuse %j', async (body, code) => {
    const r = await s.call('PUT', url(), { as: owner, body });
    expect(r.status).toBe(400); expect(r.body.code).toBe(code);
  });
  it('accepte une mise à jour valide', async () => {
    expect((await s.call('PUT', url(), { as: analyst, body: { title: ' Neuf ', status: 'ARCHIVED', tags: ['a'] } })).status).toBe(200);
    expect(db.case[0]).toMatchObject({ title: 'Neuf', status: 'ARCHIVED' });
  });
});

describe('POST /:id/access', () => {
  it('accorde VIEWER par défaut', async () => {
    const r = await s.call('POST', url('/access'), { as: owner, body: { userId: outsider.id } });
    expect(r.body.role).toBe('VIEWER');
  });
  it('ne peut pas créer un second propriétaire', async () => {
    expect((await s.call('POST', url('/access'), { as: owner, body: { userId: outsider.id, role: 'OWNER' } })).body.role).toBe('VIEWER');
  });
  it('ne peut PAS rétrograder le propriétaire', async () => {
    const r = await s.call('POST', url('/access'), { as: owner, body: { userId: owner.id, role: 'VIEWER' } });
    expect(r.status).toBe(409);
    expect(db.caseAccess.find(a => a.userId === owner.id)!.role).toBe('OWNER');
  });
  it('404 pour un utilisateur inconnu ou désactivé', async () => {
    expect((await s.call('POST', url('/access'), { as: owner, body: { userId: 'zzz' } })).status).toBe(404);
    outsider.active = false;
    expect((await s.call('POST', url('/access'), { as: owner, body: { userId: outsider.id } })).status).toBe(404);
  });
  it.each([{}, { userId: 5 }, { userId: { a: 1 } }])('400 pour %j', async (body) => {
    expect((await s.call('POST', url('/access'), { as: owner, body })).status).toBe(400);
  });
  it('changer un rôle existant', async () => {
    await s.call('POST', url('/access'), { as: owner, body: { userId: viewer.id, role: 'ANALYST' } });
    expect(db.caseAccess.find(a => a.userId === viewer.id)!.role).toBe('ANALYST');
  });
});

describe('DELETE /:id/access/:userId', () => {
  it('retire un membre', async () => {
    expect((await s.call('DELETE', url(`/access/${viewer.id}`), { as: owner })).status).toBe(200);
    expect(db.caseAccess.some(a => a.userId === viewer.id)).toBe(false);
  });
  it('refuse de retirer le propriétaire', async () => {
    expect((await s.call('DELETE', url(`/access/${owner.id}`), { as: owner })).body.code).toBe('owner_not_removable');
  });
  it('404 si non membre, 409 explicite pour un admin plateforme', async () => {
    expect((await s.call('DELETE', url(`/access/${outsider.id}`), { as: owner })).status).toBe(404);
    const a = addUser({ role: 'ADMIN' });
    expect((await s.call('DELETE', url(`/access/${a.id}`), { as: owner })).status).toBe(409);
  });
});

describe('invitations et join', () => {
  it('l’invitation est toujours en lecture seule', async () => {
    const r = await s.call('POST', url('/invite'), { as: owner, body: { role: 'OWNER' } });
    expect(r.body.role).toBe('VIEWER');
  });
  it('rejoindre avec une invitation valide → VIEWER', async () => {
    const { token } = (await s.call('POST', url('/invite'), { as: owner })).body;
    const r = await s.call('POST', url('/join'), { as: outsider, body: { invite: token } });
    expect(r.body).toMatchObject({ ok: true, role: 'VIEWER', alreadyMember: false });
    expect(db.invite[0].usedCount).toBe(1);
  });
  it('sans invitation : 403 et journal', async () => {
    expect((await s.call('POST', url('/join'), { as: outsider, body: {} })).status).toBe(403);
    expect(db.auditLog.map(l => l.action)).toContain('case:join:denied');
    expect(db.caseAccess.some(a => a.userId === outsider.id)).toBe(false);
  });
  it('invitation d’une autre enquête refusée', async () => {
    const other = addCase(owner.id);
    const { token } = (await s.call('POST', `/api/cases/${other.id}/invite`, { as: owner })).body;
    expect((await s.call('POST', url('/join'), { as: outsider, body: { invite: token } })).status).toBe(403);
  });
  it('invitation révoquée refusée', async () => {
    const { token } = (await s.call('POST', url('/invite'), { as: owner })).body;
    await s.call('DELETE', url(`/invites/${token.split('.')[0]}`), { as: owner });
    expect((await s.call('POST', url('/join'), { as: outsider, body: { invite: token } })).status).toBe(403);
  });
  it('un membre existant garde son rôle', async () => {
    const r = await s.call('POST', url('/join'), { as: analyst, body: {} });
    expect(r.body).toMatchObject({ role: 'ANALYST', alreadyMember: true });
  });
  it('join d’une enquête supprimée : 404', async () => {
    c.status = 'DELETED';
    expect((await s.call('POST', url('/join'), { as: outsider, body: {} })).status).toBe(404);
  });
  it('la liste des invitations n’expose jamais le secret', async () => {
    const { token } = (await s.call('POST', url('/invite'), { as: owner })).body;
    const r = await s.call('GET', url('/invites'), { as: owner });
    expect(JSON.stringify(r.body)).not.toContain(token.split('.')[1]);
    expect(r.body).toHaveLength(1);
  });
  it('révoquer une invitation inconnue : 404', async () => {
    expect((await s.call('DELETE', url('/invites/zzz'), { as: owner })).status).toBe(404);
  });
});

describe('création', () => {
  it('title requis', async () => { expect((await s.call('POST', '/api/cases', { as: owner, body: {} })).status).toBe(400); });
  it('chiffré : mot de passe requis et assez long', async () => {
    expect((await s.call('POST', '/api/cases', { as: owner, body: { title: 'x', encrypted: true } })).body.code).toBe('password_required_encrypted');
    expect((await s.call('POST', '/api/cases', { as: owner, body: { title: 'x', encrypted: true, encryptionPassword: 'court' } })).body.code).toBe('password_too_short_encryption');
  });
});

describe('unlock / get chiffré', () => {
  beforeEach(() => { c.encrypted = true; clearSessionKeys(c.id); });
  it('GET sans clé : needsUnlock, sans données', async () => {
    const r = await s.call('GET', url(), { as: owner });
    expect(r.body.needsUnlock).toBe(true); expect(r.body.entities).toBeUndefined();
  });
  it('unlock sans mot de passe : 400', async () => {
    expect((await s.call('POST', url('/unlock'), { as: owner, body: {} })).status).toBe(400);
  });
  it('unlock sur une enquête non chiffrée : 400', async () => {
    c.encrypted = false;
    expect((await s.call('POST', url('/unlock'), { as: owner, body: { password: 'x' } })).status).toBe(400);
  });
  it('save sans clé : 403 session_expired', async () => {
    expect((await s.call('POST', url('/save'), { as: owner, body: {} })).body.code).toBe('session_expired');
  });
  it('la clé d’un utilisateur ne sert pas à un autre', async () => {
    setSessionKey(c.id, owner.id, 'pw');
    expect(getSessionKey(c.id, analyst.id)).toBeNull();
    expect((await s.call('GET', url(), { as: analyst })).body.needsUnlock).toBe(true);
  });
});
