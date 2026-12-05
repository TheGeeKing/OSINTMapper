import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
vi.mock('@prisma/client', async () => (await import('../testing/fakePrisma.ts')).prismaMock());
const { db, reset } = await import('../testing/fakePrisma.ts');
const { serve, addUser, addCase, grant } = await import('../testing/http.ts');
const router = (await import('./users.ts')).default;

let s: { close: any; call: any; }, admin: { tokenVersion: any; id: any; username?: string; displayName?: string; passwordHash?: string; role?: string; active?: boolean; protected?: boolean; createdAt?: Date; };
beforeAll(async () => { s = await serve('/api/users', router); });
afterAll(() => s.close());
beforeEach(() => { reset(); admin = addUser({ username: 'admin', role: 'ADMIN' }); });

describe('/api/users - contrôle d’accès', () => {
  it('401 sans session', async () => { expect((await s.call('GET', '/api/users')).status).toBe(401); });
  it('401 avec un jeton invalide', async () => { expect((await s.call('GET', '/api/users', { token: 'zzz' })).status).toBe(401); });
  it.each(['ANALYST', 'VIEWER'])('403 pour %s', async (role) => {
    const u = addUser({ role });
    expect((await s.call('GET', '/api/users', { as: u })).status).toBe(403);
    expect((await s.call('POST', '/api/users', { as: u, body: { username: 'abc', password: 'x'.repeat(12) } })).status).toBe(403);
  });
  it('401 si le compte est désactivé', async () => {
    const u = addUser({ role: 'ADMIN', active: false });
    expect((await s.call('GET', '/api/users', { as: u })).status).toBe(401);
  });
  it('401 si les sessions ont été révoquées (tokenVersion)', async () => {
    const stale = { ...admin };
    admin.tokenVersion = 3;
    expect((await s.call('GET', '/api/users', { as: stale })).status).toBe(401);
  });
  it('200 pour un admin, sans fuite du hash', async () => {
    const r = await s.call('GET', '/api/users', { as: admin });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain('passwordHash');
  });
});

describe('POST /api/users', () => {
  const ok = { username: 'alice', password: 'un-mot-de-passe-long' };
  it('crée un ANALYST par défaut', async () => {
    const r = await s.call('POST', '/api/users', { as: admin, body: ok });
    expect(r.status).toBe(200); expect(r.body.role).toBe('ANALYST');
    expect(db.user.find(u => u.username === 'alice')!.passwordHash).not.toBe(ok.password);
  });
  it.each([
    [{ username: 'ab', password: 'x'.repeat(12) }, 'username_too_short'],
    [{ username: 'alice', password: 'court' }, 'password_too_short'],
    [{ username: 'alice' }, 'credentials_required'],
    [{ password: 'x'.repeat(12) }, 'credentials_required'],
    [{ username: 'alice', password: 'x'.repeat(12), role: 'ROOT' }, 'bad_role'],
    [{ username: { a: 1 }, password: 'x'.repeat(12) }, 'credentials_required'],
    [{ username: 'alice', password: ['x'.repeat(12)] }, 'credentials_required'],
  ])('refuse %j', async (body, code) => {
    const r = await s.call('POST', '/api/users', { as: admin, body });
    expect(r.status).toBe(400); expect(r.body.code).toBe(code);
  });
  it('409 si le nom existe', async () => {
    await s.call('POST', '/api/users', { as: admin, body: ok });
    expect((await s.call('POST', '/api/users', { as: admin, body: ok })).status).toBe(409);
  });
});

