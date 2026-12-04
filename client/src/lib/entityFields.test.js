import { describe, it, expect } from 'vitest';
import { getFields, getRules, getIdentifierField, getSection, readFieldValue, writeFieldValue, collectValues, checkEntityProps, needsReview, lintSchema, FIELD_SCHEMA } from './entityFields.js';
import { ERROR_KEYS } from './entityValidators.js';
import { ALL_ITEMS } from './constants.jsx';
import fr from '../i18n/fr.js';
import en from '../i18n/en.js';
import de from '../i18n/de.js';

const f = (key, extra = {}) => ({ key, kind: 'text', labelKey: 'champ.' + key, ...extra });

const schema = {
  categories: {
    techid: {
      fields: [f('value', { identifier: true }), f('note')],
      rules: [{ id: 'len', fields: ['algorithm', 'value'], check: 'hashLength' }],
    },
    financial: [f('holder')],
  },
  subtypes: {
    tech_mac: [f('value', { identifier: true, validate: 'mac', normalize: 'trim' }), f('vendor')],
    tech_hash: { fields: [f('algorithm', { kind: 'select', options: [{ id: 'md5' }, { id: 'sha256' }] })], hide: ['note'] },
    fin_iban: [f('iban', { identifier: true, validate: 'iban', normalize: ['stripSpaces', 'uppercaseNoSep'], required: true })],
  },
};

describe('getFields', () => {
  it('returns category fields for a subtype with no entry of its own', () => {
    expect(getFields('tech_imei', schema).map(x => x.key)).toEqual(['value', 'note']);
    expect(getFields('fin_card', schema).map(x => x.key)).toEqual(['holder']);
  });
  it('a subtype field with the same key replaces the inherited one, new ones are appended', () => {
    const fields = getFields('tech_mac', schema);
    expect(fields.map(x => x.key)).toEqual(['value', 'note', 'vendor']);
    expect(fields[0].validate).toBe('mac');
  });
  it('hide removes inherited fields', () => {
    expect(getFields('tech_hash', schema).map(x => x.key)).toEqual(['value', 'algorithm']);
  });
  it('unknown subtypes and categories without entries give no fields, never throw', () => {
    expect(getFields('does_not_exist', schema)).toEqual([]);
    expect(getFields('person_male', schema)).toEqual([]);
    expect(getFields(undefined, schema)).toEqual([]);
  });
  it('legacy subtype ids resolve through ALL_ITEMS', () => {
    expect(getFields('tech_imei', schema)).toHaveLength(2);
  });
  it('does not mutate the schema', () => {
    const before = JSON.stringify(schema);
    getFields('tech_mac', schema);
    getFields('tech_hash', schema);
    expect(JSON.stringify(schema)).toBe(before);
  });
});

describe('rules and identifier', () => {
  it('rules come from the category', () => {
    expect(getRules('tech_hash', schema)).toHaveLength(1);
    expect(getRules('person_male', schema)).toEqual([]);
  });
  it('finds the identifier field', () => {
    expect(getIdentifierField('tech_mac', schema).key).toBe('value');
    expect(getIdentifierField('fin_card', schema)).toBeNull();
  });
});

describe('checkEntityProps', () => {
  it('checks filled fields and skips nothing silently', () => {
    const res = checkEntityProps('tech_mac', { value: '00:1A:2B:3C:4D:5E' }, { schema });
    expect(res.value.state).toBe('valid');
    expect(res.vendor.state).toBe('empty');
    expect(needsReview(res)).toBe(false);
  });
  it('invalid values flag the entity for review', () => {
    const res = checkEntityProps('tech_mac', { value: 'nope' }, { schema });
    expect(res.value).toMatchObject({ state: 'invalid', errorKey: 'val.mac.format' });
    expect(needsReview(res)).toBe(true);
  });
  it('required fields are invalid when empty', () => {
    expect(checkEntityProps('fin_iban', {}, { schema }).iban.errorKey).toBe('val.required');
  });
  it('normalizes before validating', () => {
    expect(checkEntityProps('fin_iban', { iban: 'gb82 west 1234 5698 7654 32' }, { schema }).iban.state).toBe('valid');
  });
  it('an accepted override downgrades invalid to warning and clears the review flag', () => {
    const res = checkEntityProps('fin_iban', { iban: 'GB82WEST12345698765433' }, { schema, overrides: { iban: true } });
    expect(res.iban).toMatchObject({ state: 'warning', overridden: true });
    expect(needsReview(res)).toBe(false);
  });
  it('off mode checks nothing', () => {
    expect(checkEntityProps('tech_mac', { value: 'nope' }, { schema, mode: 'off' })).toEqual({});
  });
  it('cross-field rules are attached to the last field', () => {
    const res = checkEntityProps('tech_hash', { algorithm: 'sha256', value: 'd41d8cd98f00b204e9800998ecf8427e' }, { schema });
    expect(res.value.errorKey).toBe('val.rule.hashLength');
  });
  it('showIf hides a field from checking', () => {
    const s = { categories: { techid: [f('a'), f('b', { required: true, showIf: { key: 'a', eq: 'yes' } })] }, subtypes: {} };
    expect(checkEntityProps('tech_mac', { a: 'no' }, { schema: s }).b).toBeUndefined();
    expect(checkEntityProps('tech_mac', { a: 'yes' }, { schema: s }).b.state).toBe('invalid');
  });
});

