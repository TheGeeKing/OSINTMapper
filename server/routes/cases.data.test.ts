import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'om-routes-'));
process.env.DATA_DIR = tmp;
const CASES = path.join(tmp, 'cases');

vi.mock('@prisma/client', async () => (await import('../testing/fakePrisma.ts')).prismaMock());
const ws = vi.hoisted(() => ({ closed: [] as string[], resumed: [] as unknown[][] }));
vi.mock('../ws/yjs.ts', () => ({
  closeYjsRoom: (id: string) => { ws.closed.push(id); return 2; },
  reconnectYjsUser: () => 0,
  resumeRoom: async (...a: unknown[]) => { ws.resumed.push(a); return true; },
}));
// Le limiteur a son propre fichier de test (cases.ratelimit.test.js) : partagé, il
// épuiserait le quota de l'IP de test pour tous les autres.
vi.mock('express-rate-limit', () => ({ default: () => (req: any, res: any, next: () => any) => next() }));
vi.mock('../ws/custom.ts', () => ({ expulserDeLaSalle: () => 0 }));

const { db, reset } = await import('../testing/fakePrisma.ts');
const { serve, addUser, addCase, grant } = await import('../testing/http.ts');
const { setSessionKey, getSessionKey, clearSessionKeys } = await import('../services/sessionKeys.ts');
const cf = await import('../services/caseFile.ts');
const router = (await import('./cases.ts')).default;

let s: { close: any; call: any; }, owner: { id: any; username?: string; displayName?: string; passwordHash?: string; role?: string; active?: boolean; protected?: boolean; tokenVersion?: number; createdAt?: Date; }, analyst: { id: any; username?: string; displayName?: string; passwordHash?: string; role?: string; active?: boolean; protected?: boolean; tokenVersion?: number; createdAt?: Date; }, viewer: { id: any; username?: string; displayName?: string; passwordHash?: string; role?: string; active?: boolean; protected?: boolean; tokenVersion?: number; createdAt?: Date; }, c: { id: any; encrypted: any; title: any; status?: string; tags?: string; settings?: null; description?: null; createdAt?: Date; };
const PW = 'mot-de-passe-enquete';
beforeAll(async () => { s = await serve('/api/cases', router); });
afterAll(async () => { await s.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  reset(); ws.closed.length = 0; ws.resumed.length = 0;
  for (const d of ['cases', 'snapshots', 'uploads']) { fs.rmSync(path.join(tmp, d), { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, d), { recursive: true }); }
  owner = addUser({ username: 'owner' }); analyst = addUser({ username: 'an' }); viewer = addUser({ username: 'vw' });
  c = addCase(owner.id); grant(c.id, analyst.id, 'ANALYST'); grant(c.id, viewer.id, 'VIEWER');
  clearSessionKeys(c.id);
});
const url = (p = '') => `/api/cases/${c.id}${p}`;
const ent = (n: number, pre = 'e') => Array.from({ length: n }, (_, i) => ({ id: `${pre}${i}`, label: `L${i}` }));

describe('POST /save (clair)', () => {
  it('écrit et relit', async () => {
    const r = await s.call('POST', url('/save'), { as: analyst, body: { entities: ent(3), links: [] } });
    expect(r.status).toBe(200);
    expect((await cf.loadCaseFile(c.id))!.entities).toHaveLength(3);
    expect((await s.call('GET', url(), { as: owner })).body.entities).toHaveLength(3);
  });
  it('un champ absent conserve l’existant (fusion)', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(2), postits: [{ id: 'p' }] } });
    await s.call('POST', url('/save'), { as: owner, body: { links: [{ id: 'l' }] } });
    const d = await cf.loadCaseFile(c.id);
    expect(d!.entities).toHaveLength(2); expect(d!.postits).toHaveLength(1); expect(d!.links).toHaveLength(1);
  });
  it('un tableau vide explicite efface bien', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(2) } });
    await s.call('POST', url('/save'), { as: owner, body: { entities: [] } });
    expect((await cf.loadCaseFile(c.id))!.entities).toHaveLength(0);
  });
  it('met à jour updatedAt', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: [] } });
    expect(db.case[0].updatedAt).toBeInstanceOf(Date);
  });
  it('un VIEWER ne peut pas écrire et le fichier reste intact', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(1) } });
    expect((await s.call('POST', url('/save'), { as: viewer, body: { entities: [] } })).status).toBe(403);
    expect((await cf.loadCaseFile(c.id))!.entities).toHaveLength(1);
  });
  it('un fichier existant corrompu sans .bak ne devient pas un écrasement silencieux', async () => {
    fs.writeFileSync(path.join(CASES, `${c.id}.json`), '{corrompu');
    const r = await s.call('POST', url('/save'), { as: owner, body: { entities: ent(1) } });
    expect(r.status).toBe(500);
    expect(fs.readFileSync(path.join(CASES, `${c.id}.json`), 'utf8')).toBe('{corrompu');
  });
});

