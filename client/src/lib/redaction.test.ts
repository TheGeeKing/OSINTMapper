import { describe, it, expect } from 'vitest';
import { maskValue, redactCase, MASK } from './redaction.ts';

interface Meta { props: Record<string, string>; tags: string[]; aliases: string[]; _history: { action: string }[]; custom_rows: { value: string }[]; [k: string]: unknown }
const ent = (id: string, subtype: string, label: string, props: Record<string, string> = {}, extra: Record<string, unknown> & { metadata?: Record<string, unknown> } = {}) => ({
  id, subtype, label, description: '', notes: '', ...extra, metadata: { props, ...(extra.metadata || {}) } as Meta,
});

describe('maskValue', () => {
  it('all hides everything, whatever the length', () => {
    expect(maskValue('1850175123456', 'all')).toBe('••••');
    expect(maskValue('x', 'all')).toBe('••••');
    expect(maskValue('abc')).toBe('••••');
    expect(maskValue('', 'all')).toBe('••••');
    expect(maskValue(null)).toBe('••••');
  });
  it('last4 keeps the last four letters or digits only', () => {
    expect(maskValue('1850175123456', 'last4')).toBe('•••• 3456');
    expect(maskValue('GB82 WEST 1234 5698 7654 32', 'last4')).toBe('•••• 5432');
    expect(maskValue('1234', 'last4')).toBe('••••');
    expect(maskValue('12', 'last4')).toBe('••••');
  });
  it('first6last4 keeps card-style ends and the length', () => {
    expect(maskValue('4111111111111111', 'first6last4')).toBe('411111' + MASK.repeat(6) + '1111');
    expect(maskValue('4111 1111 1111 1111', 'first6last4')).toBe('411111' + MASK.repeat(6) + '1111');
    expect(maskValue('411111111', 'first6last4')).toBe('••••');
  });
  it('an unknown style behaves like all', () => {
    expect(maskValue('1850175123456', 'whatever')).toBe('••••');
  });
  it('never leaks the middle of the value', () => {
    for (const style of ['all', 'last4', 'first6last4']) {
      const m = maskValue('SECRETMIDDLEVALUE99', style);
      expect(m).not.toContain('MIDDLE');
    }
  });
});

describe('redactCase: schema fields', () => {
  const bob = ent('p1', 'person_male', 'Bob Martin', { first_name: 'Bob', national_id: '1850175123456' });
  const iban = ent('f1', 'fin_iban', 'Compte courant', { iban: 'GB82WEST12345698765432', bank: 'Barclays' });
  const card = ent('f2', 'fin_card', 'Carte', { pan: '4111111111111111', issuer: 'Visa' });
  const key = ent('t1', 'tech_apikey', 'Clé', { value: 'sk_live_abcdef123456', service: 'Stripe' });
  const mac = ent('t2', 'tech_mac', 'Routeur', { value: '00:1A:2B:3C:4D:5E' });

  it('masks each sensitive field in its own style and leaves the others alone', () => {
    const r = redactCase({ entities: [bob, iban, card, key, mac] });
    const by = Object.fromEntries(r.entities.map((e) => [e.id, e]));
    expect(by.p1.metadata.props).toEqual({ first_name: 'Bob', national_id: '•••• 3456' });
    expect(by.f1.metadata.props).toEqual({ iban: '•••• 5432', bank: 'Barclays' });
    expect(by.f2.metadata.props.pan).toBe('411111••••••1111');
    expect(by.f2.metadata.props.issuer).toBe('Visa');
    expect(by.t1.metadata.props).toEqual({ value: '••••', service: 'Stripe' });
    expect(by.t2.metadata.props.value).toBe('00:1A:2B:3C:4D:5E');
    expect(r.masked).toBe(4);
  });
  it('does not touch the original entities', () => {
    const before = JSON.stringify([bob, iban]);
    const r = redactCase({ entities: [bob, iban] });
    expect(JSON.stringify([bob, iban])).toBe(before);
    expect(r.entities[0]).not.toBe(bob);
    expect(r.entities[0].metadata).not.toBe(bob.metadata);
  });
  it('empty or missing values are not counted and entities without schema pass through', () => {
    const empty = ent('p2', 'person_male', 'Alice', { national_id: '' });
    const note = { id: 'n1', subtype: 'custom_note', label: 'Rappel', metadata: {} };
    const r = redactCase({ entities: [empty, note] });
    expect(r.masked).toBe(0);
    expect(r.entities[1]).toEqual(note);
  });
  it('drops the raw input kept before normalization', () => {
    const e = ent('f3', 'fin_iban', 'x', { iban: 'GB82WEST12345698765432' }, { metadata: { props_raw: { iban: 'gb82 west 1234 5698 7654 32', bank: 'raw bank' } } });
    const r = redactCase({ entities: [e] });
    expect(r.entities[0].metadata.props_raw).toEqual({ bank: 'raw bank' });
    expect(JSON.stringify(r)).not.toContain('gb82 west');
  });
  it('handles legacy subtype ids and entities with no metadata at all', () => {
    expect(() => redactCase({ entities: [{ id: 'z', subtype: 'fin_transaction', label: 'x' }, { id: 'y', label: 'no subtype' }] })).not.toThrow();
  });
});

