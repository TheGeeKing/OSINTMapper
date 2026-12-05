/**
 * Garde-fou de typage.
 *
 * `bunx tsc --noEmit` ne dit rien d'un `any` explicite : il le laisse passer
 * partout, et c'est précisément ce qui vide `strict` de son sens. Ce test échoue
 * si un nouveau `any` apparaît hors de la liste des exceptions documentées, si
 * une directive `@ts-ignore` / `@ts-nocheck` est ajoutée, ou si `strict` est
 * retiré de la configuration.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Les seuls `any` assumés, chacun justifié dans son fichier. */
const EXCEPTIONS = new Set([
  'server/testing/fakePrisma.ts',          // lignes SQLite de forme libre
  'server/testing/http.ts',                // corps de réponse JSON des tests
  'client/src/plugins/core/types.ts',      // panneaux de plugins : props propres à chaque plugin
]);

function sources(dossier: string, acc: string[] = []): string[] {
  for (const e of fs.readdirSync(dossier, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = path.join(dossier, e.name);
    if (e.isDirectory()) sources(p, acc);
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) acc.push(p);
  }
  return acc;
}

const sansCommentaires = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** `: any`, `as any`, `<any>`, `any[]`, `= any`, `| any`, `, any>` : l'usage d'un type, pas le mot en prose. */
const ANY_EXPLICITE = /(?::|\bas|<|,|=|\|)\s*any\b(?!\s*[:=]\s)/;

const fichiers = [
  ...sources(path.join(racine, 'client/src')),
  ...sources(path.join(racine, 'server')),
].map((f) => ({ rel: path.relative(racine, f).replace(/\\/g, '/'), code: fs.readFileSync(f, 'utf8') }));

describe('typage strict', () => {
  it('trouve bien des sources à contrôler', () => {
    expect(fichiers.length).toBeGreaterThan(100);
  });

  it('aucun `any` explicite hors des exceptions documentées', () => {
    const fautes = fichiers
      .filter(({ rel }) => !EXCEPTIONS.has(rel))
      .filter(({ rel }) => rel !== 'client/src/lib/typage.test.ts')
      .filter(({ code }) => sansCommentaires(code).split('\n').some((l) => ANY_EXPLICITE.test(l)))
      .map(({ rel }) => rel);
    expect(fautes).toEqual([]);
  });

  it('chaque exception est encore utilisée et documentée', () => {
    for (const rel of EXCEPTIONS) {
      const f = fichiers.find((x) => x.rel === rel);
      expect(f, `${rel} n'existe plus : retirez-le des exceptions`).toBeDefined();
      expect(ANY_EXPLICITE.test(sansCommentaires(f!.code)), `${rel} n'a plus de any : retirez-le des exceptions`).toBe(true);
      expect(f!.code, `${rel} doit justifier son any`).toMatch(/eslint-disable|any assumé|\bany\b[^\n]*(?:parce|because|justif)|Props propres/i);
    }
  });

  it('aucune directive qui coupe le contrôle de types', () => {
    const fautes = fichiers
      .filter(({ rel }) => rel !== 'client/src/lib/typage.test.ts')
      .filter(({ code }) => /@ts-(ignore|nocheck)\b/.test(code))
      .map(({ rel }) => rel);
    expect(fautes).toEqual([]);
  });

  it('tsconfig garde le mode strict', () => {
    const cfg = fs.readFileSync(path.join(racine, 'tsconfig.json'), 'utf8');
    expect(cfg).toMatch(/"strict"\s*:\s*true/);
  });
});