describe('enquête chiffrée : unlock, save, get', () => {
  beforeEach(async () => {
    c.encrypted = true;
    await cf.saveCaseFile(c.id, { entities: ent(2), links: [] }, { encrypted: true, password: PW });
  });
  it('unlock avec le bon mot de passe : renvoie les données, pose la clé, relance la salle', async () => {
    const r = await s.call('POST', url('/unlock'), { as: owner, body: { password: PW } });
    expect(r.status).toBe(200); expect(r.body.entities).toHaveLength(2);
    expect(getSessionKey(c.id, owner.id)).toBe(PW);
    expect(ws.resumed).toEqual([[c.id, owner.id, PW]]);
  });
  it('mauvais mot de passe : 403, aucune clé, salle non relancée', async () => {
    const r = await s.call('POST', url('/unlock'), { as: owner, body: { password: 'faux' } });
    expect(r.status).toBe(403);
    expect(getSessionKey(c.id, owner.id)).toBeNull();
    expect(ws.resumed).toHaveLength(0);
  });
  it('GET après unlock renvoie les données', async () => {
    await s.call('POST', url('/unlock'), { as: owner, body: { password: PW } });
    expect((await s.call('GET', url(), { as: owner })).body.entities).toHaveLength(2);
  });
  it('GET avec une clé erronée en session : 403 sans fuite', async () => {
    setSessionKey(c.id, owner.id, 'faux');
    const r = await s.call('GET', url(), { as: owner });
    expect(r.status).toBe(403); expect(r.body.entities).toBeUndefined();
  });
  it('save chiffré : le fichier reste chiffré et relisible', async () => {
    setSessionKey(c.id, owner.id, PW);
    expect((await s.call('POST', url('/save'), { as: owner, body: { entities: ent(5) } })).status).toBe(200);
    expect(fs.existsSync(path.join(CASES, `${c.id}.enc`))).toBe(true);
    expect(fs.existsSync(path.join(CASES, `${c.id}.json`))).toBe(false);
    expect((await cf.loadCaseFile(c.id, PW))!.entities).toHaveLength(5);
  });
  it('save avec une mauvaise clé en session n’écrase PAS le fichier', async () => {
    setSessionKey(c.id, owner.id, 'faux');
    const r = await s.call('POST', url('/save'), { as: owner, body: { entities: [] } });
    expect(r.status).toBe(500);
    expect((await cf.loadCaseFile(c.id, PW))!.entities).toHaveLength(2);
  });
  it('save sans clé : 403 et fichier intact', async () => {
    expect((await s.call('POST', url('/save'), { as: owner, body: { entities: [] } })).status).toBe(403);
    expect((await cf.loadCaseFile(c.id, PW))!.entities).toHaveLength(2);
  });
});

describe('unlock : fichier absent', () => {
  beforeEach(() => { c.encrypted = true; });
  it('refuse (409 case_file_missing), même avec un mot de passe, sans poser de clé', async () => {
    const r = await s.call('POST', url('/unlock'), { as: owner, body: { password: PW, confirmPassword: PW } });
    expect(r.status).toBe(409); expect(r.body.code).toBe('case_file_missing');
    expect(getSessionKey(c.id, owner.id)).toBeNull();
    expect(ws.resumed).toHaveLength(0);
  });
  it('ne crée aucun fichier', async () => {
    await s.call('POST', url('/unlock'), { as: owner, body: { password: PW } });
    expect(fs.readdirSync(CASES)).toEqual([]);
  });
  it('un fichier restauré se déverrouille de nouveau', async () => {
    await cf.saveCaseFile(c.id, { entities: ent(1) }, { encrypted: true, password: PW });
    expect((await s.call('POST', url('/unlock'), { as: owner, body: { password: PW } })).status).toBe(200);
  });
});

