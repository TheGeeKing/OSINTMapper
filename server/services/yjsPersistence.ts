/**
 * Persistance serveur du document Yjs.
 *
 * Avant : le fichier d'enquête n'était écrit que par UN client, élu par
 * l'awareness (le plus petit clientID autorisé à écrire). Cette élection est
 * entièrement déclarée par les clients : un participant pouvait s'y proclamer
 * seul candidat, puis ne jamais écrire (ou écrire un état tronqué) - et plus
 * personne ne sauvegardait. Si le leader fermait son onglet dans la seconde
 * avant sa sauvegarde, tout ce travail était perdu.
 *
 * Maintenant : le serveur détient le document. À l'ouverture de la salle il le
 * remplit depuis le fichier, puis il le réécrit lui-même, avec un délai, à
 * chaque modification. Le fichier ne dépend plus d'aucun client.
 *
 * Invariants :
 *   - on n'écrit JAMAIS avant d'avoir chargé le fichier (sinon un document vide
 *     écraserait l'enquête) ;
 *   - une enquête chiffrée n'est chargée/écrite qu'avec une clé de session
 *     valide, jamais en clair ;
 *   - une salle fermée pour restauration est abandonnée SANS écriture : le
 *     fichier restauré fait foi.
 */
import { createRequire } from 'module';
import { PrismaClient } from '@prisma/client';
import { saveCaseFile, loadCaseFile, getCaseFileInfo } from './caseFile.ts';
import { getSessionKey, getAnySessionKey } from './sessionKeys.ts';
import { maybeAutoSnapshot } from './snapshots.ts';
import { errMessage } from '../lib/errors.ts';
import type * as YT from 'yjs';
import type { CaseItem } from '../types/case.ts';


// Même build de yjs que celui de y-websocket (CJS) : un Y.Map créé par l'autre
// build (ESM) ne serait pas reconnu comme tel par le document.
const require = createRequire(import.meta.url);
const Y = require('yjs') as typeof YT;

/** État de persistance attaché à un document (`doc._om`). */
export interface PersistState {
  caseId?: string;
  seeded: boolean;
  promise: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
  maxTimer: ReturnType<typeof setTimeout> | null;
  dirty: boolean;
  flushing: Promise<void> | null;
  abandoned: boolean;
  keyUser: string | null;
  password: string | null;
  onClean: (() => void) | null;
}

export type OmDoc = YT.Doc & { _om?: PersistState };

const prisma = new PrismaClient();

/** Délai de regroupement des modifications avant écriture. */
export const DEBOUNCE_MS = 1500;
/** Une écriture a lieu au plus tard après ce délai, même sous modifications continues. */
export const MAX_WAIT_MS = 10000;
/** Nouvelle tentative après un échec d'écriture. */
const RETRY_MS = 5000;

/** Code d'erreur : enquête chiffrée sans clé de session. */
export class NeedsUnlockError extends Error {
  code = 'needs_unlock';
  constructor() { super('needs_unlock'); }
}

/** Remplit une Y.Map de collection à partir d'une liste d'objets à `id`. */
function remplir(doc: YT.Doc, nom: string, liste: CaseItem[] | undefined) {
  const map = doc.getMap<YT.Map<unknown>>(nom);
  for (const item of liste || []) {
    if (!item || typeof item.id !== 'string') continue;
    const m = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(item)) m.set(k, v);
    map.set(item.id, m);
  }
}

const enPlain = (v: unknown): unknown => (v && typeof (v as { toJSON?: unknown }).toJSON === 'function' ? (v as { toJSON: () => unknown }).toJSON() : v);

/** État du document sous la forme attendue par saveCaseFile. */
export function serialiser(doc: YT.Doc) {
  const liste = (nom: string) => Array.from(doc.getMap(nom).values()).map(enPlain) as CaseItem[];
  return {
    entities: liste('entities'),
    links: liste('links'),
    stickers: liste('stickers'),
    postits: liste('postits'),
    timeline: doc.getArray('timeline').toArray(),
  };
}

/**
 * Charge le fichier dans le document, une seule fois par document.
 * Les appels concurrents (plusieurs clients qui se connectent ensemble)
 * attendent la même promesse.
 *
 * @throws {NeedsUnlockError} enquête chiffrée et l'utilisateur n'a pas déverrouillé
 */
export async function ensureSeeded(doc: OmDoc, caseId: string, userId: string | null) {
  const st: PersistState = doc._om || (doc._om = { seeded: false, promise: null, timer: null, maxTimer: null, dirty: false, flushing: null, abandoned: false, keyUser: null, password: null, onClean: null });

  st.caseId = caseId;
  if (st.seeded) { if (userId) st.keyUser = userId; return; }

  if (!st.promise) {
    st.promise = (async () => {
      const c = await prisma.case.findUnique({ where: { id: caseId } });
      if (!c) throw new Error('case_not_found');

      let password: string | null = null;
      if (c.encrypted) {
        password = userId ? getSessionKey(caseId, userId) : null;
        if (!password) throw new NeedsUnlockError();
        st.password = password;
      }

      const data = getCaseFileInfo(caseId).exists ? await loadCaseFile(caseId, password) : null;

      doc.transact(() => {
        remplir(doc, 'entities', data?.entities);
        remplir(doc, 'links', data?.links);
        remplir(doc, 'stickers', data?.stickers);
        remplir(doc, 'postits', data?.postits);
        if (data && Array.isArray(data.timeline) && data.timeline.length) doc.getArray('timeline').push(data.timeline);
        // Marqueur lu par le client : l'état vient déjà du serveur, inutile (et
        // dangereux : doublons) de recharger le JSON.
        doc.getMap('_session').set('initialized', true);
      }, 'seed');

      doc.on('update', (_update: Uint8Array, origin: unknown) => {
        if (origin === 'seed' || origin === 'persist') return;
        planifier(doc, caseId);
      });
      st.seeded = true;
    })().catch((e) => { st.promise = null; throw e; });
  }

  await st.promise;
  if (userId) st.keyUser = userId;
}

