import { describe, it, expect } from 'vitest';
import type { FieldDef } from './entityTypes.ts';
import { type ValidatorCtx, validateField, checkRules, sha256, luhnValid, NORMALIZERS, VALIDATORS } from './entityValidators.ts';

const check = (validate: FieldDef['validate'], value: string, ctx?: ValidatorCtx, normalize?: FieldDef['normalize']) => validateField({ validate, normalize }, value, ctx);
const state = (...a: Parameters<typeof check>) => check(...a).state;
const withLuhn = (body: string) => {
  for (let d = 0; d < 10; d++) if (luhnValid(body + d)) return body + d;
  throw new Error('aucun chiffre de contrôle valide');
};

describe('sha256 / luhn helpers', () => {
  it('matches the NIST test vectors', () => {
    const hex = (b: Uint8Array<ArrayBuffer>) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hex(sha256(new Uint8Array())))
      .toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('luhn', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('abc')).toBe(false);
  });
});

describe('validateField contract', () => {
  it('empty values are empty, or invalid when required', () => {
    expect(validateField({ validate: 'email' }, '')).toEqual({ state: 'empty', value: '' });
    expect(validateField({ validate: 'email' }, '   ').state).toBe('empty');
    expect(validateField({ validate: 'email', required: true }, undefined)).toMatchObject({ state: 'invalid', errorKey: 'val.required' });
  });
  it('no validator means unchecked, unknown validator never throws', () => {
    expect(validateField({}, 'x').state).toBe('unchecked');
    expect(validateField({ validate: 'nope' }, 'x').state).toBe('unchecked');
  });
  it('normalizes before validating and returns the normalized value', () => {
    const r = validateField({ normalize: ['stripSpaces', 'uppercaseNoSep'], validate: 'iban' }, 'gb82 west 1234 5698 7654 32');
    expect(r).toEqual({ state: 'valid', value: 'GB82WEST12345698765432' });
  });
  it('chains validators: first invalid wins, a warning is kept', () => {
    expect(validateField({ validate: [{ name: 'len', min: 2 }, 'email'] }, 'a@b.fr').state).toBe('valid');
    expect(validateField({ validate: [{ name: 'len', min: 10 }, 'email'] }, 'a@b.fr')).toMatchObject({ state: 'invalid', errorKey: 'val.len.min' });
    expect(validateField({ validate: ['email', { name: 'len', max: 50 }] }, 'x@mailinator.com')).toMatchObject({ state: 'warning', errorKey: 'val.email.disposable' });
  });
  it('a validator that throws becomes invalid, not an exception', () => {
    expect(() => validateField({ validate: { name: 'regex', pattern: '(' } }, 'x')).not.toThrow();
    expect(validateField({ validate: { name: 'regex', pattern: '(' } }, 'x').state).toBe('invalid');
  });
  it('every validator is callable with garbage and returns a plain result', () => {
    for (const [name, fn] of Object.entries(VALIDATORS)) {
      for (const junk of ['', ' ', '💥', '0', '\u0000', 'a'.repeat(500)]) {
        expect(() => fn(junk, { props: {} }, { pattern: '.', min: 0, max: 1 }), name).not.toThrow();
      }
    }
  });
});