describe('redactCase: the same value written elsewhere', () => {
  const iban = ent('f1', 'fin_iban', 'GB82WEST12345698765432', { iban: 'GB82WEST12345698765432' }, { description: 'Compte GB82WEST12345698765432 ouvert en 2019', notes: 'virement vers gb82west12345698765432' });
  const other = ent('p1', 'person_male', 'Titulaire du GB82WEST12345698765432', {}, { metadata: { tags: ['iban GB82WEST12345698765432', 'ok'], aliases: ['Bobby'], _history: [{ date: 'd', action: 'a saisi GB82WEST12345698765432' }] }, comments: [{ id: 'c', text: 'voir GB82WEST12345698765432' }] });
  const link = { id: 'l1', from: 'p1', to: 'f1', label: 'titulaire de GB82WEST12345698765432' };
  const r = redactCase({
    entities: [iban, other], links: [link],
    caseInfo: { title: 'Dossier', description: 'Enquête sur GB82WEST12345698765432' },
    timeline: [{ action: 'Entité GB82WEST12345698765432 créée', user: 'moi' }],
  });

  it('scrubs the node label, description and notes (case-insensitive)', () => {
    expect(r.entities[0].label).toBe('•••• 5432');
    expect(r.entities[0].description).toBe('Compte •••• 5432 ouvert en 2019');
    expect(r.entities[0].notes).toBe('virement vers •••• 5432');
  });
  it('scrubs other entities: label, tags, history, comments', () => {
    expect(r.entities[1].label).toBe('Titulaire du •••• 5432');
    expect(r.entities[1].metadata.tags).toEqual(['iban •••• 5432', 'ok']);
    expect(r.entities[1].metadata.aliases).toEqual(['Bobby']);
    expect(r.entities[1].metadata._history[0].action).toBe('a saisi •••• 5432');
    expect((r.entities[1] as unknown as { comments: { text: string }[] }).comments[0].text).toBe('voir •••• 5432');
  });
  it('scrubs link labels, case info and the timeline', () => {
    expect(r.links[0].label).toBe('titulaire de •••• 5432');
    expect(r.caseInfo).toEqual({ title: 'Dossier', description: 'Enquête sur •••• 5432' });
    expect(r.timeline[0]).toEqual({ action: 'Entité •••• 5432 créée', user: 'moi' });
  });
  it('leaves no trace of the value anywhere in the output', () => {
    expect(JSON.stringify(r).toLowerCase()).not.toContain('gb82west');
  });
  it('counts the field and every replacement', () => {
    // 1 field + label/description/notes (3) + label/tag/history/comment (4)
    // + link label (1) + case description (1) + timeline (1)
    expect(r.masked).toBe(1 + 3 + 4 + 1 + 1 + 1);
  });
  it('does not scrub values too short to be told apart from ordinary text', () => {
    const shortKey = ent('t1', 'tech_apikey', 'Clé', { value: 'abc12' }, { description: 'abc12 est court' });
    const text = ent('t2', 'custom_note', 'abc12 dans un texte');
    const out = redactCase({ entities: [shortKey, text] });
    expect(out.entities[0].metadata.props.value).toBe('••••');
    expect(out.entities[0].description).toBe('abc12 est court');
    expect(out.entities[1].label).toBe('abc12 dans un texte');
  });
  it('replaces longer secrets before shorter ones they contain', () => {
    const a = ent('a', 'tech_apikey', 'k1', { value: 'secret-token-1234567890' });
    const b = ent('b', 'tech_apikey', 'k2', { value: 'token-1234567890' });
    const t = ent('c', 'custom_note', 'x', {}, { notes: 'secret-token-1234567890 et token-1234567890' });
    const out = redactCase({ entities: [a, b, t] });
    expect(out.entities[2].notes).toBe('•••• et ••••');
  });
  it('treats regex characters in a value literally', () => {
    const k = ent('k', 'tech_apikey', 'k', { value: 'a+b(c)[d]*e.f?g$' });
    const t = ent('t', 'custom_note', 'x', {}, { notes: 'clé a+b(c)[d]*e.f?g$ et aXb' });
    expect(redactCase({ entities: [k, t] }).entities[1].notes).toBe('clé •••• et aXb');
  });
});

describe('redactCase: defaults', () => {
  it('accepts an empty call and keeps the shape', () => {
    expect(redactCase()).toEqual({ entities: [], links: [], caseInfo: {}, timeline: [], masked: 0 });
  });
});

describe('free rows', () => {
  const e = { id: 'z', subtype: 'person_male', label: 'Bob', description: 'code SECRET-4242 noté', metadata: { custom_rows: [
    { id: 'a', key: 'Code', value: 'SECRET-4242', sensitive: true },
    { id: 'b', key: 'Pointure', value: '43', sensitive: false }] } };
  it('masks sensitive rows only, and scrubs the value from free text', () => {
    const r = redactCase({ entities: [e] });
    expect(r.entities[0].metadata.custom_rows.map((x) => x.value)).toEqual(['••••', '43']);
    expect(r.entities[0].description).not.toContain('SECRET-4242');
    expect(r.masked).toBe(2);
    expect(e.metadata.custom_rows[0].value).toBe('SECRET-4242');
  });
});
