import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'om-snap-'));
process.env.DATA_DIR = tmp;
const CASES = path.join(tmp, 'cases');

interface LigneSnap { id: string; caseId: string; auto: boolean; label?: string | null; entities?: number; createdAt: Date }
const db = vi.hoisted(() => ({ rows: [] as LigneSnap[] }));
vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    caseSnapshot = {
      create: async ({ data }: { data: Omit<LigneSnap, 'createdAt'> }) => { const r = { createdAt: new Date(Date.now() + db.rows.length), ...data }; db.rows.push(r); return r; },
      findFirst: async ({ where }: { where: Partial<LigneSnap> }) => db.rows.filter(r => (!where.id || r.id === where.id) && r.caseId === where.caseId && (where.auto === undefined || r.auto === where.auto))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] || null,
      findMany: async ({ where, skip = 0 }: { where: Partial<LigneSnap>; skip?: number }) => db.rows.filter(r => r.caseId === where.caseId && (where.auto === undefined || r.auto === where.auto))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(skip),
      delete: async ({ where }: { where: { id: string } }) => { db.rows = db.rows.filter(r => r.id !== where.id); },
      deleteMany: async ({ where }: { where: { caseId: string } }) => { db.rows = db.rows.filter(r => r.caseId !== where.caseId); },
    };
  },
}));

const snaps = await import('./snapshots.ts');
const cf = await import('./caseFile.ts');

beforeAll(() => fs.mkdirSync(CASES, { recursive: true }));
beforeEach(() => { db.rows = []; fs.rmSync(path.join(tmp, 'snapshots'), { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, 'snapshots'), { recursive: true }); for (const f of fs.readdirSync(CASES)) fs.unlinkSync(path.join(CASES, f)); });
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ent = (n: number) => ({ entities: Array.from({ length: n }, (_, i) => ({ id: `e${i}` })), links: [] });

describe('instantanés', () => {
  it('rien à copier sans fichier', async () => {
    expect(await snaps.createSnapshot('c1')).toBeNull();
  });
  it('copie octet pour octet et compte les entités', async () => {
    await cf.saveCaseFile('c1', ent(3));
    const s = await snaps.createSnapshot('c1', { userId: 'u1', label: 'avant' });
    expect(s).toMatchObject({ entities: 3, links: 0, ext: 'json', auto: true, label: 'avant' });
    const copie = fs.readFileSync(path.join(tmp, 'snapshots', 'c1', `${s!.id}.json`));
    expect(copie.equals(fs.readFileSync(path.join(CASES, 'c1.json')))).toBe(true);
  });
  it('un fichier chiffré est copié sans être lu (compteurs null)', async () => {
    await cf.saveCaseFile('c1', ent(2), { encrypted: true, password: 'pw' });
    const s = await snaps.createSnapshot('c1');
    expect(s).toMatchObject({ ext: 'enc', entities: null, links: null });
  });
  it('l’automatique est limité à un toutes les 5 minutes', async () => {
    await cf.saveCaseFile('c1', ent(1));
    expect(await snaps.maybeAutoSnapshot('c1', 'u1')).not.toBeNull();
    expect(await snaps.maybeAutoSnapshot('c1', 'u1')).toBeNull();
    expect(db.rows).toHaveLength(1);
  });
  it('élague les automatiques au-delà du quota, fichiers compris', async () => {
    await cf.saveCaseFile('c1', ent(1));
    for (let i = 0; i < snaps.MAX_AUTO + 3; i++) await snaps.createSnapshot('c1', { auto: true });
    expect(db.rows.filter(r => r.auto)).toHaveLength(snaps.MAX_AUTO);
    expect(fs.readdirSync(path.join(tmp, 'snapshots', 'c1'))).toHaveLength(snaps.MAX_AUTO);
  });
  it('les manuels ont leur propre quota', async () => {
    await cf.saveCaseFile('c1', ent(1));
    for (let i = 0; i < 3; i++) await snaps.createSnapshot('c1', { auto: true });
    for (let i = 0; i < snaps.MAX_MANUAL + 2; i++) await snaps.createSnapshot('c1', { auto: false });
    expect(db.rows.filter(r => r.auto)).toHaveLength(3);
    expect(db.rows.filter(r => !r.auto)).toHaveLength(snaps.MAX_MANUAL);
  });
  it('refuse un identifiant d’enquête dangereux', async () => {
    await expect(snaps.createSnapshot('../etc')).rejects.toThrow();
  });
});