describe('network identifiers', () => {
  it('email', () => {
    for (const v of ['a@b.fr', 'first.last+tag@sub.example.com', 'x@xn--80ak6aa92e.com']) expect(state('email', v)).toBe('valid');
    for (const v of ['nope', 'a@b', 'a b@c.fr', '@c.fr', 'a@@c.fr']) expect(state('email', v)).toBe('invalid');
    expect(check('email', 'x@yopmail.com').state).toBe('warning');
  });
  it('ipv4', () => {
    for (const v of ['8.8.8.8', '1.1.1.1', '203.0.113.9']) expect(state('ipv4', v)).toBe('valid');
    for (const v of ['256.1.1.1', '1.2.3', '01.2.3.4', '1.2.3.4.5', 'a.b.c.d']) expect(state('ipv4', v)).toBe('invalid');
    for (const v of ['10.0.0.1', '192.168.1.1', '127.0.0.1', '172.20.0.1']) expect(state('ipv4', v)).toBe('warning');
  });
  it('ipv6', () => {
    for (const v of ['2001:db8::1', '2606:4700:4700::1111', '::ffff:1.2.3.4']) expect(state('ipv6', v)).toBe('valid');
    for (const v of ['2001:db8::1::2', 'gggg::1', '1.2.3.4', '12345::1']) expect(state('ipv6', v)).toBe('invalid');
    for (const v of ['::1', 'fe80::1', 'fd00::5']) expect(state('ipv6', v)).toBe('warning');
  });
  it('cidr', () => {
    for (const v of ['10.0.0.0/8', '203.0.113.0/24', '2001:db8::/32']) expect(state('cidr', v)).toBe('valid');
    for (const v of ['10.0.0.0/33', '10.0.0.0', '10.0.0.0/8/1', '2001:db8::/129']) expect(state('cidr', v)).toBe('invalid');
  });
  it('domain', () => {
    for (const v of ['example.com', 'sub.exa-mple.co.uk', 'xn--bcher-kva.example']) expect(state('domain', v)).toBe('valid');
    for (const v of ['example', '-bad.com', 'bad-.com', 'a..com', 'exa mple.com', 'x.c0m1']) expect(state('domain', v)).toBe('invalid');
  });
  it('onion v3 format, v2 obsolete', () => {
    expect(state('onion', 'a'.repeat(55) + 'd.onion')).toBe('valid');
    expect(state('onion', 'http://' + 'a'.repeat(55) + 'd.onion/path')).toBe('valid');
    expect(check('onion', 'a'.repeat(16) + '.onion').errorKey).toBe('val.onion.v2obsolete');
    for (const v of ['example.com', 'a'.repeat(56) + '.onion', 'short.onion']) expect(state('onion', v)).toBe('invalid');
  });
  it('url', () => {
    for (const v of ['https://example.com/a?b=1', 'http://1.2.3.4:8080', 'ftp://files.example.org']) expect(state('url', v)).toBe('valid');
    for (const v of ['example.com', 'javascript:alert(1)', 'http://', '']) expect(['invalid', 'empty']).toContain(state('url', v));
    expect(state('url', 'javascript:alert(1)')).toBe('invalid');
  });
  it('mac', () => {
    for (const v of ['00:1A:2B:3C:4D:5E', '00-1a-2b-3c-4d-5e', '001A.2B3C.4D5E', '001a2b3c4d5e']) expect(state('mac', v)).toBe('valid');
    for (const v of ['00:1A:2B:3C:4D', '00:1A:2B:3C:4D:5G', '00:1A-2B:3C-4D:5E', '001A2B3C4D5E7']) expect(state('mac', v)).toBe('invalid');
    for (const v of ['02:1A:2B:3C:4D:5E', 'FF:FF:FF:FF:FF:FF', '01:00:5E:00:00:01']) expect(state('mac', v)).toBe('warning');
  });
});

