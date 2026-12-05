import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
vi.mock('@prisma/client', async () => (await import('../testing/fakePrisma.ts')).prismaMock());
const { db, reset } = await import('../testing/fakePrisma.ts');
const { serve, addUser } = await import('../testing/http.ts');
const { hashPassword } = await import('../services/auth.ts');
const router = (await import('./auth.ts')).default;

let s: { close: any; call: any; }, u: { active: any; id?: string; username?: string; displayName?: string; passwordHash?: string; role?: string; protected?: boolean; tokenVersion?: number; createdAt?: Date; };
const PW = 'correct-horse-battery';
beforeAll(async () => { s = await serve('/api/auth', router); });
afterAll(() => s.close());
beforeEach(async () => { reset(); u = addUser({ username: 'alice', passwordHash: await hashPassword(PW) }); });

const cookieOf = (r: { headers: { get: (arg0: string) => any; }; }) => (r.headers.get('set-cookie') || '');

describe('POST /login', () => {
  it('connecte et pose un cookie httpOnly, sans jeton dans le corps', async () => {
    const r = await s.call('POST', '/api/auth/login', { body: { username: 'alice', password: PW } });
    expect(r.status).toBe(200);
    expect(cookieOf(r)).toMatch(/token=.+HttpOnly/i);
    expect(JSON.stringify(r.body)).not.toMatch(/token|passwordHash/i);
    expect(db.user[0].lastLogin).toBeInstanceOf(Date);
  });
  it('mauvais mot de passe : 401 + journal d’échec', async () => {
    const r = await s.call('POST', '/api/auth/login', { body: { username: 'alice', password: 'nope' } });
    expect(r.status).toBe(401); expect(r.body.code).toBe('bad_credentials');
    expect(db.auditLog.map(l => l.action)).toContain('auth:login:failed');
  });
  it('compte inconnu : même réponse que mauvais mot de passe', async () => {
    const a = await s.call('POST', '/api/auth/login', { body: { username: 'ghost', password: 'x' } });
    const b = await s.call('POST', '/api/auth/login', { body: { username: 'alice', password: 'x' } });
    expect(a.status).toBe(b.status); expect(a.body).toEqual(b.body);
  });
  it('compte désactivé : refusé', async () => {
    u.active = false;
    expect((await s.call('POST', '/api/auth/login', { body: { username: 'alice', password: PW } })).status).toBe(401);
  });
  it.each([{}, { username: 'alice' }, { password: PW }, { username: { not: '' }, password: PW }, { username: 'alice', password: { a: 1 } }])('400 pour %j', async (body) => {
    expect((await s.call('POST', '/api/auth/login', { body })).status).toBe(400);
  });
  it('le jeton émis ouvre /me', async () => {
    const r = await s.call('POST', '/api/auth/login', { body: { username: 'alice', password: PW } });
    const token = /token=([^;]+)/.exec(cookieOf(r))![1];
    const me = await s.call('GET', '/api/auth/me', { token });
    expect(me.status).toBe(200); expect(me.body.user.username).toBe('alice');
  });
});

describe('POST /register', () => { it('désactivé', async () => { expect((await s.call('POST', '/api/auth/register', { body: {} })).status).toBe(403); }); });

describe('POST /password', () => {
  it('change le mot de passe, révoque les anciennes sessions, réémet un cookie', async () => {
    const old = { ...u };
    const r = await s.call('POST', '/api/auth/password', { as: u, body: { currentPassword: PW, newPassword: 'un-tout-nouveau-mdp' } });
    expect(r.status).toBe(200); expect(cookieOf(r)).toContain('token=');
    expect(db.user[0].tokenVersion).toBe(1);
    expect((await s.call('GET', '/api/auth/me', { as: old })).status).toBe(401);
    expect((await s.call('POST', '/api/auth/login', { body: { username: 'alice', password: 'un-tout-nouveau-mdp' } })).status).toBe(200);
  });
  it('mauvais mot de passe actuel', async () => {
    expect((await s.call('POST', '/api/auth/password', { as: u, body: { currentPassword: 'x', newPassword: 'un-tout-nouveau-mdp' } })).status).toBe(401);
  });
  it.each([
    [{ currentPassword: PW, newPassword: 'court' }, 'password_too_short'],
    [{ currentPassword: PW }, 'missing_fields'],
    [{ newPassword: 'un-tout-nouveau-mdp' }, 'missing_fields'],
    [{ currentPassword: PW, newPassword: ['x'.repeat(12)] }, 'missing_fields'],
    [{ currentPassword: { a: 1 }, newPassword: 'un-tout-nouveau-mdp' }, 'missing_fields'],
  ])('refuse %j', async (body, code) => {
    const r = await s.call('POST', '/api/auth/password', { as: u, body });
    expect(r.status).toBe(400); expect(r.body.code).toBe(code);
  });
  it('401 sans session', async () => {
    expect((await s.call('POST', '/api/auth/password', { body: { currentPassword: PW, newPassword: 'un-tout-nouveau-mdp' } })).status).toBe(401);
  });
});

describe('POST /logout', () => {
  it('invalide la session côté serveur', async () => {
    const snap = { ...u };
    expect((await s.call('POST', '/api/auth/logout', { as: u })).status).toBe(200);
    expect(db.user[0].tokenVersion).toBe(1);
    expect((await s.call('GET', '/api/auth/me', { as: snap })).status).toBe(401);
  });
  it('réussit même sans session ou avec un jeton invalide', async () => {
    expect((await s.call('POST', '/api/auth/logout')).status).toBe(200);
    expect((await s.call('POST', '/api/auth/logout', { token: 'garbage' })).status).toBe(200);
  });
  it('un jeton périmé ne révoque pas la session courante', async () => {
    const old = { ...u }; db.user[0].tokenVersion = 5;
    await s.call('POST', '/api/auth/logout', { as: old });
    expect(db.user[0].tokenVersion).toBe(5);
  });
});