describe('restauration', () => {
  it('rétablit l’ancien état et prend d’abord un instantané de sécurité', async () => {
    await cf.saveCaseFile('c1', ent(1));
    const s = await snaps.createSnapshot('c1');
    await cf.saveCaseFile('c1', ent(5));
    await snaps.restoreSnapshot('c1', s!.id, 'u1');
    expect((await cf.loadCaseFile('c1'))!.entities).toHaveLength(1);
    const secu = db.rows.find(r => /Avant restauration/.test(r.label || ''));
    expect(secu!.entities).toBe(5);
  });
  it('instantané inconnu ou d’une autre enquête', async () => {
    await cf.saveCaseFile('c1', ent(1));
    await expect(snaps.restoreSnapshot('c1', 'nope', 'u')).rejects.toThrow(/introuvable/);
    const s = await snaps.createSnapshot('c1');
    await expect(snaps.restoreSnapshot('c2', s!.id, 'u')).rejects.toThrow(/introuvable/);
  });
  it('fichier d’instantané manquant : ne touche pas à l’enquête', async () => {
    await cf.saveCaseFile('c1', ent(4));
    const s = await snaps.createSnapshot('c1');
    fs.unlinkSync(path.join(tmp, 'snapshots', 'c1', `${s!.id}.json`));
    await expect(snaps.restoreSnapshot('c1', s!.id, 'u')).rejects.toThrow(/manquant/);
    expect((await cf.loadCaseFile('c1'))!.entities).toHaveLength(4);
  });
  it('restaurer un instantané chiffré remplace le .json', async () => {
    await cf.saveCaseFile('c1', ent(2), { encrypted: true, password: 'pw' });
    const s = await snaps.createSnapshot('c1');
    await cf.saveCaseFile('c1', ent(9));
    await snaps.restoreSnapshot('c1', s!.id, 'u');
    expect(fs.existsSync(path.join(CASES, 'c1.enc'))).toBe(true);
    expect(fs.existsSync(path.join(CASES, 'c1.json'))).toBe(false);
    expect((await cf.loadCaseFile('c1', 'pw'))!.entities).toHaveLength(2);
  });
  it('ne laisse pas de .tmp', async () => {
    await cf.saveCaseFile('c1', ent(1));
    const s = await snaps.createSnapshot('c1');
    await snaps.restoreSnapshot('c1', s!.id, 'u');
    expect(fs.readdirSync(CASES).filter(f => f.endsWith('.tmp'))).toEqual([]);
  });
  it('restaurer la source la plus ancienne survit à l’élagage', async () => {
    await cf.saveCaseFile('c1', ent(1));
    const premier = await snaps.createSnapshot('c1', { auto: false });
    for (let i = 0; i < snaps.MAX_MANUAL - 1; i++) await snaps.createSnapshot('c1', { auto: false });
    await snaps.restoreSnapshot('c1', premier!.id, 'u');
    expect((await cf.loadCaseFile('c1'))!.entities).toHaveLength(1);
  });
});

describe('deleteSnapshots', () => {
  it('supprime fichiers et lignes de cette enquête seulement', async () => {
    await cf.saveCaseFile('c1', ent(1)); await cf.saveCaseFile('c2', ent(1));
    await snaps.createSnapshot('c1'); await snaps.createSnapshot('c2');
    await snaps.deleteSnapshots('c1');
    expect(db.rows.map(r => r.caseId)).toEqual(['c2']);
    expect(fs.existsSync(path.join(tmp, 'snapshots', 'c1'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'snapshots', 'c2'))).toBe(true);
  });
});
