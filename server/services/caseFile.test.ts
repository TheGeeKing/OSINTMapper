import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Le fichier d'enquête est la source de vérité : une régression ici perd des
 * données. Tests sur un vrai disque (dossier temporaire), pas sur des mocks.
 */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'om-casefile-'));
process.env.DATA_DIR = tmp;
const CASES = path.join(tmp, 'cases');
const cf = await import('./caseFile.ts');

const donnees = (n = 1) => ({
  meta: { title: 'T' },
  entities: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, label: `é${i}` })),
  links: [{ id: 'l1', source: 'e0', target: 'e1' }],
  stickers: [], postits: [], timeline: [{ t: 1 }],
});
const ls = () => fs.readdirSync(CASES).sort();

beforeAll(() => fs.mkdirSync(CASES, { recursive: true }));
beforeEach(() => { for (const f of fs.readdirSync(CASES)) fs.unlinkSync(path.join(CASES, f)); });
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('identifiants d’enquête', () => {
  it.each(['../x', 'a/b', 'a\\b', '', 'x'.repeat(65), 'a.b', 'a b'])('refuse %j', async (id) => {
    await expect(cf.saveCaseFile(id, donnees())).rejects.toThrow(/invalide/);
    await expect(cf.loadCaseFile(id)).rejects.toThrow(/invalide/);
    expect(() => cf.getCaseFileInfo(id)).toThrow(/invalide/);
    expect(() => cf.deleteCaseFile(id)).toThrow(/invalide/);
  });
  it('refuse un identifiant non-chaîne', async () => {
    await expect(cf.saveCaseFile(null as unknown as string, donnees())).rejects.toThrow();
    await expect(cf.saveCaseFile({ toString: () => 'ok' } as unknown as string, donnees())).rejects.toThrow();
  });
  it('accepte un cuid', async () => {
    await cf.saveCaseFile('cm1abc_DEF-9', donnees());
    expect(cf.getCaseFileInfo('cm1abc_DEF-9').exists).toBe(true);
  });
});

describe('saveCaseFile / loadCaseFile (clair)', () => {
  it('aller-retour', async () => {
    await cf.saveCaseFile('c1', donnees(3));
    const d = await cf.loadCaseFile('c1');
    expect(d!.entities).toHaveLength(3);
    expect(d!.timeline).toEqual([{ t: 1 }]);
    expect(d!.version).toBe(1);
  });
  it('retourne null sans fichier', async () => {
    expect(await cf.loadCaseFile('absent')).toBeNull();
  });
  it('complète les champs manquants', async () => {
    await cf.saveCaseFile('c1', {});
    const d = await cf.loadCaseFile('c1');
    expect(d).toMatchObject({ entities: [], links: [], stickers: [], postits: [], timeline: [], meta: {} });
  });
  it('ne laisse aucun .tmp', async () => {
    await cf.saveCaseFile('c1', donnees());
    expect(ls()).toEqual(['c1.json']);
  });
  it('garde une sauvegarde .bak de la version précédente', async () => {
    await cf.saveCaseFile('c1', donnees(1));
    await cf.saveCaseFile('c1', donnees(2));
    const bak = JSON.parse(fs.readFileSync(path.join(CASES, 'c1.json.bak'), 'utf8'));
    expect(bak.entities).toHaveLength(1);
    expect((await cf.loadCaseFile('c1'))!.entities).toHaveLength(2);
  });
  it('rapporte la taille en octets, pas en caractères', async () => {
    const r = await cf.saveCaseFile('c1', { entities: [{ id: 'é', label: 'ééééé' }] });
    expect(r.size).toBe(fs.statSync(path.join(CASES, 'c1.json')).size);
  });
  it('conserve les caractères Unicode', async () => {
    await cf.saveCaseFile('c1', { entities: [{ id: 'a', label: '日本語 🕵️ é' }] });
    expect((await cf.loadCaseFile('c1'))!.entities[0].label).toBe('日本語 🕵️ é');
  });
  it('supporte un gros graphe', async () => {
    await cf.saveCaseFile('c1', donnees(20000));
    expect((await cf.loadCaseFile('c1'))!.entities).toHaveLength(20000);
  });
});