describe('lintSchema', () => {
  it('accepts a coherent schema and the shipped one', () => {
    expect(lintSchema(schema)).toEqual([]);
    expect(lintSchema(FIELD_SCHEMA)).toEqual([]);
  });
  it('reports each kind of mistake', () => {
    const bad = {
      categories: { techid: [f('a', { validate: 'nope' }), f('a'), f('b', { kind: 'weird' }), f('c', { normalize: 'nope' }), f('d', { identifier: true }), f('e', { identifier: true }),
        f('g', { kind: 'select' }), f('h', { redact: 'all' }), { key: 'x' }] },
      subtypes: { ghost_type: [f('z')] },
    };
    const text = lintSchema(bad).join('\n');
    for (const needle of ['unknown validator', 'duplicate key "a"', 'unknown kind "weird"', 'unknown normalizer', 'more than one identifier',
      'select without options', 'redact without sensitive', 'needs key, kind and labelKey', 'unknown subtype']) {
      expect(text).toContain(needle);
    }
  });
});

describe('validation messages exist in every language', () => {
  it.each([['fr', fr], ['en', en], ['de', de]])('%s defines every validator error key', (_, dict) => {
    expect(ERROR_KEYS.filter(k => !dict[k])).toEqual([]);
  });
  it('error keys are unique', () => {
    expect(new Set(ERROR_KEYS).size).toBe(ERROR_KEYS.length);
  });
});

describe('field values (storage and normalization)', () => {
  const def = (extra) => ({ key: 'k', kind: 'text', labelKey: 'x', ...extra });
  it('reads from metadata.props by default and from metadata when asked', () => {
    expect(readFieldValue({ props: { k: 'a' } }, def())).toBe('a');
    expect(readFieldValue({ k: 'b' }, def({ storage: 'metadata' }))).toBe('b');
    expect(readFieldValue({}, def())).toBe('');
    expect(readFieldValue({}, def({ kind: 'multiselect' }))).toEqual([]);
    expect(readFieldValue({ props: { k: false } }, def({ kind: 'bool' }))).toBe(false);
  });
  it('writes a copy, never the original, and keeps unrelated keys', () => {
    const meta = { status: 'confirmed', props: { other: 1 } };
    const next = writeFieldValue(meta, def(), 'v');
    expect(next).toEqual({ status: 'confirmed', props: { other: 1, k: 'v' } });
    expect(meta).toEqual({ status: 'confirmed', props: { other: 1 } });
    expect(writeFieldValue({ lat: '1' }, def({ storage: 'metadata' }), 'z')).toEqual({ lat: '1', k: 'z' });
  });
  it('typing leaves the text untouched, commit normalizes and keeps the raw input', () => {
    const d = def({ normalize: ['stripSpaces', 'uppercaseNoSep'] });
    const typing = writeFieldValue({}, d, 'ab 12');
    expect(typing.props.k).toBe('ab 12');
    expect(typing.props_raw).toBeUndefined();
    const done = writeFieldValue(typing, d, 'ab 12', { commit: true });
    expect(done.props.k).toBe('AB12');
    expect(done.props_raw).toEqual({ k: 'ab 12' });
    const again = writeFieldValue(done, d, 'AB12', { commit: true });
    expect(again.props_raw).toBeUndefined();
  });
  it('coordinates read and write lat and lng together', () => {
    const d = def({ kind: 'coords', storage: 'metadata' });
    expect(readFieldValue({ lat: '43.1', lng: '5.7' }, d)).toBe('43.1, 5.7');
    expect(readFieldValue({ lat: '43.1' }, d)).toBe('');
    expect(writeFieldValue({ address: 'x' }, d, '48.8566; 2.3522')).toEqual({ address: 'x', lat: '48.8566', lng: '2.3522' });
    expect(writeFieldValue({ lat: '1', lng: '2' }, d, '')).toEqual({ lat: '', lng: '' });
    // half-typed text must not wipe the stored point
    expect(writeFieldValue({ lat: '1', lng: '2' }, d, '48.')).toEqual({ lat: '1', lng: '2' });
  });
  it('collectValues gives one entry per field', () => {
    expect(collectValues('tech_mac', { props: { value: 'v', vendor: 'x' } }, schema)).toEqual({ value: 'v', note: '', vendor: 'x' });
  });
});

