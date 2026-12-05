import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'om-plugins-'));
process.env.DATA_DIR = tmp;
vi.mock('@prisma/client', async () => (await import('../testing/fakePrisma.ts')).prismaMock());
const { db, reset } = await import('../testing/fakePrisma.ts');
const { serve, addUser } = await import('../testing/http.ts');
const router = (await import('./plugins.ts')).default;

let s: { call: any; close: any; }, admin: { id: string; username: string; displayName: string; passwordHash: string; role: string; active: boolean; protected: boolean; tokenVersion: number; createdAt: Date; }, user: { id: string; username: string; displayName: string; passwordHash: string; role: string; active: boolean; protected: boolean; tokenVersion: number; createdAt: Date; };
const manifest = (o = {}) => ({ id: 'mon-plugin', name: 'Mon plugin', version: '1.2.3', sdkVersion: '2.0.0', ...o });
const install = (body: { code: string; } | { manifest: string; code: string; } | { manifest: { id: string; name: string; version: string; sdkVersion: string; }; } | { manifest: { id: string; name: string; version: string; sdkVersion: string; }; code: string; }, as = admin) => s.call('POST', '/api/plugins', { as, body });
beforeAll(async () => { s = await serve('/api/plugins', router); });
afterAll(async () => { await s.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  reset(); fs.rmSync(path.join(tmp, 'plugins'), { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, 'plugins'), { recursive: true });
  admin = addUser({ role: 'ADMIN' }); user = addUser();
});

describe('installation', () => {
  it('réservée aux ADMIN', async () => {
    expect((await install({ manifest: manifest(), code: 'export default {}' }, user)).status).toBe(403);
    expect(db.plugin).toHaveLength(0);
  });
  it('installe, enregistre le SHA-256 exact et journalise', async () => {
    const code = 'export default { x: 1 }';
    const r = await install({ manifest: manifest(), code });
    expect(r.status).toBe(200);
    expect(r.body.bundleHash).toBe(crypto.createHash('sha256').update(code).digest('hex'));
    expect(fs.readFileSync(path.join(tmp, 'plugins', 'mon-plugin.js'), 'utf8')).toBe(code);
    expect(db.auditLog.map(l => l.action)).toContain('plugin:install');
  });
  it('réinstaller met à jour sans doublon', async () => {
    await install({ manifest: manifest(), code: 'a' });
    await install({ manifest: manifest({ version: '2.0.0' }), code: 'bb' });
    expect(db.plugin).toHaveLength(1); expect(db.plugin[0].version).toBe('2.0.0'); expect(db.plugin[0].size).toBe(2);
  });
  it.each([
    [{ code: 'x' }, 'manifest_required'],
    [{ manifest: 'str', code: 'x' }, 'manifest_required'],
    [{ manifest: manifest() }, 'code_required'],
    [{ manifest: manifest(), code: '   ' }, 'code_required'],
    [{ manifest: manifest({ id: '../evil' }), code: 'x' }, 'bad_plugin_id'],
    [{ manifest: manifest({ id: 'A' }), code: 'x' }, 'bad_plugin_id'],
    [{ manifest: manifest({ id: '-x' }), code: 'x' }, 'bad_plugin_id'],
    [{ manifest: manifest({ id: ['mon-plugin'] }), code: 'x' }, 'bad_plugin_id'],
    [{ manifest: manifest({ id: 'x'.repeat(65) }), code: 'x' }, 'bad_plugin_id'],
    [{ manifest: manifest({ name: '' }), code: 'x' }, 'name_required'],
    [{ manifest: manifest({ name: { a: 1 } }), code: 'x' }, 'name_required'],
    [{ manifest: manifest(), code: 'x'.repeat(2 * 1024 * 1024 + 1) }, 'bundle_too_large'],
  ])('refuse %#', async (body, code) => {
    const r = await install(body);
    expect(r.status).toBe(400); if (code) expect(r.body.code).toBe(code);
    expect(db.plugin).toHaveLength(0); expect(fs.readdirSync(path.join(tmp, 'plugins'))).toEqual([]);
  });
  it('refuse un SDK majeur incompatible, accepte 2.x', async () => {
    expect((await install({ manifest: manifest({ sdkVersion: '3.0.0' }), code: 'x' })).status).toBe(400);
    expect((await install({ manifest: manifest({ sdkVersion: '2.9.1' }), code: 'x' })).status).toBe(200);
  });
});

