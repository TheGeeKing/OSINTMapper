import { describe, it, expect } from 'vitest';
import { getFields, getRules, getIdentifierField, followIdentifier, readCustomRows, writeCustomRows, filledCustomRows, newCustomRow, getSection, readFieldValue, writeFieldValue, collectValues, checkEntityProps, needsReview, lintSchema, FIELD_SCHEMA } from './entityFields.ts';
import { ERROR_KEYS } from './entityValidators.ts';
import { ALL_ITEMS } from './constants.tsx';
import fr from '../i18n/fr.ts';
import en from '../i18n/en.ts';
import de from '../i18n/de.ts';
import type { FieldDef, FieldSchema } from './entityTypes.ts';
import type { Dictionary } from '../i18n/index.tsx';

const f = (key: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, kind: 'text', labelKey: 'champ.' + key, ...extra });

const schema: FieldSchema = {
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
    expect(getFields('tech_imei', schema).map((x) => x.key)).toEqual(['value', 'note']);
    expect(getFields('fin_card', schema).map((x) => x.key)).toEqual(['holder']);
  });
  it('a subtype field with the same key replaces the inherited one, new ones are appended', () => {
    const fields = getFields('tech_mac', schema);
    expect(fields.map((x) => x.key)).toEqual(['value', 'note', 'vendor']);
    expect(fields[0].validate).toBe('mac');
  });
  it('hide removes inherited fields', () => {
    expect(getFields('tech_hash', schema).map((x) => x.key)).toEqual(['value', 'algorithm']);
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
    expect(getIdentifierField('tech_mac', schema)!.key).toBe('value');
    expect(getIdentifierField('fin_card', schema)).toBeNull();
  });
});