describe('POST /import et export', () => {
  const b64 = (o: { version?: number; entities?: { id: string; label: string; }[]; links?: never[]; }) => Buffer.from(JSON.stringify(o)).toString('base64');
  it('importe un JSON et en fait une enquête dont l’importeur est propriétaire', async () => {
    const r = await s.call('POST', '/api/cases/import', { as: owner, body: { title: 'Imp', fileData: b64({ version: 1, entities: ent(2), links: [] }) } });
    expect(r.status).toBe(200); expect(r.body.encrypted).toBe(false);
    expect(db.caseAccess.find(a => a.caseId === r.body.id)!.role).toBe('OWNER');
    expect((await cf.loadCaseFile(r.body.id))!.entities).toHaveLength(2);
  });
  it('importe un fichier chiffré : l’indicateur vient du fichier, pas du corps', async () => {
    await cf.saveCaseFile('src', { entities: ent(1) }, { encrypted: true, password: PW });
    const raw = fs.readFileSync(path.join(CASES, 'src.enc')).toString('base64');
    const r = await s.call('POST', '/api/cases/import', { as: owner, body: { title: 'Enc', fileData: raw, password: PW, encrypted: false } });
    expect(r.body.encrypted).toBe(true);
    expect(db.case.find(x => x.id === r.body.id)!.encrypted).toBe(true);
    expect(getSessionKey(r.body.id, owner.id)).toBe(PW);
  });
  it('mot de passe manquant : 400 et aucune ligne orpheline', async () => {
    await cf.saveCaseFile('src', { entities: ent(1) }, { encrypted: true, password: PW });
    const raw = fs.readFileSync(path.join(CASES, 'src.enc')).toString('base64');
    const before = db.case.length;
    expect((await s.call('POST', '/api/cases/import', { as: owner, body: { title: 'E', fileData: raw } })).body.code).toBe('file_encrypted');
    expect(db.case).toHaveLength(before);
  });
  it('mauvais mot de passe : 403 sans résidu', async () => {
    await cf.saveCaseFile('src', { entities: ent(1) }, { encrypted: true, password: PW });
    const raw = fs.readFileSync(path.join(CASES, 'src.enc')).toString('base64');
    const before = db.case.length;
    expect((await s.call('POST', '/api/cases/import', { as: owner, body: { title: 'E', fileData: raw, password: 'faux' } })).status).toBe(403);
    expect(db.case).toHaveLength(before);
    expect(fs.readdirSync(CASES).filter(f => f !== 'src.enc')).toEqual([]);
  });
  it('JSON invalide : 400 sans résidu', async () => {
    const before = db.case.length;
    const r = await s.call('POST', '/api/cases/import', { as: owner, body: { title: 'X', fileData: Buffer.from('pas du json').toString('base64') } });
    expect(r.status).toBe(400); expect(db.case).toHaveLength(before);
  });
  it.each([{}, { title: 'x' }, { fileData: 'eA==' }, { title: ' ', fileData: 'eA==' }, { title: 'x'.repeat(201), fileData: 'eA==' }, { title: 5, fileData: 'eA==' }, { title: 'x', fileData: 5 }])('refuse %j', async (body) => {
    expect((await s.call('POST', '/api/cases/import', { as: owner, body })).status).toBe(400);
  });
  it('un VIEWER plateforme ne peut pas importer', async () => {
    const v = addUser({ role: 'VIEWER' });
    expect((await s.call('POST', '/api/cases/import', { as: v, body: { title: 'x', fileData: b64({}) } })).status).toBe(403);
  });
  it('export : 404 sans fichier, sinon le fichier brut', async () => {
    expect((await s.call('GET', url('/export'), { as: owner })).status).toBe(404);
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(1) } });
    const r = await s.call('GET', url('/export'), { as: owner });
    expect(r.status).toBe(200); expect(r.body.entities).toHaveLength(1);
  });
  it('le nom du fichier exporté est assaini', async () => {
    c.title = '../../évil"\r\nX: y';
    await s.call('POST', url('/save'), { as: owner, body: { entities: [] } });
    const r = await s.call('GET', url('/export'), { as: owner });
    const cd = r.headers.get('content-disposition');
    expect(cd).toMatch(/^attachment; filename="[A-Za-z0-9_-]*\.json"$/);
  });
});