describe('saveCaseFile / loadCaseFile (chiffré)', () => {
  it('aller-retour avec le bon mot de passe', async () => {
    await cf.saveCaseFile('c1', donnees(2), { encrypted: true, password: 'pw-correct-1' });
    expect((await cf.loadCaseFile('c1', 'pw-correct-1'))!.entities).toHaveLength(2);
  });
  it('le fichier ne contient rien de lisible', async () => {
    await cf.saveCaseFile('c1', { entities: [{ id: 'a', label: 'SECRET-LABEL' }] }, { encrypted: true, password: 'pw' });
    expect(fs.readFileSync(path.join(CASES, 'c1.enc'), 'utf8')).not.toContain('SECRET-LABEL');
    expect(ls()).toEqual(['c1.enc']);
  });
  it('refuse d’écrire sans mot de passe - et n’écrit PAS en clair', async () => {
    await expect(cf.saveCaseFile('c1', donnees(), { encrypted: true })).rejects.toThrow(/Mot de passe requis/);
    await expect(cf.saveCaseFile('c1', donnees(), { encrypted: true, password: '' })).rejects.toThrow();
    expect(ls()).toEqual([]);
  });
  it('un refus d’écriture ne détruit pas le .enc existant', async () => {
    await cf.saveCaseFile('c1', donnees(2), { encrypted: true, password: 'pw' });
    await expect(cf.saveCaseFile('c1', donnees(), { encrypted: true })).rejects.toThrow();
    expect((await cf.loadCaseFile('c1', 'pw'))!.entities).toHaveLength(2);
  });
  it('exige le mot de passe à la lecture', async () => {
    await cf.saveCaseFile('c1', donnees(), { encrypted: true, password: 'pw' });
    await expect(cf.loadCaseFile('c1')).rejects.toThrow('PASSWORD_REQUIRED');
    await expect(cf.loadCaseFile('c1', null)).rejects.toThrow('PASSWORD_REQUIRED');
  });
  it('refuse un mauvais mot de passe', async () => {
    await cf.saveCaseFile('c1', donnees(), { encrypted: true, password: 'pw' });
    await expect(cf.loadCaseFile('c1', 'autre')).rejects.toThrow(/incorrect/);
  });
  it('passer de clair à chiffré retire le .json', async () => {
    await cf.saveCaseFile('c1', donnees());
    await cf.saveCaseFile('c1', donnees(), { encrypted: true, password: 'pw' });
    expect(ls()).toEqual(['c1.enc']);
  });
  it('passer de chiffré à clair retire le .enc', async () => {
    await cf.saveCaseFile('c1', donnees(), { encrypted: true, password: 'pw' });
    await cf.saveCaseFile('c1', donnees());
    expect(ls().filter(f => !f.endsWith('.bak'))).toEqual(['c1.json']);
  });
  it('deux écritures successives restent lisibles', async () => {
    await cf.saveCaseFile('c1', donnees(1), { encrypted: true, password: 'pw' });
    await cf.saveCaseFile('c1', donnees(5), { encrypted: true, password: 'pw' });
    expect((await cf.loadCaseFile('c1', 'pw'))!.entities).toHaveLength(5);
  });
});

describe('résilience : fichier tronqué', () => {
  it('retombe sur le .bak si le fichier principal est corrompu', async () => {
    await cf.saveCaseFile('c1', donnees(1));
    await cf.saveCaseFile('c1', donnees(2));
    fs.writeFileSync(path.join(CASES, 'c1.json'), '{"entities": [{"id"');
    expect((await cf.loadCaseFile('c1'))!.entities).toHaveLength(1);
  });
  it('idem pour un fichier chiffré tronqué', async () => {
    await cf.saveCaseFile('c1', donnees(1), { encrypted: true, password: 'pw' });
    await cf.saveCaseFile('c1', donnees(2), { encrypted: true, password: 'pw' });
    fs.writeFileSync(path.join(CASES, 'c1.enc'), '{"salt":');
    expect((await cf.loadCaseFile('c1', 'pw'))!.entities).toHaveLength(1);
  });
  it('lève l’erreur d’origine s’il n’y a pas de .bak', async () => {
    fs.writeFileSync(path.join(CASES, 'c1.json'), '{oops');
    await expect(cf.loadCaseFile('c1')).rejects.toThrow(SyntaxError);
  });
});

describe('getCaseFileInfo / getCaseFileBuffer', () => {
  it('absent', () => {
    expect(cf.getCaseFileInfo('nope')).toEqual({ exists: false, encrypted: false, size: 0, path: null });
    expect(cf.getCaseFileBuffer('nope')).toBeNull();
  });
  it('clair', async () => {
    await cf.saveCaseFile('c1', donnees());
    const i = cf.getCaseFileInfo('c1');
    expect(i).toMatchObject({ exists: true, encrypted: false });
    expect(i.size).toBeGreaterThan(0);
    expect(cf.getCaseFileBuffer('c1')).toMatchObject({ filename: 'c1.json', encrypted: false });
  });
  it('chiffré', async () => {
    await cf.saveCaseFile('c1', donnees(), { encrypted: true, password: 'pw' });
    expect(cf.getCaseFileInfo('c1').encrypted).toBe(true);
    expect(cf.getCaseFileBuffer('c1')).toMatchObject({ filename: 'c1.enc', encrypted: true });
  });
});

