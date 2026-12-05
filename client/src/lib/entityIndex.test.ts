import { describe, it, expect } from 'vitest';
import { identityTokens, buildIdentityIndex, findRelated, searchEntities, matchType, compact } from './entityIndex.ts';

let n = 0;
const ent = (subtype: string, label: string, props = {}, extra = {}) => ({
  id: 'e' + ++n, subtype, label, description: '', notes: '', metadata: { props, ...((extra as any).metadata || {}) }, ...extra, ...((extra as any).metadata ? { metadata: { props, ...(extra as any).metadata } } : {}),
});

describe('matchType', () => {
  it('derives the shared namespace from the validator, or from an explicit match', () => {
    expect(matchType({ validate: 'ipv4' })).toBe('ip');
    expect(matchType({ validate: ['ipv6', 'len'] })).toBe('ip');
    expect(matchType({ validate: { name: 'phoneE164' } })).toBe('phone');
    expect(matchType({ validate: 'date' })).toBeNull();
    expect(matchType({})).toBeNull();
    expect(matchType({ match: 'plate', validate: { name: 'regex' } })).toBe('plate');
  });
});

describe('compact', () => {
  it('drops case, accents and punctuation', () => {
    expect(compact('+33 6-12.34 56 78')).toBe('33612345678');
    expect(compact('Éléonore  D.')).toBe('eleonored');
    expect(compact(null)).toBe('');
  });
});

describe('identityTokens', () => {
  it('uses the identifier of the subtype, normalized', () => {
    const t = identityTokens(ent('email_gmail', 'x', { email: ' Bob@Gmail.com ' }));
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ token: 'm:email:bobgmailcom', key: 'email', type: 'email' });
  });
  it('indexes shared-identity fields that are not the identifier (an IMEI on a phone)', () => {
    const t = identityTokens(ent('phone_iphone', 'Téléphone de Bob', { number: '06 12 34 56 78'.replace(/^0/, '+33 '), imei: '490154203237518' }));
    expect(t.map(x => x.token).sort()).toEqual(['m:imei:490154203237518', 'm:phone:33612345678']);
  });
  it('an identifier without a shared namespace is scoped to its subtype', () => {
    const t = identityTokens(ent('instagram', 'x', { handle: '@bob_92' }));
    expect(t[0].token).toBe('s:instagram:handle:bob92');
    expect(t[0].type).toBeNull();
  });
  it('falls back to the label when the identifier field is empty (cases written before the schema)', () => {
    const t = identityTokens(ent('tech_imei', '490154203237518'));
    expect(t).toEqual([expect.objectContaining({ token: 'm:imei:490154203237518', fromLabel: true })]);
    expect(identityTokens(ent('tech_imei', '490154203237518', { value: '' }))[0].fromLabel).toBe(true);
    expect(identityTokens(ent('tech_imei', 'label', { value: '490154203237518' }))[0].fromLabel).toBe(false);
  });
  it('ignores empty, tiny and non-textual values, and types without fields', () => {
    expect(identityTokens(ent('email_gmail', '', { email: '' }))).toEqual([]);
    expect(identityTokens(ent('instagram', '', { handle: 'a' }))).toEqual([]);
    expect(identityTokens(ent('custom_note', 'Une note'))).toEqual([]);
    expect(identityTokens(null)).toEqual([]);
    expect(identityTokens({ id: 'x', subtype: 'unknown_thing', label: 'x' })).toEqual([]);
  });
  it('reads location coordinates from metadata without choking on them', () => {
    const e = { id: 'l1', subtype: 'loc_gps', label: 'Gare', metadata: { lat: '48.85', lng: '2.35' } };
    expect(() => identityTokens(e)).not.toThrow();
  });
});

