/**
 * Balayage des pièces jointes orphelines.
 *
 * Un fichier de `data/uploads/` sans ligne `Upload` en base n'est servi à
 * personne (la route de lecture exige la ligne) mais occupe le disque : écriture
 * interrompue entre le fichier et l'enregistrement, ligne retirée à la main,
 * restauration d'une base plus ancienne.
 *
 * Volontairement prudent :
 *   - seuls les fichiers SANS ligne en base sont supprimés. On ne cherche pas
 *     les pièces « non référencées par le graphe » : les enquêtes chiffrées sont
 *     illisibles sans clé, on risquerait de supprimer des fichiers en usage ;
 *   - un délai de grâce protège un envoi en cours (le fichier est écrit AVANT
 *     que sa ligne ne soit créée) ;
 *   - seuls les noms au format attendu sont touchés.
 */
import fs from 'fs';
import path from 'path';
import { UPLOAD_ID_RE } from './uploads.ts';

export const GRACE_MS = 24 * 60 * 60 * 1000;
export const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * @param {object} o
 * @param {string} o.dir        répertoire des pièces jointes
 * @param {Set<string>} o.known identifiants présents en base
 * @param {number} [o.graceMs]
 * @param {number} [o.now]
 * @param {boolean} [o.dryRun]
 * @returns {{ removed: string[], bytes: number }}
 */
export interface SweepArgs { dir: string; known: Set<string>; graceMs?: number; now?: number; dryRun?: boolean }

export function sweepOrphanFiles({ dir, known, graceMs = GRACE_MS, now = Date.now(), dryRun = false }: SweepArgs) {
  const removed: string[] = [];
  let bytes = 0;
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return { removed, bytes }; }
  for (const name of names) {
    if (!UPLOAD_ID_RE.test(name) || known.has(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || now - st.mtimeMs < graceMs) continue;
      if (!dryRun) fs.unlinkSync(full);
      removed.push(name);
      bytes += st.size;
    } catch { /* disparu entre-temps */ }
  }
  return { removed, bytes };
}

/** Balayage complet : lit les identifiants connus en base, puis nettoie. */
export async function sweepUploads(
  prisma: { upload: { findMany(args: { select: { id: boolean } }): Promise<{ id: string }[]> } },
  dir: string,
  opts: Partial<Parameters<typeof sweepOrphanFiles>[0]> = {},
) {
  const rows = await prisma.upload.findMany({ select: { id: true } });
  return sweepOrphanFiles({ dir, known: new Set(rows.map((r) => r.id)), ...opts });
}

/** Lance un balayage au démarrage puis périodiquement. Ne retient pas le process. */
export function scheduleUploadSweep(prisma: Parameters<typeof sweepUploads>[0], dir: string) {
  const run = () => sweepUploads(prisma, dir)
    .then(({ removed, bytes }) => {
      if (removed.length) console.log(`  [uploads] ${removed.length} pièce(s) orpheline(s) supprimée(s) (${bytes} o)`);
    })
    .catch((e) => console.error('  [uploads] balayage:', e.message));
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, SWEEP_INTERVAL_MS).unref();
}