describe('checkEntityProps', () => {
  it('checks filled fields and skips nothing silently', () => {
    const res: any = checkEntityProps('tech_mac', { value: '00:1A:2B:3C:4D:5E' }, { schema });
    expect(res.value.state).toBe('valid');
    expect(res.vendor.state).toBe('empty');
    expect(needsReview(res)).toBe(false);
  });
  it('invalid values flag the entity for review', () => {
    const res: any = checkEntityProps('tech_mac', { value: 'nope' }, { schema });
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
    const res: any = checkEntityProps('fin_iban', { iban: 'GB82WEST12345698765433' }, { schema, overrides: { iban: true } });
    expect(res.iban).toMatchObject({ state: 'warning', overridden: true });
    expect(needsReview(res)).toBe(false);
  });
  it('off mode checks nothing', () => {
    expect(checkEntityProps('tech_mac', { value: 'nope' }, { schema, mode: 'off' })).toEqual({});
  });
  it('cross-field rules are attached to the last field', () => {
    const res: any = checkEntityProps('tech_hash', { algorithm: 'sha256', value: 'd41d8cd98f00b204e9800998ecf8427e' }, { schema });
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
    const bad: any = {
      categories: { techid: [f('a', { validate: 'nope' }), f('a'), f('b', { kind: 'weird' } as unknown as Partial<FieldDef>), f('c', { normalize: 'nope' }), f('d', { identifier: true }), f('e', { identifier: true }),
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
  it.each<[string, Dictionary]>([['fr', fr], ['en', en], ['de', de]])('%s defines every validator error key', (_, dict) => {
    expect(ERROR_KEYS.filter(k => !dict[k])).toEqual([]);
  });
  it('error keys are unique', () => {
    expect(new Set(ERROR_KEYS).size).toBe(ERROR_KEYS.length);
  });
});

describe('field values (storage and normalization)', () => {
  const def = (extra?: Partial<FieldDef>): FieldDef => ({ key: 'k', kind: 'text', labelKey: 'x', ...extra });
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
    const typing: any = writeFieldValue({}, d, 'ab 12');
    expect(typing.props.k).toBe('ab 12');
    expect(typing.props_raw).toBeUndefined();
    const done: any = writeFieldValue(typing, d, 'ab 12', { commit: true });
    expect(done.props.k).toBe('AB12');
    expect(done.props_raw).toEqual({ k: 'ab 12' });
    const again: any = writeFieldValue(done, d, 'AB12', { commit: true });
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
    expect(fields.map((x) => x.key)).toEqual(['gps', 'lat', 'lng', 'address']);
    expect(fields.every((x) => x.storage === 'metadata')).toBe(true);
    expect(getFields('loc_gps')).toHaveLength(4);
    expect(getFields('custom_note')).toEqual([]);
  });
  it('has its own section heading, others get the generic one', () => {
    expect(getSection('loc_city')).toEqual({ titleKey: 'panneau.section.localisation', icon: '📍' });
    expect(getSection('tech_mac')).toEqual({ titleKey: 'panneau.section.specifiques', icon: '🧩' });
  });
  it('checks coordinates and flags out-of-range values', () => {
    const ok = checkEntityProps('loc_gps', collectValues('loc_gps', { lat: '48.85', lng: '2.35' }));
    expect(needsReview(ok)).toBe(false);
    const bad: any = checkEntityProps('loc_gps', collectValues('loc_gps', { lat: '95', lng: '2.35' }));
    expect(bad.lat.state).toBe('invalid');
    expect(needsReview(bad)).toBe(true);
    expect(checkEntityProps('loc_gps', collectValues('loc_gps', {})).lat.state).toBe('empty');
  });
  it('every label and placeholder key exists in fr, en and de', () => {
    const keys: string[] = getFields('loc_address').flatMap((x) => [x.labelKey, x.placeholderKey]).filter((k): k is string => !!k);
    keys.push(getSection('loc_address').titleKey, 'panneau.aVerifier', 'panneau.aVerifierAide');
    for (const dict of [fr, en, de] as Dictionary[]) expect(keys.filter((k) => !dict[k])).toEqual([]);
  });
});

describe('shipped definitions', () => {
  const keys = (sub: string) => getFields(sub).map((x) => x.key);
  const check = (sub: string, props: { birth_date?: string; death_date?: string; number?: string; imei?: string; value?: string; algorithm?: string; iban?: string; pan?: string; expiry?: string; bic?: string; amount?: string; currency?: string; opened?: string; closed?: string; }) => checkEntityProps(sub, collectValues(sub, { props }));
  const ids = Object.keys(ALL_ITEMS);

  it('every resolved subtype is coherent: unique keys, at most one identifier, redact only with sensitive', () => {
    for (const sub of ids) {
      const fields = getFields(sub);
      expect(new Set(fields.map((x) => x.key)).size, sub).toBe(fields.length);
      expect(fields.filter((x) => x.identifier).length, sub).toBeLessThanOrEqual(1);
      for (const fld of fields.filter((x) => x.sensitive)) expect(fld.redact, `${sub}.${fld.key}`).toBeTruthy();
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
    for (const dict of [fr, en, de] as Dictionary[]) expect([...wanted].filter(k => !dict[k as string])).toEqual([]);
  });
  it('person roles add their own fields on top of the common ones', () => {
    expect(keys('person_male')).toEqual(['first_name', 'last_name', 'birth_date', 'birth_place', 'nationality', 'national_id', 'occupation']);
    expect(keys('person_suspect')).toEqual([...keys('person_male'), 'offence', 'procedure_ref', 'custody_status']);
    expect(keys('person_officer').slice(-3)).toEqual(['service', 'rank', 'badge_no']);
    expect(keys('person_minor')).toContain('guardian');
  });
  it('a death before the birth is flagged on the death date', () => {
    const res: any = check('person_deceased', { birth_date: '2001-05-01', death_date: '2000-01-01' });
    expect(res.death_date.errorKey).toBe('val.rule.dateOrder');
    expect(needsReview(check('person_deceased', { birth_date: '1950-05-01', death_date: '2000-01-01' }))).toBe(false);
  });
  it('phones: number is the identifier, devices add IMEI, SIMs add ICCID', () => {
    expect(getIdentifierField('phone_mobile')!.key).toBe('number');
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
    expect(getIdentifierField('tech_serial')!.key).toBe('value');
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
    const sensitive = (sub: string) => getFields(sub).filter((x) => x.sensitive).map((x) => `${x.key}:${x.redact}`);
    expect(sensitive('person_male')).toEqual(['national_id:last4']);
    expect(sensitive('fin_card')).toEqual(['pan:first6last4']);
    expect(sensitive('fin_iban')).toEqual(['iban:last4']);
    expect(sensitive('tech_apikey')).toEqual(['value:all']);
    expect(sensitive('tech_mac')).toEqual([]);
  });
  it('a retired subtype id resolves to the fields of the current one', () => {
    const retired = Object.keys(ALL_ITEMS).filter(s => ALL_ITEMS[s].id !== s);
    expect(retired.length).toBeGreaterThan(0);
    for (const old of retired) expect(getFields(old), old).toEqual(getFields(ALL_ITEMS[old].id));
    expect(getFields('fin_transaction').map((x) => x.key)).toContain('from_party');
  });
  it('custom blocks have no schema fields: they get free rows instead', () => {
    for (const sub of ['custom_blank', 'custom_note', 'custom_flag']) expect(getFields(sub)).toEqual([]);
  });
});

describe('definitions for the remaining categories', () => {
  const keys = (sub: string) => getFields(sub).map((x) => x.key);
  const check = (sub: string, props: { [x: number]: any; created?: string; last_active?: string; not_before?: string; not_after?: string; plate?: string; registered_country?: string; issued_on?: string; expires_on?: string; start_at?: string; end_at?: string; ip?: string; period_from?: string; period_to?: string; }) => checkEntityProps(sub, collectValues(sub, { props }));
  const state = (sub: string, key: string, value: string) => check(sub, { [key]: value })[key]?.state;

  it('every category now has fields, only custom does not', () => {
    const cats = [...new Set(Object.values(ALL_ITEMS).map(i => i.category))];
    for (const cat of cats) {
      const sub = Object.keys(ALL_ITEMS).find(k => ALL_ITEMS[k].category === cat);
      if (cat === 'custom') expect(getFields(sub)).toEqual([]);
      else expect(getFields(sub).length, cat).toBeGreaterThan(0);
    }
  });
  it('every subtype of a schema category has an identifier or is a deliberate exception', () => {
    const without = Object.keys(ALL_ITEMS).filter(s => ALL_ITEMS[s].id === s && getFields(s).length && !getIdentifierField(s));
    // Roles, free-form records and loan / bank records have no single identifying value.
    for (const s of without) expect(s, s).toMatch(/^(person_|loc_|fin_bank|fin_wire|fin_loan|event_|doc_diploma|domain_whois)/);
  });
  it('email and social accounts: the handle is the identifier, WhatsApp and Signal use a number', () => {
    expect(getIdentifierField('email_proton')!.key).toBe('email');
    expect(state('email_gmail', 'email', ' Bob@Gmail.com ')).toBe('valid');
    expect(state('email_gmail', 'email', 'bob')).toBe('invalid');
    expect(getIdentifierField('instagram')!.key).toBe('handle');
    expect(keys('instagram')).toEqual(expect.arrayContaining(['user_id', 'followers', 'verified', 'private']));
    expect(getIdentifierField('whatsapp')!.key).toBe('number');
    expect(keys('signal')).not.toContain('handle');
    expect(keys('telegram_channel')).toEqual(expect.arrayContaining(['invite_link', 'members']));
    expect(check('instagram', { created: '2020-01-01', last_active: '2019-01-01' }).last_active.errorKey).toBe('val.rule.dateOrder');
    expect(state('instagram', 'followers', '-3')).toBe('invalid');
  });
  it('IP addresses validate by version, ranges and ASNs have their own identifier', () => {
    expect(state('ip_v4', 'ip_address', '203.0.113.9')).toBe('valid');
    expect(state('ip_v4', 'ip_address', '2001:db8::1')).toBe('invalid');
    expect(state('ip_v6', 'ip_address', '2001:db8::1')).toBe('valid');
    expect(state('ip_v4', 'ip_address', '10.0.0.1')).toBe('warning');
    expect(getIdentifierField('ip_range')!.key).toBe('cidr');
    expect(keys('ip_range')).not.toContain('ip_address');
    expect(state('ip_range', 'cidr', '10.0.0.0/33')).toBe('invalid');
    expect(getIdentifierField('ip_asn')!.key).toBe('asn');
    expect(state('ip_asn', 'asn', 'as15169')).toBe('valid');
    expect(state('ip_asn', 'asn', 'ASX')).toBe('invalid');
    expect(keys('ip_port')).toEqual(expect.arrayContaining(['port', 'protocol', 'banner']));
    expect(state('ip_port', 'port', '70000')).toBe('invalid');
  });
  it('domains: URL, onion, shortener and certificates replace the plain name', () => {
    expect(getIdentifierField('domain_name')!.key).toBe('name');
    expect(state('domain_name', 'name', 'https://Sub.Example.com/x')).toBe('valid');
    expect(getIdentifierField('domain_site')!.key).toBe('url');
    expect(keys('domain_site')).not.toContain('name');
    expect(getIdentifierField('domain_onion')!.key).toBe('onion_address');
    expect(state('domain_onion', 'onion_address', 'a'.repeat(55) + 'd.onion')).toBe('valid');
    expect(getIdentifierField('domain_shortener')!.key).toBe('short_url');
    expect(check('domain_cert', { not_before: '2022-01-01', not_after: '2021-01-01' }).not_after.errorKey).toBe('val.rule.dateOrder');
    expect(keys('domain_dns')).toEqual(expect.arrayContaining(['name', 'record_type', 'record_value', 'ttl']));
  });
  it('vehicles: plate validated for its country, VIN subtype swaps the identifier', () => {
    expect(getIdentifierField('vehicle_car')!.key).toBe('plate');
    expect(getIdentifierField('vehicle_vin')!.key).toBe('vin');
    expect(keys('vehicle_vin').filter((k) => k === 'plate')).toHaveLength(1);
    expect(check('vehicle_car', { plate: 'ab-123-cd', registered_country: 'FR' }).plate.state).toBe('valid');
    expect(check('vehicle_car', { plate: 'II-123-CD', registered_country: 'FR' }).plate.state).toBe('invalid');
    expect(check('vehicle_car', { plate: 'whatever' }).plate.state).toBe('unchecked');
    expect(state('vehicle_vin', 'vin', '1m8gdm9axkp042788')).toBe('valid');
    expect(state('vehicle_boat', 'mmsi', '227 123 456')).toBe('valid');
    expect(state('vehicle_aircraft', 'icao_hex', 'ZZZZZZ')).toBe('invalid');
  });
  it('wallets check the address of their own chain', () => {
    expect(state('wallet_btc', 'wallet_address', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa')).toBe('valid');
    expect(state('wallet_btc', 'wallet_address', '0x52908400098527886E0F7030069857D2E4169EE7')).toBe('invalid');
    expect(state('wallet_eth', 'wallet_address', '0x52908400098527886E0F7030069857D2E4169EE7')).toBe('valid');
    expect(state('wallet_bnb', 'wallet_address', '0x52908400098527886E0F7030069857D2E4169EE7')).toBe('valid');
    expect(state('wallet_trx', 'wallet_address', 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7')).toBe('valid');
    expect(state('wallet_ltc', 'wallet_address', 'anything')).toBe('unchecked');
    expect(getIdentifierField('wallet_txhash')!.key).toBe('tx_hash');
    expect(keys('wallet_txhash')).not.toContain('wallet_address');
    expect(state('wallet_txhash', 'tx_hash', 'a'.repeat(64))).toBe('valid');
    expect(keys('wallet_usdt')).toContain('chain');
  });
  it('documents: ID numbers are sensitive, dates must be in order', () => {
    expect(getFields('doc_id').find((x) => x.key === 'doc_number')).toMatchObject({ identifier: true, sensitive: true, redact: 'last4' });
    expect(getFields('doc_passport').find((x) => x.key === 'doc_number')!.sensitive).toBe(true);
    expect(getFields('doc_contract').find((x) => x.key === 'doc_number')!.sensitive).toBeUndefined();
    expect(check('doc_id', { issued_on: '2020-01-01', expires_on: '2019-01-01' }).expires_on.errorKey).toBe('val.rule.dateOrder');
    expect(state('doc_kbis', 'siren', '123 456 789')).toBe('valid');
    expect(state('doc_kbis', 'siren', '12345')).toBe('invalid');
    expect(keys('doc_court_decision')).toEqual(expect.arrayContaining(['case_no', 'court', 'decision_date']));
  });
  it('events: span order, connection IP accepts v4 and v6, future dates are allowed', () => {
    expect(check('event_meeting', { start_at: '2021-05-01T10:00', end_at: '2021-05-01T09:00' }).end_at.errorKey).toBe('val.rule.dateOrder');
    expect(state('event_connection', 'ip', '203.0.113.9')).toBe('valid');
    expect(state('event_connection', 'ip', '2001:db8::1')).toBe('valid');
    expect(check('event_connection', { ip: 'nope' }).ip.errorKey).toBe('val.ip.format');
    expect(state('event_meeting', 'start_at', '2999-01-01T10:00')).toBe('valid');
    expect(keys('event_travel')).toEqual(expect.arrayContaining(['origin', 'destination', 'mode', 'transporter']));
    expect(keys('event_transaction')).toEqual(expect.arrayContaining(['amount', 'currency', 'from_party', 'to_party']));
  });
  it('media and evidence: hashes, MIME type, custody', () => {
    expect(state('media_image', 'sha256', 'a'.repeat(64))).toBe('valid');
    expect(state('media_image', 'sha256', 'a'.repeat(63))).toBe('invalid');
    expect(state('media_image', 'mime', 'image/jpeg')).toBe('valid');
    expect(state('media_image', 'mime', 'jpeg')).toBe('invalid');
    expect(state('media_image', 'gps', '48.85, 2.35')).toBe('valid');
    expect(keys('media_audio')).toContain('duration_s');
    expect(getIdentifierField('evi_toxico')!.key).toBe('exhibit_no');
    expect(keys('evi_lapi')).toEqual(expect.arrayContaining(['exhibit_no', 'plate', 'camera_id', 'seen_at']));
    expect(check('evi_telephonie', { period_from: '2021-02-01', period_to: '2021-01-01' }).period_to.errorKey).toBe('val.rule.dateOrder');
    expect(state('evi_trace_adn', 'match_confidence', '150')).toBe('invalid');
  });
  it('organizations, aliases, locations', () => {
    expect(getIdentifierField('org_company')!.key).toBe('registration_no');
    expect(keys('org_court')).toEqual(expect.arrayContaining(['jurisdiction', 'chamber']));
    expect(getIdentifierField('pseudo_username')!.key).toBe('handle');
    expect(getIdentifierField('loc_what3words')!.key).toBe('words');
    expect(state('loc_what3words', 'words', 'Filled.Count.Soap')).toBe('valid');
    expect(state('loc_pluscode', 'code', '8FW4V75V+8Q')).toBe('valid');
    expect(keys('loc_building')).toEqual(expect.arrayContaining(['gps', 'floor', 'access_notes']));
  });
  it('the shipped schema stays lint-clean', () => {
    expect(lintSchema(FIELD_SCHEMA)).toEqual([]);
  });
});

describe('followIdentifier', () => {
  const idf = { key: 'email', identifier: true };
  const sub = 'email_gmail';
  const dflt = ALL_ITEMS[sub].label;
  it('fills a label that is still the type default or empty', () => {
    expect(followIdentifier({ subtype: sub, label: dflt }, idf, '', 'bob@x.fr')).toBe('bob@x.fr');
    expect(followIdentifier({ subtype: sub, label: '' }, idf, '', 'bob@x.fr')).toBe('bob@x.fr');
  });
  it('keeps following while the label equals the previous value', () => {
    expect(followIdentifier({ subtype: sub, label: 'bob@x' }, idf, 'bob@x', 'bob@x.fr')).toBe('bob@x.fr');
  });
  it('stops once the analyst named it by hand', () => {
    expect(followIdentifier({ subtype: sub, label: 'Compte de Bob' }, idf, 'bob@x', 'bob@x.fr')).toBeNull();
  });
  it('leaves the label alone for non-identifier fields, cleared values and no-ops', () => {
    expect(followIdentifier({ subtype: sub, label: dflt }, f('x'), '', 'v')).toBeNull();
    expect(followIdentifier({ subtype: sub, label: 'a@b.c' }, idf, 'a@b.c', '  ')).toBeNull();
    expect(followIdentifier({ subtype: sub, label: 'a@b.c' }, idf, 'a@b', 'a@b.c')).toBeNull();
    expect(followIdentifier(null, idf, '', 'v')).toBeNull();
  });
});

describe('free rows', () => {
  it('reads defensively, ignoring junk and filling ids', () => {
    expect(readCustomRows({})).toEqual([]);
    expect(readCustomRows({ custom_rows: 'x' })).toEqual([]);
    expect(readCustomRows({ custom_rows: [null, { key: 'Pointure', value: 43 }] })).toEqual([{ id: 'r1', key: 'Pointure', value: '43', sensitive: false }]);
  });
  it('filled rows need a key or a value; writing an empty list removes the property', () => {
    const meta = writeCustomRows({ a: 1 }, [newCustomRow('x'), { id: 'y', key: 'k', value: '', sensitive: true }]);
    expect(filledCustomRows(meta).map((r: any) => r.id)).toEqual(['y']);
    expect(writeCustomRows(meta, [])).toEqual({ a: 1 });
  });
});