describe('device and telecom identifiers', () => {
  it('imei (Luhn)', () => {
    for (const v of ['490154203237518', '356938035643809', withLuhn('35693803564380')]) expect(state('imei', v)).toBe('valid');
    expect(check('imei', '490154203237519').errorKey).toBe('val.imei.checksum');
    for (const v of ['12345', '49015420323751', 'abcdefghijklmno']) expect(check('imei', v).errorKey).toBe('val.imei.format');
  });
  it('iccid', () => {
    const ok = withLuhn('8933150000000000000'.slice(0, 18));
    expect(state('iccid', ok)).toBe('valid');
    expect(state('iccid', withLuhn('89331500000000001'))).toBe('valid');
    expect(check('iccid', ok.slice(0, -1) + ((Number(ok.slice(-1)) + 1) % 10)).errorKey).toBe('val.iccid.checksum');
    for (const v of ['1234', '99' + '1'.repeat(17), '89abc']) expect(check('iccid', v).errorKey).toBe('val.iccid.format');
  });
  it('phone E.164', () => {
    for (const v of ['+33612345678', '+14155552671', '+442071838750']) expect(state('phoneE164', v)).toBe('valid');
    expect(check('phoneE164', '0612345678').errorKey).toBe('val.phone.nocountry');
    for (const v of ['+0123', 'abc', '+33 6']) expect(state('phoneE164', v)).toBe('invalid');
    expect(validateField({ normalize: 'e164', validate: 'phoneE164' }, '00 33 6 12 34 56 78')).toEqual({ state: 'valid', value: '+33612345678' });
  });
  it('hash against the algorithm field', () => {
    const md5 = 'd41d8cd98f00b204e9800998ecf8427e';
    const sha256hex = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    expect(state('hash', md5, { props: { algorithm: 'md5' } })).toBe('valid');
    expect(state('hash', sha256hex, { props: { algorithm: 'sha256' } })).toBe('valid');
    expect(state('hash', sha256hex)).toBe('valid');
    expect(check('hash', md5, { props: { algorithm: 'sha256' } }).errorKey).toBe('val.hash.length');
    expect(check('hash', 'zz' + md5.slice(2)).errorKey).toBe('val.hash.format');
    expect(check('hash', 'abc123').errorKey).toBe('val.hash.length');
  });
  it('uuid, ssid, pgp fingerprint', () => {
    for (const v of ['123e4567-e89b-12d3-a456-426614174000', '00000000-0000-0000-0000-000000000000', 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE']) expect(state('uuid', v)).toBe('valid');
    for (const v of ['123e4567e89b12d3a456426614174000', 'nope', '123e4567-e89b-12d3-a456-42661417400']) expect(state('uuid', v)).toBe('invalid');
    expect(state('ssid', 'Livebox-1234')).toBe('valid');
    expect(state('ssid', 'é'.repeat(17))).toBe('invalid');
    expect(state('ssid', 'x'.repeat(33))).toBe('invalid');
    expect(state('pgpFingerprint', '0123456789ABCDEF0123456789ABCDEF01234567')).toBe('valid');
    expect(state('pgpFingerprint', '0123 4567 89AB CDEF 0123 4567 89AB CDEF 0123 4567')).toBe('valid');
    expect(state('pgpFingerprint', '0123')).toBe('invalid');
  });
});

describe('financial identifiers', () => {
  it('iban (mod 97 and length per country)', () => {
    for (const v of ['GB82WEST12345698765432', 'DE89370400440532013000', 'FR1420041010050500013M02606']) expect(state('iban', v)).toBe('valid');
    expect(check('iban', 'GB82WEST12345698765433').errorKey).toBe('val.iban.checksum');
    expect(check('iban', 'DE8937040044053201300').errorKey).toBe('val.iban.format');
    expect(check('iban', 'ZZ82WEST12345698765432').errorKey).toBe('val.iban.country');
    expect(check('iban', 'hello').errorKey).toBe('val.iban.format');
  });
  it('bic', () => {
    for (const v of ['DEUTDEFF', 'BNPAFRPPXXX', 'NOLADE21KIE']) expect(state('bic', v)).toBe('valid');
    for (const v of ['DEUTDEF', 'deutdeff', '1234DEFF', 'DEUTDEFFXX']) expect(state('bic', v)).toBe('invalid');
  });
  it('card number (Luhn)', () => {
    for (const v of ['4111111111111111', '5555555555554444', '378282246310005']) expect(state('cardPan', v)).toBe('valid');
    for (const v of ['4111111111111112', '1234', '4111-1111']) expect(state('cardPan', v)).toBe('invalid');
    expect(validateField({ normalize: 'digits', validate: 'cardPan' }, '4111 1111 1111 1111').state).toBe('valid');
  });
});

describe('vehicle identifiers', () => {
  it('vin: check digit is mandatory for North America only', () => {
    expect(state('vin', '1M8GDM9AXKP042788')).toBe('valid');
    expect(state('vin', '11111111111111111')).toBe('valid');
    expect(check('vin', '1M8GDM9A1KP042788').state).toBe('invalid');
    expect(check('vin', 'WVWZZZ1JZXW000001').state).toBe('warning');
    for (const v of ['1M8GDM9AXKP04278', '1M8GDM9AXKP04278I', 'ioq']) expect(state('vin', v)).toBe('invalid');
  });
  it('plate depends on the registered country', () => {
    const fr = { props: { registered_country: 'FR' } };
    for (const v of ['AB123CD', '1234ABC56', '123AB2A']) expect(state('plate', v, fr)).toBe('valid');
    for (const v of ['II123CD', 'AB12CD', 'SS']) expect(state('plate', v, fr)).toBe('invalid');
    expect(state('plate', 'M AB1234'.replace(' ', ''), { props: { registered_country: 'DE' } })).toBe('valid');
    expect(state('plate', 'AB12CDE', { props: { registered_country: 'GB' } })).toBe('valid');
    expect(state('plate', 'ANYTHING')).toBe('unchecked');
    expect(state('plate', 'ANYTHING', { props: { registered_country: 'JP' } })).toBe('unchecked');
    expect(validateField({ normalize: 'uppercaseNoSep', validate: 'plate' }, 'ab-123-cd', fr)).toEqual({ state: 'valid', value: 'AB123CD' });
  });
});

describe('crypto addresses', () => {
  it('btc: base58check and bech32', () => {
    for (const v of ['1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq']) expect(state('btc', v)).toBe('valid');
    expect(check('btc', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb').errorKey).toBe('val.btc.checksum');
    expect(check('btc', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx').errorKey).toBe('val.btc.checksum');
    for (const v of ['hello', '0xabc', '1A1z']) expect(check('btc', v).errorKey).toBe('val.btc.format');
  });
  it('eth, sol, xmr, trx, txhash', () => {
    for (const v of ['0x52908400098527886E0F7030069857D2E4169EE7', '0x' + 'a'.repeat(40), '0x' + '0'.repeat(40)]) expect(state('eth', v)).toBe('valid');
    for (const v of ['52908400098527886E0F7030069857D2E4169EE7', '0x123', '0x' + 'g'.repeat(40)]) expect(state('eth', v)).toBe('invalid');
    expect(state('sol', '11111111111111111111111111111111')).toBe('valid');
    expect(state('sol', 'So11111111111111111111111111111111111111112')).toBe('valid');
    for (const v of ['short', '0OIl' + '1'.repeat(30), 'x'.repeat(50)]) expect(state('sol', v)).toBe('invalid');
    const xmr = '4' + '1'.repeat(94);
    expect(state('xmr', xmr)).toBe('valid');
    expect(state('xmr', '8' + '2'.repeat(105))).toBe('valid');
    for (const v of ['5' + '1'.repeat(94), '4' + '1'.repeat(93), 'abc']) expect(state('xmr', v)).toBe('invalid');
    expect(state('trx', 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7')).toBe('valid');
    expect(state('trx', 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU8')).toBe('invalid');
    expect(state('trx', 'ALa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7')).toBe('invalid');
    for (const v of ['0x' + 'a'.repeat(64), 'b'.repeat(64), 'F'.repeat(64)]) expect(state('txhash', v)).toBe('valid');
    for (const v of ['abc', '0x' + 'a'.repeat(63), 'g'.repeat(64)]) expect(state('txhash', v)).toBe('invalid');
  });
});

describe('location and generic validators', () => {
  it('coords, lat, lng', () => {
    for (const v of ['43.1833, 5.7166', '-33.86;151.2', '48.8566 2.3522']) expect(state('coords', v)).toBe('valid');
    for (const v of ['91, 0', '0, 181', 'abc', '48.8566']) expect(state('coords', v)).toBe('invalid');
    expect(state('coords', '0, 0')).toBe('warning');
    expect(state('lat', '48.85')).toBe('valid');
    expect(state('lat', '91')).toBe('invalid');
    expect(state('lng', '-180')).toBe('valid');
    expect(state('lng', 'x')).toBe('invalid');
  });
  it('what3words and plus codes', () => {
    for (const v of ['filled.count.soap', '///index.home.raft', 'a.b.c']) expect(state('what3words', v)).toBe('valid');
    for (const v of ['two.words', 'Filled.Count.Soap', 'a.b.c.d']) expect(state('what3words', v)).toBe('invalid');
    for (const v of ['8FW4V75V+8Q', '9C3W9QPG+2V', '8FW4V75V+']) expect(state('pluscode', v)).toBe('valid');
    for (const v of ['8FW4V75+8Q', 'ABCDEFGH+XY', 'nope']) expect(state('pluscode', v)).toBe('invalid');
  });
  it('country (ISO 3166-1 alpha-2)', () => {
    for (const v of ['FR', 'de', 'US']) expect(state('country', v)).toBe('valid');
    for (const v of ['FRA', 'ZZ', '1']) expect(state('country', v)).toBe('invalid');
  });
  it('date: real calendar dates, future is a warning unless allowed', () => {
    for (const v of ['2020-02-29', '1999-12-31', '2021-06-01T10:30']) expect(state('date', v)).toBe('valid');
    for (const v of ['2021-02-29', '2021-13-01', '01/02/2021', '2021-06-01T25:00']) expect(state('date', v)).toBe('invalid');
    expect(state('date', '2999-01-01')).toBe('warning');
    expect(state({ name: 'date', allowFuture: true }, '2999-01-01')).toBe('valid');
  });
  it('range against a sibling', () => {
    expect(state({ name: 'range', max: 'end_at' }, '2021-01-01', { props: { end_at: '2021-02-01' } })).toBe('valid');
    expect(state({ name: 'range', max: 'end_at' }, '2021-03-01', { props: { end_at: '2021-02-01' } })).toBe('invalid');
    expect(state({ name: 'range', max: 'end_at' }, '2021-03-01', { props: {} })).toBe('valid');
  });
  it('len, regex, numeric', () => {
    expect(state({ name: 'len', min: 2, max: 4 }, 'abc')).toBe('valid');
    expect(state({ name: 'len', min: 2, max: 4 }, 'a')).toBe('invalid');
    expect(state({ name: 'len', min: 2, max: 4 }, 'abcde')).toBe('invalid');
    expect(state({ name: 'regex', pattern: '^[A-Z]{3}$' }, 'ABC')).toBe('valid');
    expect(state({ name: 'regex', pattern: '^[A-Z]{3}$' }, 'abc')).toBe('invalid');
    expect(state({ name: 'numeric', min: 0, max: 10 }, '5')).toBe('valid');
    expect(state({ name: 'numeric', min: 0, max: 10 }, '11')).toBe('invalid');
    expect(state({ name: 'numeric' }, 'x')).toBe('invalid');
  });
});

describe('normalizers', () => {
  it('are idempotent', () => {
    for (const [name, fn] of Object.entries(NORMALIZERS)) {
      for (const v of [' A b-1.2 ', 'HTTPS://Example.COM/x', '00 33 6 12', '']) {
        expect(fn(fn(v)), name).toBe(fn(v));
      }
    }
  });
  it('do what they say', () => {
    expect(NORMALIZERS.digits('+33 (0)6-12')).toBe('33061 2'.replace(' ', ''));
    expect(NORMALIZERS.uppercaseNoSep('ab-123 cd')).toBe('AB123CD');
    expect(NORMALIZERS.e164('00 44 20 7183 8750')).toBe('+442071838750');
    expect(NORMALIZERS.hostnameFromUrl('https://Sub.Example.com:8080/a?b')).toBe('sub.example.com');
    expect(NORMALIZERS.hostnameFromUrl('example.com/x')).toBe('example.com');
  });
});

describe('cross-field rules', () => {
  it('date order is attached to the last field', () => {
    const rules = [{ id: 'order', fields: ['birth_date', 'death_date'], check: 'before' }];
    expect(checkRules(rules, { birth_date: '1950-01-01', death_date: '2000-01-01' })).toEqual({});
    expect(checkRules(rules, { birth_date: '2001-01-01', death_date: '2000-01-01' }).death_date).toMatchObject({ state: 'invalid', errorKey: 'val.rule.dateOrder' });
    expect(checkRules(rules, { birth_date: '2001-01-01' })).toEqual({});
  });
  it('hash length follows the chosen algorithm', () => {
    const rules = [{ id: 'len', fields: ['algorithm', 'value'], check: 'hashLength' }];
    expect(checkRules(rules, { algorithm: 'md5', value: 'd41d8cd98f00b204e9800998ecf8427e' })).toEqual({});
    expect(checkRules(rules, { algorithm: 'sha256', value: 'd41d8cd98f00b204e9800998ecf8427e' }).value.errorKey).toBe('val.rule.hashLength');
    expect(checkRules(rules, { algorithm: 'unknown', value: 'abc' })).toEqual({});
    expect(checkRules(undefined, {})).toEqual({});
  });
});
