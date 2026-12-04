import { describe, it, expect, vi, beforeEach } from 'vitest';

// jsPDF is replaced by a recorder: the test reads what would be printed,
// instead of decoding a binary PDF.
const printed = [];
let saved = null;
vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor() {
      return new Proxy(this, { get: (t, p) => (p in t ? t[p] : () => {}) });
    }
    text(t) { (Array.isArray(t) ? t : [t]).forEach(x => printed.push(String(x))); }
    splitTextToSize(t) { return [String(t)]; }
    save(name) { saved = name; }
  },
}));
vi.mock('html2canvas', () => ({ default: async () => ({ toDataURL: () => '', width: 1, height: 1 }) }));

import { exporterPdf } from './exportPdf.js';
import fr from '../i18n/fr.js';

const tr = (k, p) => (fr[k] || k).replace(/\{(\w+)\}/g, (_, n) => p?.[n] ?? '');
const IBAN = 'GB82WEST12345698765432';
const entities = [
  { id: 'f1', type: 'financial', subtype: 'fin_iban', label: IBAN, description: 'Compte principal', notes: '', color: '#16a34a', author: 'moi', createdAt: '2026-01-01', metadata: { status: 'confirmed', props: { iban: IBAN, bank: 'Barclays' } } },
  { id: 'p1', type: 'person', subtype: 'person_suspect', label: 'Bob Martin', description: `Titulaire du compte ${IBAN}`, notes: '', color: '#ef4444', author: 'moi', createdAt: '2026-01-01',
    metadata: { status: 'unverified', props: { first_name: 'Bob', national_id: '1850175123456', custody_status: 'wanted', owner_ref: 'f1' }, files: [{ url: '/x.png' }] } },
];
const links = [{ id: 'l1', from: 'p1', to: 'f1', type: 'owns', label: `détient ${IBAN}`, confidence: 60 }];
const timeline = [{ timestamp: '2026-01-01', action: `Entité ${IBAN} créée`, user: 'moi' }];
const run = (extra = {}) => exporterPdf({ entities, links, stickers: [], timeline, caseInfo: { title: 'Dossier' }, canvasEl: null, theme: { success: '#16a34a', warning: '#f59e0b', danger: '#ef4444', accent: '#3b82f6' }, tr, ...extra });
const text = () => printed.join('\n');

beforeEach(() => { printed.length = 0; saved = null; });

describe('PDF export, full', () => {
  it('prints the schema fields with their labels and every value as entered', async () => {
    await run();
    const out = text();
    expect(saved).toMatch(/^Dossier_.*\.pdf$/);
    expect(out).toContain(fr['pdf.champsSpecifiques']);
    expect(out).toContain(fr['champ.first_name'] + ':');
    expect(out).toContain('Bob');
    expect(out).toContain(fr['champ.custody_status.wanted']);
    expect(out).toContain(IBAN);
    expect(out).toContain('1850175123456');
  });
  it('no longer prints "[object Object]" for the props bag, nor the raw props key', async () => {
    await run();
    expect(text()).not.toContain('[object Object]');
    expect(text()).not.toMatch(/\bprops\b/);
  });
  it('carries no redaction banner', async () => {
    await run();
    expect(text()).not.toContain('EXPORT EXPURGÉ');
    expect(text()).not.toContain(fr['menu.suffixeExpurge']);
  });
});

describe('PDF export, redacted', () => {
  it('shows the banner with the number of masked values, and the note', async () => {
    await run({ redact: true });
    const out = text();
    expect(out).toContain('EXPORT EXPURGÉ : 6 valeur(s) masquée(s)');
    expect(out).toContain(fr['pdf.expurgeNote']);
    expect(out).toContain(fr['menu.suffixeExpurge']);
  });
  it('hides the sensitive values everywhere they were written: fields, names, descriptions, links, timeline', async () => {
    await run({ redact: true });
    const out = text();
    expect(out).not.toContain(IBAN);
    expect(out).not.toContain('1850175123456');
    expect(out).not.toContain('GB82WEST');
    expect(out).toContain('•••• 5432');
    expect(out).toContain('•••• 3456');
  });
  it('keeps everything that is not sensitive', async () => {
    await run({ redact: true });
    const out = text();
    for (const keep of ['Bob Martin', 'Barclays', 'Compte principal', 'Dossier']) expect(out).toContain(keep);
  });
  it('does not modify the data it was given', async () => {
    const before = JSON.stringify({ entities, links, timeline });
    await run({ redact: true });
    expect(JSON.stringify({ entities, links, timeline })).toBe(before);
  });
});