describe('garde-fous administrateur', () => {
  it('on ne se rétrograde pas soi-même', async () => {
    addUser({ role: 'ADMIN' });
    const r = await s.call('PUT', `/api/users/${admin.id}/role`, { as: admin, body: { role: 'VIEWER' } });
    expect(r.body.code).toBe('self_demote');
  });
  it('on ne désactive pas son propre compte', async () => {
    expect((await s.call('PUT', `/api/users/${admin.id}/toggle`, { as: admin })).body.code).toBe('self_deactivate');
  });
  it('on ne se supprime pas', async () => {
    expect((await s.call('DELETE', `/api/users/${admin.id}`, { as: admin })).body.code).toBe('self_delete');
  });
  it('le compte protégé est intouchable', async () => {
    const p = addUser({ role: 'ADMIN', protected: true });
    for (const [m, u, b] of [['PUT', `/${p.id}/role`, { role: 'VIEWER' }], ['PUT', `/${p.id}/toggle`], ['DELETE', `/${p.id}`]]) {
      const r = await s.call(m, '/api/users' + u, { as: admin, body: b });
      expect(r.status).toBe(409); expect(r.body.code).toBe('protected_account');
    }
  });
  it('rétrograder un admin alors qu’un autre existe est accepté', async () => {
    const second = addUser({ role: 'ADMIN' });
    expect((await s.call('PUT', `/api/users/${second.id}/role`, { as: admin, body: { role: 'VIEWER' } })).status).toBe(200);
    expect(db.user.find(u => u.id === second.id)!.role).toBe('VIEWER');
  });
  it('rôle invalide refusé', async () => {
    const u = addUser();
    expect((await s.call('PUT', `/api/users/${u.id}/role`, { as: admin, body: { role: 'GOD' } })).status).toBe(400);
  });
  it('toggle : 404 si inconnu, bascule sinon', async () => {
    expect((await s.call('PUT', '/api/users/nope/toggle', { as: admin })).status).toBe(404);
    const u = addUser();
    expect((await s.call('PUT', `/api/users/${u.id}/toggle`, { as: admin })).body.active).toBe(false);
    expect((await s.call('PUT', `/api/users/${u.id}/toggle`, { as: admin })).body.active).toBe(true);
  });
});

describe('réinitialisation et suppression', () => {
  it('reset du mot de passe : révoque les sessions', async () => {
    const u = { ...addUser() }; // jeton émis AVANT la réinitialisation
    const r = await s.call('PUT', `/api/users/${u.id}/password`, { as: admin, body: { password: 'nouveau-mot-de-passe' } });
    expect(r.status).toBe(200);
    expect(db.user.find(x => x.id === u.id)!.tokenVersion).toBe(1);
    expect((await s.call('GET', '/api/users', { as: u })).status).toBe(401);
  });
  it.each([undefined, '', 'court', 123, ['x'.repeat(12)]])('reset refuse %j', async (password) => {
    const u = addUser();
    expect((await s.call('PUT', `/api/users/${u.id}/password`, { as: admin, body: { password } })).status).toBe(400);
  });
  it('supprimer : désactive, retire les accès et transfère les enquêtes possédées à l’admin', async () => {
    const u = addUser(); const c = addCase(u.id); const autre = addCase(addUser().id); grant(autre.id, u.id, 'VIEWER');
    expect((await s.call('DELETE', `/api/users/${u.id}`, { as: admin })).status).toBe(200);
    const du = db.user.find(x => x.id === u.id);
    expect(du!.active).toBe(false); expect(du!.tokenVersion).toBe(1);
    expect(db.caseAccess.filter(a => a.userId === u.id)).toHaveLength(0);
    expect(db.caseAccess.find(a => a.caseId === c.id && a.userId === admin.id)!.role).toBe('OWNER');
  });
  it('journalise les actions d’administration', async () => {
    const u = addUser();
    await s.call('PUT', `/api/users/${u.id}/toggle`, { as: admin });
    expect(db.auditLog.map(l => l.action)).toContain('admin:user_deactivate');
  });
});

describe('GET /api/users/audit', () => {
  beforeEach(() => { for (let i = 0; i < 130; i++) db.auditLog.push({ id: `l${i}`, action: 'x', createdAt: new Date() }); });
  it('plafonne la page à 100', async () => {
    const r = await s.call('GET', '/api/users/audit?limit=5000', { as: admin });
    expect(r.body.logs).toHaveLength(100); expect(r.body.pages).toBe(2);
  });
  it.each(['-5', '0', 'abc'])('limit=%s ne casse pas la pagination', async (l) => {
    const r = await s.call('GET', `/api/users/audit?limit=${l}`, { as: admin });
    expect(r.status).toBe(200); expect(r.body.logs.length).toBeGreaterThan(0);
  });
  it('page négative → page 1', async () => {
    expect((await s.call('GET', '/api/users/audit?page=-3', { as: admin })).body.page).toBe(1);
  });
});