describe('shipped location schema', () => {
  it('keeps lat, lng and address where older cases and the map plugin read them', () => {
    const fields = getFields('loc_address');
    expect(fields.map(x => x.key)).toEqual(['gps', 'lat', 'lng', 'address']);
    expect(fields.every(x => x.storage === 'metadata')).toBe(true);
    expect(getFields('loc_gps')).toHaveLength(4);
    expect(getFields('email_gmail')).toEqual([]);
  });
  it('has its own section heading, others get the generic one', () => {
    expect(getSection('loc_city')).toEqual({ titleKey: 'panneau.section.localisation', icon: '📍' });
    expect(getSection('tech_mac')).toEqual({ titleKey: 'panneau.section.specifiques', icon: '🧩' });
  });
  it('checks coordinates and flags out-of-range values', () => {
    const ok = checkEntityProps('loc_gps', collectValues('loc_gps', { lat: '48.85', lng: '2.35' }));
    expect(needsReview(ok)).toBe(false);
    const bad = checkEntityProps('loc_gps', collectValues('loc_gps', { lat: '95', lng: '2.35' }));
    expect(bad.lat.state).toBe('invalid');
    expect(needsReview(bad)).toBe(true);
    expect(checkEntityProps('loc_gps', collectValues('loc_gps', {})).lat.state).toBe('empty');
  });
  it('every label and placeholder key exists in fr, en and de', () => {
    const keys = getFields('loc_address').flatMap(x => [x.labelKey, x.placeholderKey]).filter(Boolean);
    keys.push(getSection('loc_address').titleKey, 'panneau.aVerifier', 'panneau.aVerifierAide');
    for (const dict of [fr, en, de]) expect(keys.filter(k => !dict[k])).toEqual([]);
  });
});

