/**
 * Case file service.
 * Manages JSON files in server/data/cases/.
 * Handles plain and encrypted files.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { encrypt, decrypt, type EncryptedEnvelope } from './crypto.ts';
import { config } from '../config.ts';
import type { CaseData, CaseItem, SaveOptions } from '../types/case.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Racine des données : configurable par DATA_DIR (voir config.js).
const CASES_DIR = path.join(config.dataDir, 'cases');

// Ensure directory exists
if (!fs.existsSync(CASES_DIR)) fs.mkdirSync(CASES_DIR, { recursive: true });

const FILE_VERSION = 1;

/**
 * Refuse tout identifiant qui pourrait sortir de CASES_DIR.
 *
 * Les appelants passent aujourd'hui par requireCaseAccess, qui garantit un cuid
 * existant en base - mais rien ici ne le garantissait : une seule route oubliant
 * ce middleware aurait suffi à lire ou écrire un fichier arbitraire.
 */
function safeCaseId(caseId: string) {
  if (typeof caseId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(caseId)) {
    throw new Error('Identifiant d\'enquête invalide');
  }
  return caseId;
}

/**
 * Build the standard JSON structure for a case.
 */
export function buildCaseData(
  meta?: CaseData['meta'],
  entities?: CaseItem[],
  links?: CaseItem[],
  stickers?: CaseItem[],
  postits?: CaseItem[],
  timeline?: unknown[],
): CaseData {
  return {
    version: FILE_VERSION,
    savedAt: new Date().toISOString(),
    meta: meta || {},
    entities: entities || [],
    links: links || [],
    stickers: stickers || [],
    postits: postits || [],
    timeline: timeline || [],
  };
}

/**
 * Save a case to disk.
 * @param {string} caseId
 * @param {object} data - { meta, entities, links, stickers, postits }
 * @param {object} opts - { encrypted: bool, password: string }
 */
export async function saveCaseFile(caseId: string, data: Partial<CaseData>, opts: SaveOptions = {}) {
  safeCaseId(caseId);
  const caseData = buildCaseData(data.meta, data.entities, data.links, data.stickers, data.postits, data.timeline);

  // Chiffré sans mot de passe : surtout PAS de repli silencieux sur le clair.
  // Le repli écrivait le graphe en JSON lisible ET supprimait le .enc existant.
  if (opts.encrypted && !opts.password) {
    throw new Error('Mot de passe requis pour écrire une enquête chiffrée');
  }

  let content: string;
  let ext: string;
  if (opts.encrypted && opts.password) {
    content = JSON.stringify(await encrypt(caseData, opts.password), null, 0);
    ext = '.enc';
  } else {
    content = JSON.stringify(caseData, null, 2);
    ext = '.json';
  }

  const filePath = path.join(CASES_DIR, `${caseId}${ext}`);
  const tmpPath = filePath + '.tmp';
  const bakPath = filePath + '.bak';

  // Écriture atomique : tmp (fsync) → sauvegarde de l'ancien → rename. L'autre
  // variante (.json/.enc) n'est supprimée qu'APRÈS le rename : la supprimer avant
  // laissait l'enquête sans aucun fichier si le rename échouait.
  const fd = fs.openSync(tmpPath, 'w');
  try { fs.writeFileSync(fd, content, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }

  if (fs.existsSync(filePath)) {
    try { fs.copyFileSync(filePath, bakPath); } catch (e) { /* best effort */ }
  }

  fs.renameSync(tmpPath, filePath);

  const other = path.join(CASES_DIR, `${caseId}${ext === '.enc' ? '.json' : '.enc'}`);
  if (fs.existsSync(other)) fs.unlinkSync(other);

  return { filePath, ext, size: Buffer.byteLength(content) };
}

/**
 * Load a case from disk.
 * @param {string} caseId
 * @param {string|null} password - required if encrypted
 * @returns {object} - { version, meta, entities, links, stickers, postits }
 */
export async function loadCaseFile(caseId: string, password: string | null = null): Promise<CaseData | null> {
  safeCaseId(caseId);
  const jsonPath = path.join(CASES_DIR, `${caseId}.json`);
  const encPath = path.join(CASES_DIR, `${caseId}.enc`);

  let filePath: string;
  let isEncrypted = false;

  if (fs.existsSync(encPath)) { filePath = encPath; isEncrypted = true; }
  else if (fs.existsSync(jsonPath)) { filePath = jsonPath; isEncrypted = false; }
  else return null; // No file - case has no data yet

  let parsed: CaseData | EncryptedEnvelope;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    // Fichier tronqué (coupure pendant l'écriture) : la dernière sauvegarde vaut
    // mieux qu'une enquête illisible.
    const bak = `${filePath}.bak`;
    if (!fs.existsSync(bak)) throw e;
    parsed = JSON.parse(fs.readFileSync(bak, 'utf8'));
  }

  if (isEncrypted) {
    if (!password) throw new Error('PASSWORD_REQUIRED');
    return await decrypt<CaseData>(parsed as EncryptedEnvelope, password);
  }

  return parsed as CaseData;
}

