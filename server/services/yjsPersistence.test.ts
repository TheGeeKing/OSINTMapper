import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Y: typeof import('yjs') = require('yjs');

/** Document dont `ensureSeeded` a posé l'état de persistance. */
type DocSemé = import('yjs').Doc & { _om: NonNullable<import('./yjsPersistence.ts').OmDoc['_om']> };

interface EtatTest {
  cas: { id: string; title: string; description: string; encrypted: boolean; status: string } | null;
  fichier: { entities: { id: string; label: string }[]; links: unknown[]; stickers: unknown[]; postits: unknown[]; timeline: unknown[] } | null;
  ecrits: { data: { meta: unknown; entities: { id: string }[] }; opts: { encrypted: boolean; password: string | null } }[];
  cle: string | null;
  autre: string | null;
}
const etat = vi.hoisted((): EtatTest => ({ cas: null, fichier: null, ecrits: [], cle: null, autre: null }));

vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    case = {
      findUnique: async () => etat.cas,
      update: async () => ({}),
    };
  },
}));
vi.mock('./caseFile.ts', () => ({
  getCaseFileInfo: () => ({ exists: !!etat.fichier }),
  loadCaseFile: async () => etat.fichier,
  saveCaseFile: async (_id: string, data: EtatTest['ecrits'][number]['data'], opts: EtatTest['ecrits'][number]['opts']) => { etat.ecrits.push({ data, opts }); },
}));
vi.mock('./sessionKeys.ts', () => ({ getSessionKey: () => etat.cle, getAnySessionKey: () => etat.autre ?? null }));
vi.mock('./snapshots.ts', () => ({ maybeAutoSnapshot: () => {} }));

const { ensureSeeded, flush, abandon, NeedsUnlockError, serialiser, provideKey, hasUnsaved, whenClean } = await import('./yjsPersistence.ts');

beforeEach(() => {
  etat.cas = { id: 'c1', title: 'T', description: 'D', encrypted: false, status: 'ACTIVE' };
  etat.fichier = { entities: [{ id: 'e1', label: 'un' }], links: [], stickers: [], postits: [], timeline: [{ t: 1 }] };
  etat.ecrits = [];
  etat.cle = null;
  etat.autre = null;
});

