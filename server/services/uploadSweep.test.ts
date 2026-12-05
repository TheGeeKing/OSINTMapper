import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sweepOrphanFiles, GRACE_MS } from './uploadSweep.ts';

const A = 'a1b2c3d4e5f6a1b2c3d4e5f6.png';
const B = 'b1b2c3d4e5f6a1b2c3d4e5f6.pdf';
const C = 'c1b2c3d4e5f6a1b2c3d4e5f6.jpg';
let dir: string;

const poser = (nom: string, ageMs: number) => {
  const p = path.join(dir, nom);
  fs.writeFileSync(p, 'x');
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(p, t, t);
};

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('balayage des pièces orphelines', () => {
  it('supprime un fichier ancien sans ligne en base, garde celui qui en a une', () => {
    poser(A, 2 * GRACE_MS); poser(B, 2 * GRACE_MS);
    const r = sweepOrphanFiles({ dir, known: new Set([B]) });
    expect(r.removed).toEqual([A]);
    expect(fs.existsSync(path.join(dir, A))).toBe(false);
    expect(fs.existsSync(path.join(dir, B))).toBe(true);
  });

  it('épargne un fichier récent (envoi en cours)', () => {
    poser(C, 1000);
    expect(sweepOrphanFiles({ dir, known: new Set() }).removed).toEqual([]);
    expect(fs.existsSync(path.join(dir, C))).toBe(true);
  });

  it('ne touche pas aux noms hors format', () => {
    poser('notes.txt', 2 * GRACE_MS);
    expect(sweepOrphanFiles({ dir, known: new Set() }).removed).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'notes.txt'))).toBe(true);
  });

  it('ne supprime rien en simulation', () => {
    poser(A, 2 * GRACE_MS);
    const r = sweepOrphanFiles({ dir, known: new Set(), dryRun: true });
    expect(r.removed).toEqual([A]);
    expect(fs.existsSync(path.join(dir, A))).toBe(true);
  });

  it('tolère un répertoire absent', () => {
    expect(sweepOrphanFiles({ dir: path.join(dir, 'nope'), known: new Set() }).removed).toEqual([]);
  });
});