/**
 * Check if a case file exists and if it's encrypted.
 */
export function getCaseFileInfo(caseId: string): { exists: boolean; encrypted: boolean; size: number; path: string | null } {
  safeCaseId(caseId);
  const jsonPath = path.join(CASES_DIR, `${caseId}.json`);
  const encPath = path.join(CASES_DIR, `${caseId}.enc`);

  if (fs.existsSync(encPath)) {
    const stat = fs.statSync(encPath);
    return { exists: true, encrypted: true, size: stat.size, path: encPath };
  }
  if (fs.existsSync(jsonPath)) {
    const stat = fs.statSync(jsonPath);
    return { exists: true, encrypted: false, size: stat.size, path: jsonPath };
  }
  return { exists: false, encrypted: false, size: 0, path: null };
}

/**
 * Supprime TOUTES les traces d'une enquête sur le disque.
 *
 * Les variantes .bak (créées à chaque sauvegarde) et .tmp n'étaient pas
 * effacées : après suppression d'une enquête, une copie complète et lisible
 * de ses données restait indéfiniment dans data/cases/.
 */
export function deleteCaseFile(caseId: string) {
  safeCaseId(caseId);
  const targets: string[] = [];
  for (const ext of ['.json', '.enc']) {
    const base = path.join(CASES_DIR, `${caseId}${ext}`);
    targets.push(base, `${base}.bak`, `${base}.tmp`);
  }
  let removed = 0;
  for (const p of targets) {
    try { if (fs.existsSync(p)) { fs.unlinkSync(p); removed++; } } catch { /* best effort */ }
  }
  return removed;
}

/**
 * Supprime les résidus .bak/.tmp qui ne correspondent à aucune enquête vivante.
 * @param {Set<string>} liveCaseIds - identifiants encore présents en base
 */
export function purgeOrphanFiles(liveCaseIds: Set<string>) {
  const removed: string[] = [];
  let files: string[] = [];
  try { files = fs.readdirSync(CASES_DIR); } catch { return removed; }
  for (const f of files) {
    const m = f.match(/^(.+?)\.(json|enc)(\.bak|\.tmp)?$/);
    if (!m) continue;
    const [, caseId, , suffix] = m;
    // Un .bak/.tmp d'une enquête supprimée n'a plus aucune raison d'exister.
    if (!liveCaseIds.has(caseId)) {
      try { fs.unlinkSync(path.join(CASES_DIR, f)); removed.push(f); } catch {}
    } else if (suffix === '.tmp') {
      // Résidu d'une écriture interrompue
      try { fs.unlinkSync(path.join(CASES_DIR, f)); removed.push(f); } catch {}
    }
  }
  return removed;
}

/**
 * Get the raw file buffer for export/download.
 */
export function getCaseFileBuffer(caseId: string) {
  const info = getCaseFileInfo(caseId);
  if (!info.exists || !info.path) return null;
  return {
    buffer: fs.readFileSync(info.path),
    filename: `${caseId}${info.encrypted ? '.enc' : '.json'}`,
    encrypted: info.encrypted,
  };
}

/**
 * Import a case file from a buffer.
 * Returns the parsed data (decrypted if needed).
 */
export async function importCaseFile(caseId: string, buffer: Buffer, password: string | null = null) {
  safeCaseId(caseId);
  const raw = buffer.toString('utf8');
  const parsed = JSON.parse(raw);

  // Detect if encrypted (has salt/iv/tag/data fields)
  const isEncrypted = parsed.salt && parsed.iv && parsed.tag && parsed.data;

  if (isEncrypted) {
    if (!password) throw new Error('PASSWORD_REQUIRED');
    const data = await decrypt<CaseData>(parsed as EncryptedEnvelope, password);
    // Re-save with the provided password
    await saveCaseFile(caseId, data, { encrypted: true, password });
    return { data, encrypted: true };
  } else {
    // Plain JSON - might have version/meta/entities or be the raw data
    const data = parsed.version ? parsed : buildCaseData(parsed.meta, parsed.entities, parsed.links, parsed.stickers, parsed.postits, parsed.timeline);
    await saveCaseFile(caseId, data, { encrypted: false });
    return { data, encrypted: false };
  }
}