describe('liste, bundle, approbation', () => {
  beforeEach(async () => {
    await install({ manifest: manifest(), code: 'export default 1' });
    await install({ manifest: manifest({ id: 'cache' }), code: 'export default 2' });
    await s.call('PUT', '/api/plugins/cache/approved', { as: admin, body: { approved: false } });
  });
  it('un utilisateur ne voit que les plugins approuvés', async () => {
    expect((await s.call('GET', '/api/plugins', { as: user })).body.map((p: any) => p.id)).toEqual(['mon-plugin']);
    expect((await s.call('GET', '/api/plugins', { as: admin })).body).toHaveLength(2);
  });
  it('un plugin suspendu est introuvable pour un utilisateur, servi à un admin', async () => {
    expect((await s.call('GET', '/api/plugins/cache/bundle', { as: user })).status).toBe(404);
    expect((await s.call('PUT', '/api/plugins/cache/preference', { as: user, body: { enabled: true } })).status).toBe(404);
  });
  it('401 sans session partout', async () => {
    for (const [m, u] of [['GET', ''], ['GET', '/mon-plugin/bundle'], ['PUT', '/mon-plugin/preference']]) expect((await s.call(m, '/api/plugins' + u)).status).toBe(401);
  });
  it('bundle inconnu : 404', async () => {
    expect((await s.call('GET', '/api/plugins/zzz/bundle', { as: user })).status).toBe(404);
  });
  it('seuls les ADMIN approuvent / désinstallent', async () => {
    expect((await s.call('PUT', '/api/plugins/cache/approved', { as: user, body: { approved: true } })).status).toBe(403);
    expect((await s.call('DELETE', '/api/plugins/cache', { as: user })).status).toBe(403);
  });
  it('désinstaller retire la ligne ET le fichier', async () => {
    expect((await s.call('DELETE', '/api/plugins/cache', { as: admin })).status).toBe(200);
    expect(db.plugin.map(p => p.id)).toEqual(['mon-plugin']);
    expect(fs.existsSync(path.join(tmp, 'plugins', 'cache.js'))).toBe(false);
  });
  it('désinstaller / approuver un inconnu : 404', async () => {
    expect((await s.call('DELETE', '/api/plugins/zzz', { as: admin })).status).toBe(404);
    expect((await s.call('PUT', '/api/plugins/zzz/approved', { as: admin, body: { approved: true } })).status).toBe(404);
  });
});

describe('préférences par utilisateur', () => {
  beforeEach(async () => { await install({ manifest: manifest(), code: 'x' }); });
  it('activer / désactiver, réglages persistés par utilisateur', async () => {
    expect((await s.call('PUT', '/api/plugins/mon-plugin/preference', { as: user, body: { enabled: true, settings: { a: 1 } } })).body.enabled).toBe(true);
    const mine = (await s.call('GET', '/api/plugins', { as: user })).body[0];
    expect(mine.enabled).toBe(true); expect(mine.settings).toEqual({ a: 1 });
    const theirs = (await s.call('GET', '/api/plugins', { as: admin })).body[0];
    expect(theirs.enabled).toBe(false); expect(theirs.settings).toEqual({});
  });
  it('un enabled non booléen est ignoré', async () => {
    await s.call('PUT', '/api/plugins/mon-plugin/preference', { as: user, body: { enabled: true } });
    await s.call('PUT', '/api/plugins/mon-plugin/preference', { as: user, body: { enabled: 'non' } });
    expect((await s.call('GET', '/api/plugins', { as: user })).body[0].enabled).toBe(true);
  });
  it('plugin inconnu : 404', async () => {
    expect((await s.call('PUT', '/api/plugins/zzz/preference', { as: user, body: { enabled: true } })).status).toBe(404);
  });
});