describe('shipped definitions', () => {
  const keys = (sub) => getFields(sub).map(x => x.key);
  const check = (sub, props) => checkEntityProps(sub, collectValues(sub, { props }));
  const ids = Object.keys(ALL_ITEMS);

  it('every resolved subtype is coherent: unique keys, at most one identifier, redact only with sensitive', () => {
    for (const sub of ids) {
      const fields = getFields(sub);
      expect(new Set(fields.map(x => x.key)).size, sub).toBe(fields.length);
      expect(fields.filter(x => x.identifier).length, sub).toBeLessThanOrEqual(1);
      for (const fld of fields.filter(x => x.sensitive)) expect(fld.redact, `${sub}.${fld.key}`).toBeTruthy();
    }
  });
  it('every label and option key exists in fr, en and de', () => {
    const wanted = new Set();
    for (const sub of ids) {
      for (const fld of getFields(sub)) {
        wanted.add(fld.labelKey);
        if (fld.placeholderKey) wanted.add(fld.placeholderKey);
        for (const o of fld.options || []) if (o.labelKey) wanted.add(o.labelKey);
      }
    }
    for (const dict of [fr, en, de]) expect([...wanted].filter(k => !dict[k])).toEqual([]);
  });
  it('person roles add their own fields on top of the common ones', () => {
    expect(keys('person_male')).toEqual(['first_name', 'last_name', 'birth_date', 'birth_place', 'nationality', 'national_id', 'occupation']);
    expect(keys('person_suspect')).toEqual([...keys('person_male'), 'offence', 'procedure_ref', 'custody_status']);
    expect(keys('person_officer').slice(-3)).toEqual(['service', 'rank', 'badge_no']);
    expect(keys('person_minor')).toContain('guardian');
  });
  it('a death before the birth is flagged on the death date', () => {
    const res = check('person_deceased', { birth_date: '2001-05-01', death_date: '2000-01-01' });
    expect(res.death_date.errorKey).toBe('val.rule.dateOrder');
    expect(needsReview(check('person_deceased', { birth_date: '1950-05-01', death_date: '2000-01-01' }))).toBe(false);
  });
  it('phones: number is the identifier, devices add IMEI, SIMs add ICCID', () => {
    expect(getIdentifierField('phone_mobile').key).toBe('number');
    expect(keys('phone_iphone')).toEqual(expect.arrayContaining(['number', 'imei', 'model', 'owner']));
    expect(keys('phone_sim')).toEqual(expect.arrayContaining(['number', 'iccid', 'imsi']));
    expect(keys('phone_landline')).not.toContain('imei');
    expect(check('phone_mobile', { number: '+33612345678' }).number.state).toBe('valid');
    expect(check('phone_mobile', { number: '0612345678' }).number.state).toBe('warning');
    expect(check('phone_iphone', { imei: '490154203237519' }).imei.errorKey).toBe('val.imei.checksum');
  });
  it('technical identifiers validate with their own rule', () => {
    expect(check('tech_mac', { value: '00:1A:2B:3C:4D:5E' }).value.state).toBe('valid');
    expect(check('tech_mac', { value: 'nope' }).value.state).toBe('invalid');
    expect(check('tech_imei', { value: '490 154 203 237 518' }).value.state).toBe('valid');
    expect(check('tech_hash', { value: 'D41D8CD98F00B204E9800998ECF8427E', algorithm: 'md5' }).value.state).toBe('valid');
    expect(check('tech_hash', { value: 'd41d8cd98f00b204e9800998ecf8427e', algorithm: 'sha256' }).value.state).toBe('invalid');
    expect(check('tech_adid', { value: '123e4567-e89b-12d3-a456-426614174000' }).value.state).toBe('valid');
    expect(check('tech_ssid', { value: 'x'.repeat(33) }).value.state).toBe('invalid');
    expect(getIdentifierField('tech_serial').key).toBe('value');
    expect(keys('tech_serial')).toEqual(['value', 'manufacturer', 'model']);
    expect(getIdentifierField('fin_bank')).toBeNull();
  });
  it('financial: IBAN, card and BIC check digits', () => {
    expect(check('fin_iban', { iban: 'gb82 west 1234 5698 7654 32' }).iban.state).toBe('valid');
    expect(check('fin_iban', { iban: 'GB82WEST12345698765433' }).iban.errorKey).toBe('val.iban.checksum');
    expect(check('fin_card', { pan: '4111 1111 1111 1111', expiry: '12/27' })).toMatchObject({ pan: { state: 'valid' }, expiry: { state: 'valid' } });
    expect(check('fin_card', { expiry: '13/27' }).expiry.state).toBe('invalid');
    expect(check('fin_swift', { bic: 'bnpa fr pp' }).bic.state).toBe('valid');
    expect(check('fin_wire', { amount: '120.5', currency: 'eur' })).toMatchObject({ amount: { state: 'valid' }, currency: { state: 'valid' } });
    expect(check('fin_bank', { opened: '2020-01-01', closed: '2019-01-01' }).closed.errorKey).toBe('val.rule.dateOrder');
  });
  it('sensitive fields are the ones that should vanish from a redacted export', () => {
    const sensitive = (sub) => getFields(sub).filter(x => x.sensitive).map(x => `${x.key}:${x.redact}`);
    expect(sensitive('person_male')).toEqual(['national_id:last4']);
    expect(sensitive('fin_card')).toEqual(['pan:first6last4']);
    expect(sensitive('fin_iban')).toEqual(['iban:last4']);
    expect(sensitive('tech_apikey')).toEqual(['value:all']);
    expect(sensitive('tech_mac')).toEqual([]);
  });
  it('categories left for later still have no extra fields', () => {
    for (const sub of ['email_gmail', 'wallet_btc', 'vehicle_car', 'doc_id', 'org_company', 'evi_trace_adn']) expect(getFields(sub)).toEqual([]);
  });
});
