import { describe, it, expect } from 'vitest';
import { fieldRows, buildCaseJson } from './caseExport.ts';

const tr = (k: string) => `[${k}]`;
const ent = (id: string, subtype: string, label: string, props = {}, metadata = {}) => ({ id, subtype, label, metadata: { props, ...metadata } });

describe('fieldRows', () => {
  it('lists filled schema fields with translated labels, in schema order', () => {
    const rows = fieldRows(ent('p', 'person_suspect', 'Bob', { last_name: 'Martin', first_name: 'Bob', offence: 'Fraude' }), { tr });
    expect(rows).toEqual([
      { key: 'first_name', label: '[champ.first_name]', value: 'Bob' },
      { key: 'last_name', label: '[champ.last_name]', value: 'Martin' },
      { key: 'offence', label: '[champ.offence]', value: 'Fraude' },
    ]);
  });
  it('skips empty values and entities without schema', () => {
    expect(fieldRows(ent('p', 'person_male', 'x', { first_name: '', last_name: '  '.trim() }), { tr })).toEqual([]);
    expect(fieldRows(ent('n', 'custom_note', 'x'), { tr })).toEqual([]);
    expect(fieldRows(null, { tr })).toEqual([]);
  });
  it('formats booleans, selects and entity references', () => {
    const owner = ent('o', 'person_male', 'Alice');
    const rows = fieldRows(ent('c', 'phone_sim', 'x', { pin_known: true, number: '+33612345678' }), { tr });
    expect(rows.find(r => r.key === 'pin_known')!.value).toBe('[export.oui]');
    expect(fieldRows(ent('c', 'phone_sim', 'x', { pin_known: false }), { tr })[0].value).toBe('[export.non]');
    expect(fieldRows(ent('p', 'person_suspect', 'x', { custody_status: 'wanted' }), { tr })[0].value).toBe('[champ.custody_status.wanted]');
    expect(fieldRows(ent('t', 'tech_hash', 'x', { algorithm: 'sha256' }), { tr })[0].value).toBe('sha256');
    expect(fieldRows(ent('p', 'phone_iphone', 'x', { owner: 'o' }), { tr, byId: new Map([['o', owner]]) })[0].value).toBe('Alice');
    expect(fieldRows(ent('p', 'phone_iphone', 'x', { owner: 'gone' }), { tr })[0].value).toBe('gone');
  });
  it('reads location fields stored at metadata.* and leaves the combined coordinates out', () => {
    const rows = fieldRows({ id: 'l', subtype: 'loc_address', label: 'Gare', metadata: { lat: '48.85', lng: '2.35', address: '1 rue X' } }, { tr });
    expect(rows.map(r => r.key)).toEqual(['lat', 'lng', 'address']);
  });
});

describe('buildCaseJson', () => {
  const now = new Date('2026-01-02T03:04:05Z');
  const iban = { ...ent('f', 'fin_iban', 'GB82WEST12345698765432', { iban: 'GB82WEST12345698765432' }), description: '', notes: '' };
  type Exporte = ReturnType<typeof buildCaseJson> & { redaction?: { masked: number; note?: string }; entities: { label: string; metadata: { props: Record<string, string> } }[]; stickers: unknown[] };
  const exporte = (a?: Parameters<typeof buildCaseJson>[0]) => buildCaseJson(a) as unknown as Exporte;
  const base = { caseInfo: { title: 'Dossier' }, entities: [iban], links: [{ id: 'l' }], stickers: [{ id: 's' }], postits: [{ id: 'p' }], now };

  it('full mode keeps everything as it is, props included', () => {
    const d = exporte(base);
    expect(d).toEqual({ version: '5.0', exportMode: 'full', caseInfo: { title: 'Dossier' }, entities: [iban], links: [{ id: 'l' }], stickers: [{ id: 's' }], postits: [{ id: 'p' }], exportedAt: '2026-01-02T03:04:05.000Z' });
    expect(d.entities[0].metadata.props.iban).toBe('GB82WEST12345698765432');
    expect(d.redaction).toBeUndefined();
  });
  it('redacted mode masks, says so, and reports how many values', () => {
    const d = exporte({ ...base, redact: true, note: 'free text not scanned' });
    expect(d.exportMode).toBe('redacted');
    expect(d.redaction).toEqual({ masked: 2, note: 'free text not scanned' });
    expect(d.entities[0].metadata.props.iban).toBe('•••• 5432');
    expect(d.entities[0].label).toBe('•••• 5432');
    expect(JSON.stringify(d)).not.toContain('GB82WEST');
    expect(d.stickers).toEqual([{ id: 's' }]);
  });
  it('does not mutate its input and defaults gracefully', () => {
    const before = JSON.stringify(base.entities);
    buildCaseJson({ ...base, redact: true });
    expect(JSON.stringify(base.entities)).toBe(before);
    expect(buildCaseJson().exportMode).toBe('full');
    expect(exporte({ redact: true }).redaction?.masked).toBe(0);
  });
});

describe('free rows in exports', () => {
  it('lists them after the schema fields under their own key', () => {
    const e = { id: 'z', subtype: 'person_male', label: 'Bob', metadata: { props: { first_name: 'Bob' }, custom_rows: [{ id: 'a', key: 'Pointure', value: '43' }, { id: 'b', key: '', value: '' }] } };
    const rows = fieldRows(e, { tr: (k: string) => k });
    expect(rows.at(-1)).toMatchObject({ label: 'Pointure', value: '43', free: true });
    expect(rows).toHaveLength(2);
  });
});