describe('yjsPersistence', () => {
  it('remplit le document depuis le fichier et pose le marqueur initialized', async () => {
    const doc = new Y.Doc();
    await ensureSeeded(doc, 'c1', 'u1');
    expect(serialiser(doc).entities).toEqual([{ id: 'e1', label: 'un' }]);
    expect(serialiser(doc).timeline).toEqual([{ t: 1 }]);
    expect(doc.getMap('_session').get('initialized')).toBe(true);
  });

  it('ne remplit qu\'une fois, même avec des connexions concurrentes', async () => {
    const doc = new Y.Doc();
    await Promise.all([ensureSeeded(doc, 'c1', 'u1'), ensureSeeded(doc, 'c1', 'u2')]);
    expect(serialiser(doc).entities).toHaveLength(1);
  });

  it('refuse une enquête chiffrée sans clé de session', async () => {
    etat.cas!.encrypted = true;
    await expect(ensureSeeded(new Y.Doc(), 'c1', 'u1')).rejects.toBeInstanceOf(NeedsUnlockError);
  });

  it('écrit les modifications, avec le titre de la base, et chiffre quand il le faut', async () => {
    etat.cas!.encrypted = true; etat.cle = 'mdp';
    const doc = new Y.Doc();
    await ensureSeeded(doc, 'c1', 'u1');
    const m = new Y.Map(); m.set('id', 'e2'); m.set('label', 'deux');
    doc.getMap('entities').set('e2', m);
    await flush(doc, 'c1');
    expect(etat.ecrits).toHaveLength(1);
    expect(etat.ecrits[0].opts).toEqual({ encrypted: true, password: 'mdp' });
    expect(etat.ecrits[0].data.meta).toEqual({ title: 'T', description: 'D' });
    expect(etat.ecrits[0].data.entities.map((e) => e.id).sort()).toEqual(['e1', 'e2']);
  });

  it('n\'écrit rien si rien n\'a changé (le seed n\'est pas une modification)', async () => {
    const doc = new Y.Doc();
    await ensureSeeded(doc, 'c1', 'u1');
    await flush(doc, 'c1');
    expect(etat.ecrits).toHaveLength(0);
  });

  it('n\'écrit pas après abandon (restauration) ni pour une enquête supprimée', async () => {
    const doc = new Y.Doc();
    await ensureSeeded(doc, 'c1', 'u1');
    doc.getMap('links').set('l1', new Y.Map());
    abandon(doc);
    await flush(doc, 'c1');
    expect(etat.ecrits).toHaveLength(0);

    const doc2 = new Y.Doc();
    await ensureSeeded(doc2, 'c1', 'u1');
    doc2.getMap('links').set('l1', new Y.Map());
    etat.cas!.status = 'DELETED';
    await flush(doc2, 'c1');
    expect(etat.ecrits).toHaveLength(0);
  });

  describe('perte de la clé de session (enquête chiffrée)', () => {
    const ajouter = (doc: import('yjs').Doc, id: string) => { const m = new Y.Map(); m.set('id', id); doc.getMap('entities').set(id, m); };
    const ouvrirChiffree = async (): Promise<DocSemé> => {
      etat.cas!.encrypted = true; etat.cle = 'mdp';
      const doc = new Y.Doc();
      await ensureSeeded(doc, 'c1', 'u1');
      return doc as DocSemé;
    };

    it('écrit quand même après expiration de la clé, grâce au mot de passe de la salle', async () => {
      const doc = await ouvrirChiffree();
      etat.cle = null; // expirée (2 h)
      ajouter(doc, 'e9');
      await flush(doc, 'c1');
      expect(etat.ecrits).toHaveLength(1);
      expect(etat.ecrits[0].opts).toEqual({ encrypted: true, password: 'mdp' });
      expect(hasUnsaved(doc)).toBe(false);
    });

    it('utilise la clé d un autre utilisateur déverrouillé', async () => {
      const doc = await ouvrirChiffree();
      doc._om.password = null; etat.cle = null; etat.autre = 'autre-mdp';
      ajouter(doc, 'e9');
      await flush(doc, 'c1');
      expect(etat.ecrits[0].opts.password).toBe('autre-mdp');
    });

    it('sans aucune clé : garde le travail, signale le verrou, et le reprend au déverrouillage', async () => {
      const doc = await ouvrirChiffree();
      doc._om.password = null; etat.cle = null;
      ajouter(doc, 'e9');
      await flush(doc, 'c1');
      expect(etat.ecrits).toHaveLength(0);
      expect(hasUnsaved(doc)).toBe(true);
      expect(doc.getMap('_session').get('needsUnlock')).toBe(true);

      await provideKey(doc, 'u1', 'nouveau');
      expect(etat.ecrits).toHaveLength(1);
      expect(etat.ecrits[0].opts.password).toBe('nouveau');
      expect(etat.ecrits[0].data.entities.map((e) => e.id)).toContain('e9');
      expect(doc.getMap('_session').get('needsUnlock')).toBeUndefined();
      expect(hasUnsaved(doc)).toBe(false);
      clearTimeout(doc._om.timer ?? undefined);
    });

    it('whenClean est appelé une fois le document écrit', async () => {
      const doc = await ouvrirChiffree();
      doc._om.password = null; etat.cle = null;
      ajouter(doc, 'e9');
      await flush(doc, 'c1');
      let appele = 0;
      whenClean(doc, () => { appele++; });
      await provideKey(doc, 'u1', 'x');
      expect(appele).toBe(1);
      clearTimeout(doc._om.timer ?? undefined);
    });

    it('le marqueur needsUnlock ne déclenche pas lui-même une écriture', async () => {
      const doc = await ouvrirChiffree();
      doc._om.password = null; etat.cle = null;
      ajouter(doc, 'e9');
      await flush(doc, 'c1');
      etat.ecrits.length = 0;
      doc._om.dirty = false; clearTimeout(doc._om.timer ?? undefined); doc._om.timer = null;
      doc.transact(() => doc.getMap('_session').set('x', 1), 'persist');
      expect(doc._om.dirty).toBe(false);
    });

    it('le mot de passe n est jamais mis en cache pour une enquête en clair', async () => {
      const doc = new Y.Doc() as DocSemé;
      await ensureSeeded(doc, 'c1', 'u1');
      expect(doc._om.password).toBeNull();
    });
  });
});