describe('deleteCaseFile / purgeOrphanFiles', () => {
  it('supprime fichier, .bak et .tmp', async () => {
    await cf.saveCaseFile('c1', donnees());
    await cf.saveCaseFile('c1', donnees());
    fs.writeFileSync(path.join(CASES, 'c1.json.tmp'), 'x');
    expect(cf.deleteCaseFile('c1')).toBe(3);
    expect(ls()).toEqual([]);
  });
  it('ne touche pas aux autres enquêtes', async () => {
    await cf.saveCaseFile('c1', donnees());
    await cf.saveCaseFile('c2', donnees());
    cf.deleteCaseFile('c1');
    expect(ls()).toEqual(['c2.json']);
  });
  it('est idempotent', () => { expect(cf.deleteCaseFile('rien')).toBe(0); });
  it('purge les résidus des enquêtes disparues, garde les vivantes', async () => {
    await cf.saveCaseFile('vivante', donnees());
    await cf.saveCaseFile('vivante', donnees());
    await cf.saveCaseFile('morte', donnees());
    await cf.saveCaseFile('morte', donnees());
    const removed = cf.purgeOrphanFiles(new Set(['vivante']));
    expect(removed.sort()).toEqual(['morte.json', 'morte.json.bak']);
    expect(ls()).toEqual(['vivante.json', 'vivante.json.bak']);
  });
  it('purge le .tmp d’une enquête vivante (écriture interrompue)', async () => {
    await cf.saveCaseFile('v', donnees());
    fs.writeFileSync(path.join(CASES, 'v.json.tmp'), 'x');
    expect(cf.purgeOrphanFiles(new Set(['v']))).toEqual(['v.json.tmp']);
  });
  it('ignore les fichiers étrangers', () => {
    fs.writeFileSync(path.join(CASES, 'notes.txt'), 'x');
    expect(cf.purgeOrphanFiles(new Set())).toEqual([]);
    expect(ls()).toEqual(['notes.txt']);
  });
});

describe('importCaseFile', () => {
  const buf = (o: { version?: number; entities: { id: string; }[] | { id: string; }[]; links?: never[]; timeline?: { t: number; }[]; }) => Buffer.from(JSON.stringify(o));
  it('importe un JSON versionné tel quel', async () => {
    const r = await cf.importCaseFile('c1', buf({ version: 1, entities: [{ id: 'a' }], links: [] }));
    expect(r.encrypted).toBe(false);
    expect((await cf.loadCaseFile('c1'))!.entities).toHaveLength(1);
  });
  it('importe un JSON brut sans version, timeline comprise', async () => {
    await cf.importCaseFile('c1', buf({ entities: [{ id: 'a' }], timeline: [{ t: 9 }] }));
    const d = await cf.loadCaseFile('c1');
    expect(d!.version).toBe(1);
    expect(d!.timeline).toEqual([{ t: 9 }]);
  });
  it('importe un fichier chiffré et le ré-écrit chiffré', async () => {
    await cf.saveCaseFile('src', donnees(2), { encrypted: true, password: 'pw' });
    const raw = fs.readFileSync(path.join(CASES, 'src.enc'));
    const r = await cf.importCaseFile('dst', raw, 'pw');
    expect(r.encrypted).toBe(true);
    expect((await cf.loadCaseFile('dst', 'pw'))!.entities).toHaveLength(2);
  });
  it('demande le mot de passe d’un fichier chiffré', async () => {
    await cf.saveCaseFile('src', donnees(), { encrypted: true, password: 'pw' });
    await expect(cf.importCaseFile('dst', fs.readFileSync(path.join(CASES, 'src.enc')))).rejects.toThrow('PASSWORD_REQUIRED');
  });
  it('refuse un mauvais mot de passe sans rien écrire', async () => {
    await cf.saveCaseFile('src', donnees(), { encrypted: true, password: 'pw' });
    await expect(cf.importCaseFile('dst', fs.readFileSync(path.join(CASES, 'src.enc')), 'faux')).rejects.toThrow(/incorrect/);
    expect(cf.getCaseFileInfo('dst').exists).toBe(false);
  });
  it('refuse un JSON invalide', async () => {
    await expect(cf.importCaseFile('c1', Buffer.from('pas du json'))).rejects.toThrow(SyntaxError);
  });
});