function resoudreMotDePasse(st: PersistState, caseId: string) {
  if (!st.keyUser) return getAnySessionKey(caseId) || st.password || null;
  return getSessionKey(caseId, st.keyUser) || getAnySessionKey(caseId) || st.password || null;
}

/** Marqueur partagé (non persisté) : l'enquête attend son mot de passe pour écrire. */
function signalerVerrou(doc: YT.Doc, valeur: boolean) {
  try {
    const m = doc.getMap('_session');
    if (!!m.get('needsUnlock') === valeur) return;
    doc.transact(() => { if (valeur) m.set('needsUnlock', true); else m.delete('needsUnlock'); }, 'persist');
  } catch { /* document détruit */ }
}

/**
 * Un mot de passe vérifié vient d'être fourni (POST /unlock) : reprend
 * immédiatement l'écriture de ce qui attend en mémoire.
 */
export async function provideKey(doc: OmDoc, userId: string, password: string) {
  const st = doc?._om;
  if (!st) return;
  st.keyUser = userId;
  st.password = password;
  signalerVerrou(doc, false);
  if (st.dirty) { if (st.timer) clearTimeout(st.timer); st.timer = null; await flush(doc, st.caseId ?? null); }
}

/** Des modifications ne sont-elles pas encore sur disque ? */
export function hasUnsaved(doc: OmDoc) {
  const st = doc?._om;
  return !!st && (st.dirty || !!st.flushing);
}

/** Appelle `fn` dès que le document est entièrement écrit. */
export function whenClean(doc: OmDoc, fn: () => void) {
  if (doc?._om) doc._om.onClean = fn;
}

function planifier(doc: OmDoc, caseId: string) {
  const st = doc._om;
  if (!st || st.abandoned) return;
  st.dirty = true;
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => { flush(doc, caseId).catch(() => {}); }, DEBOUNCE_MS);
  if (!st.maxTimer) st.maxTimer = setTimeout(() => { flush(doc, caseId).catch(() => {}); }, MAX_WAIT_MS);
}

/**
 * Écrit le document dans le fichier d'enquête s'il a changé.
 * Les écritures sont sérialisées ; une modification arrivée pendant une
 * écriture déclenche immédiatement la suivante.
 */
export async function flush(doc: OmDoc, caseId: string | null): Promise<void> {
  const st = doc._om;
  if (!st || !st.seeded || st.abandoned || !caseId) return;

  if (st.timer) clearTimeout(st.timer);
  st.timer = null;
  if (st.maxTimer) clearTimeout(st.maxTimer);
  st.maxTimer = null;

  if (st.flushing) { await st.flushing.catch(() => {}); if (st.dirty) return flush(doc, caseId); return; }
  if (!st.dirty) return;

  st.flushing = (async () => {
    st.dirty = false;
    try {
      const c = await prisma.case.findUnique({ where: { id: caseId } });
      // Enquête supprimée entre-temps : ne pas recréer son fichier.
      if (!c || c.status === 'DELETED') { st.abandoned = true; return; }

      // La clé de session expire (2 h) et appartient à un utilisateur qui a pu
      // partir. Tant que la salle est ouverte on garde donc le mot de passe qui
      // l'a ouverte : perdre la clé ne doit JAMAIS empêcher d'écrire un travail
      // qui n'existe qu'en mémoire.
      const password = c.encrypted ? resoudreMotDePasse(st, caseId) : null;
      if (c.encrypted && !password) throw new NeedsUnlockError();

      await saveCaseFile(caseId, {
        // Le titre et la description vivent en base (modifiés via /api/save).
        meta: { title: c.title, description: c.description },
        ...serialiser(doc),
      }, { encrypted: !!c.encrypted, password });

      signalerVerrou(doc, false);
      await prisma.case.update({ where: { id: caseId }, data: { updatedAt: new Date() } }).catch(() => {});
      maybeAutoSnapshot(caseId, st.keyUser);
      if (!st.dirty && st.onClean) { const f = st.onClean; st.onClean = null; f(); }
    } catch (e) {
      // On ne perd rien : le document reste en mémoire, marqué à réécrire.
      st.dirty = true;
      // Les clients doivent savoir que leur travail n'est PAS sur le disque.
      if (e instanceof NeedsUnlockError) signalerVerrou(doc, true);
      console.error(`  [yjs/${caseId}] persistance: ${errMessage(e)} - nouvelle tentative`);
      st.timer = setTimeout(() => { flush(doc, caseId).catch(() => {}); }, RETRY_MS);
    } finally {
      st.flushing = null;
    }
  })();
  await st.flushing;
  if (st.dirty && !st.timer) return flush(doc, caseId);
}

/**
 * Abandonne toute écriture en attente pour ce document (restauration,
 * suppression) : le fichier sur disque fait foi, le document est jeté.
 */
export function abandon(doc: OmDoc) {
  const st = doc?._om;
  if (!st) return;
  st.abandoned = true;
  if (st.timer) clearTimeout(st.timer);
  if (st.maxTimer) clearTimeout(st.maxTimer);
  st.timer = st.maxTimer = null;
}

/** Un document est-il chargé et prêt à persister ? */
export function isSeeded(doc: OmDoc) {
  return !!doc?._om?.seeded;
}