describe('DELETE /:id', () => {
  it('supprime fichiers, instantanés, uploads, clés ; révoque les invitations', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(1) } });
    await s.call('POST', url('/snapshots'), { as: owner, body: {} });
    const { token } = (await s.call('POST', url('/invite'), { as: owner })).body;
    db.upload.push({ id: 'abc.png', caseId: c.id });
    fs.writeFileSync(path.join(tmp, 'uploads', 'abc.png'), 'x');
    setSessionKey(c.id, owner.id, 'k');
    expect((await s.call('DELETE', url(), { as: owner })).status).toBe(200);
    expect(db.case[0].status).toBe('DELETED');
    expect(fs.readdirSync(CASES)).toEqual([]);
    expect(db.caseSnapshot).toHaveLength(0);
    expect(fs.existsSync(path.join(tmp, 'uploads', 'abc.png'))).toBe(false);
    expect(db.upload).toHaveLength(0);
    expect(getSessionKey(c.id, owner.id)).toBeNull();
    expect(db.invite[0].revokedAt).toBeInstanceOf(Date);
    expect((await s.call('GET', url(), { as: owner })).status).toBe(404);
    void token;
  });
  it('un admin non-membre peut supprimer', async () => {
    const a = addUser({ role: 'ADMIN' });
    expect((await s.call('DELETE', url(), { as: a })).status).toBe(200);
  });
});

describe('instantanés (routes)', () => {
  it('409 si l’enquête est vide', async () => {
    expect((await s.call('POST', url('/snapshots'), { as: owner, body: {} })).status).toBe(409);
  });
  it('création manuelle, étiquette tronquée à 120', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(1) } });
    await s.call('POST', url('/snapshots'), { as: analyst, body: { label: 'x'.repeat(300) } });
    expect(db.caseSnapshot.find(x => x.label)!.label).toHaveLength(120);
    const l = await s.call('GET', url('/snapshots'), { as: viewer });
    expect(l.body.length).toBeGreaterThanOrEqual(1); expect(l.body[0].encrypted).toBe(false);
  });
  it('un VIEWER ne crée pas de point de restauration', async () => {
    expect((await s.call('POST', url('/snapshots'), { as: viewer, body: {} })).status).toBe(403);
  });
  it('restauration : propriétaire seul, ferme la salle, vide les clés, rétablit les données', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(1) } });
    await s.call('POST', url('/snapshots'), { as: owner, body: {} });
    const snapId = db.caseSnapshot.find(x => !x.auto)!.id;
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(9) } });
    setSessionKey(c.id, owner.id, 'k');

    expect((await s.call('POST', url(`/snapshots/${snapId}/restore`), { as: analyst })).status).toBe(403);
    expect(ws.closed).toHaveLength(0);

    const r = await s.call('POST', url(`/snapshots/${snapId}/restore`), { as: owner });
    expect(r.status).toBe(200); expect(r.body.clientsDisconnected).toBe(2);
    expect(ws.closed).toEqual([c.id]);
    expect(getSessionKey(c.id, owner.id)).toBeNull();
    expect((await cf.loadCaseFile(c.id))!.entities).toHaveLength(1);
    expect(db.auditLog.map(l => l.action)).toContain('case:restore');
  });
  it('restaurer un instantané chiffré aligne l’indicateur encrypted', async () => {
    await cf.saveCaseFile(c.id, { entities: ent(1) }, { encrypted: true, password: PW });
    await s.call('POST', url('/snapshots'), { as: owner, body: {} });
    const snapId = db.caseSnapshot[0].id;
    await cf.saveCaseFile(c.id, { entities: ent(3) });
    await s.call('POST', url(`/snapshots/${snapId}/restore`), { as: owner });
    expect(db.case[0].encrypted).toBe(true);
  });
  it('instantané inconnu : 400 et rien de modifié', async () => {
    await s.call('POST', url('/save'), { as: owner, body: { entities: ent(2) } });
    expect((await s.call('POST', url('/snapshots/zzz/restore'), { as: owner })).status).toBe(400);
    expect(ws.closed).toHaveLength(0);
    expect((await cf.loadCaseFile(c.id))!.entities).toHaveLength(2);
  });
});

describe('archive (.omcase)', () => {
  it('404 sans fichier', async () => {
    expect((await s.call('GET', url('/archive'), { as: owner })).status).toBe(404);
  });
  it('409 pour une enquête chiffrée', async () => {
    c.encrypted = true;
    await cf.saveCaseFile(c.id, { entities: [] }, { encrypted: true, password: PW });
    expect((await s.call('GET', url('/archive'), { as: owner })).body.code).toBe('archive_encrypted');
  });
});