describe('findRelated', () => {
  const imei = '490154203237518';
  const phone = ent('phone_iphone', 'iPhone de Bob', { imei });
  const tech = ent('tech_imei', imei);
  const twin = ent('phone_android', 'Autre appareil', { imei });
  const other = ent('tech_imei', '356938035643809');
  const all = [phone, tech, twin, other];

  it('finds the same value across entity types, flagged as related', () => {
    const r = findRelated(tech, all);
    expect(r.map(x => x.entity.id).sort()).toEqual([phone.id, twin.id].sort());
    expect(r.every(x => !x.duplicate)).toBe(true);
    expect(r[0].shared[0]).toMatchObject({ key: 'value', type: 'imei', value: imei });
  });
  it('same subtype and same value is a duplicate, listed first', () => {
    const dup = ent('tech_imei', imei);
    const r = findRelated(tech, [...all, dup]);
    expect(r[0]).toMatchObject({ duplicate: true });
    expect(r[0].entity.id).toBe(dup.id);
    expect(r.slice(1).every(x => !x.duplicate)).toBe(true);
  });
  it('never returns the entity itself, nor entities with other values', () => {
    expect(findRelated(tech, all).some(x => x.entity.id === tech.id || x.entity.id === other.id)).toBe(false);
    expect(findRelated(other, all)).toEqual([]);
  });
  it('says when a link already exists, in either direction', () => {
    const r = findRelated(tech, all, [{ id: 'l', from: phone.id, to: tech.id }]);
    expect(r.find(x => x.entity.id === phone.id)!.linked).toBe(true);
    expect(r.find(x => x.entity.id === twin.id)!.linked).toBe(false);
    expect(findRelated(tech, all, [{ id: 'l', from: tech.id, to: twin.id }]).find(x => x.entity.id === twin.id)!.linked).toBe(true);
  });
  it('matches formatting differences: spaced IBAN against a compact one, mixed-case email', () => {
    const a = ent('fin_iban', 'Compte A', { iban: 'GB82WEST12345698765432' });
    const b = ent('fin_iban', 'GB82 WEST 1234 5698 7654 32');
    expect(findRelated(a, [a, b])[0]).toMatchObject({ duplicate: true });
    const m1 = ent('email_gmail', 'm1', { email: 'Bob@Gmail.com' });
    const m2 = ent('fin_paypal', 'm2', { email: 'bob@gmail.com' });
    expect(findRelated(m1, [m1, m2])).toHaveLength(1);
  });
  it('a plate read by a LAPI camera meets the vehicle', () => {
    const car = ent('vehicle_car', 'Clio', { plate: 'AB-123-CD', registered_country: 'FR' });
    const read = ent('evi_lapi', 'Passage A6', { plate: 'ab 123 cd' });
    expect(findRelated(car, [car, read])).toHaveLength(1);
  });
  it('a file hash links media, evidence and technical hashes', () => {
    const h = 'a'.repeat(64);
    const img = ent('media_image', 'photo.jpg', { sha256: h });
    const hash = ent('tech_hash', h, { algorithm: 'sha256' });
    expect(findRelated(img, [img, hash])).toHaveLength(1);
  });
  it('handles with no shared namespace only match within the same subtype', () => {
    const ig = ent('instagram', 'ig', { handle: 'bob_92' });
    const tw = ent('x_twitter', 'tw', { handle: 'bob_92' });
    const ig2 = ent('instagram', 'ig2', { handle: '@Bob_92' });
    expect(findRelated(ig, [ig, tw, ig2]).map(x => x.entity.id)).toEqual([ig2.id]);
  });
  it('reuses a prebuilt index and copes with missing arguments', () => {
    const index = buildIdentityIndex(all);
    expect(findRelated(tech, all, [], index)).toHaveLength(2);
    expect(findRelated(null, all)).toEqual([]);
    expect(findRelated(tech, undefined)).toEqual([]);
  });
});

describe('searchEntities', () => {
  const bob = ent('person_suspect', 'Bob Martin', { first_name: 'Bob', last_name: 'Martin', national_id: '1850175123456' }, { metadata: { tags: ['Lyon'], aliases: ['Bobby'] }, description: 'Vu à la gare' });
  const mobile = ent('phone_mobile', 'Portable', { number: '+33612345678' });
  const gare = ent('loc_address', 'Gare de Lyon', {}, { metadata: { address: '12 rue de Bercy' } });
  const noteOnly = ent('custom_note', 'Rappel', {}, { notes: 'penser à appeler Martin' });
  const all = [bob, mobile, gare, noteOnly];

  it('needs at least two characters and returns nothing for empty input', () => {
    expect(searchEntities(all, '')).toEqual([]);
    expect(searchEntities(all, 'b')).toEqual([]);
    expect(searchEntities(all, '   ')).toEqual([]);
    expect(searchEntities(all, null)).toEqual([]);
    expect(searchEntities(null, 'bob')).toEqual([]);
  });
  it('finds by name, ignoring case and accents', () => {
    expect(searchEntities(all, 'GARE')[0].entity.id).toBe(gare.id);
    expect(searchEntities([ent('person_male', 'Éléonore')], 'eleonore')).toHaveLength(1);
  });
  it('finds a phone however it is typed, and says which field matched', () => {
    for (const q of ['+33 6 12 34 56 78', '0612345678'.replace(/^0/, '+33'), '33612345678']) {
      const r = searchEntities(all, q);
      expect(r[0].entity.id, q).toBe(mobile.id);
    }
    const r = searchEntities(all, '61234');
    expect(r[0]).toMatchObject({ entity: { id: mobile.id }, where: { labelKey: 'champ.number', value: '+33612345678' } });
  });
  it('finds by field value, tag, alias, address, description and notes', () => {
    expect(searchEntities(all, '1850175')[0]!.where!.labelKey).toBe('champ.national_id');
    expect(searchEntities(all, 'bobby')[0]!.where!.labelKey).toBe('panneau.champ.alias');
    expect(searchEntities(all, 'bercy')[0]).toMatchObject({ entity: { id: gare.id }, where: { labelKey: 'panneau.champ.adresse' } });
    expect(searchEntities(all, 'vu à la')[0]!.where!.labelKey).toBe('panneau.champ.description');
    expect(searchEntities(all, 'appeler')[0]).toMatchObject({ entity: { id: noteOnly.id }, where: { labelKey: 'panneau.champ.notes' } });
  });
  it('ranks a name match above a field match, and notes last', () => {
    const r = searchEntities(all, 'martin');
    expect(r.map(x => x.entity.id)).toEqual([bob.id, noteOnly.id]);
    expect(r[0].score).toBeGreaterThan(r[1].score);
  });
  it('an exact identifier value outranks a partial name match', () => {
    const near = ent('person_male', 'Appelé 1850175123456 par erreur');
    const r = searchEntities([near, bob], '1850175123456');
    expect(r[0].entity.id).toBe(bob.id);
  });
  it('reports a name match with no `where`', () => {
    expect(searchEntities(all, 'portable')[0].where).toBeNull();
  });
  it('respects the limit and gives stable results', () => {
    const many = Array.from({ length: 50 }, (_, i) => ent('person_male', 'Dupont ' + String(i).padStart(2, '0')));
    const r = searchEntities(many, 'dupont', { limit: 10 });
    expect(r).toHaveLength(10);
    expect(r.map(x => x.entity.label)).toEqual(many.slice(0, 10).map(e => e.label));
  });
  it('returns nothing when nothing matches', () => {
    expect(searchEntities(all, 'zzzzzz')).toEqual([]);
  });
});

describe('free rows in search', () => {
  it('finds a value typed in a free row and names the row', () => {
    const e = ent('person_male', 'Bob', {}, { metadata: { custom_rows: [{ id: 'a', key: 'Pointure', value: '43', sensitive: false }, { id: 'b', key: 'Tatouage', value: 'dragon sur le bras', sensitive: false }] } });
    const r = searchEntities([e], 'dragon');
    expect(r[0].where).toMatchObject({ label: 'Tatouage', value: 'dragon sur le bras' });
  });
});
