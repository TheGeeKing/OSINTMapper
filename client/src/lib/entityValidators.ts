/**
 * Offline validators and normalizers for entity fields.
 * See docs/entity-field-schema.md ("Validation").
 *
 * A raw validator is `(value, ctx, params) => null | { invalid } | { warning } | { unchecked: true }`
 * where `invalid` / `warning` are i18n keys. `validateField` turns that into
 * a Result `{ state, value, errorKey? }` with state in
 * 'valid' | 'invalid' | 'warning' | 'empty' | 'unchecked'.
 * Nothing here throws and nothing touches the network.
 */

import type { FieldDef, FieldResult, FieldRule, Props } from './entityTypes.ts';

// ── Helpers ────────────────────────────────────────────────────────────────
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const HEX = /^[0-9a-fA-F]+$/;

export function luhnValid(digits: string) {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

function base58Decode(str: string) {
  const bytes: number[] = [];
  for (const ch of str) {
    let carry = B58.indexOf(ch);
    if (carry < 0) return null;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (const ch of str) { if (ch === '1') bytes.push(0); else break; }
  return Uint8Array.from(bytes.reverse());
}

// Minimal SHA-256 (sync), needed for base58check; WebCrypto is async-only.
const SHA_K = (() => {
  const k: number[] = [];
  for (let n = 2; k.length < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (prime) k.push(Math.floor((Math.cbrt(n) % 1) * 2 ** 32));
  }
  return k;
})();
const SHA_H0 = [2, 3, 5, 7, 11, 13, 17, 19].map(n => Math.floor((Math.sqrt(n) % 1) * 2 ** 32));

export function sha256(data: ArrayLike<number>) {
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const len = data.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, (len * 8) >>> 0);
  dv.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32));
  const h = SHA_H0.slice();
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((v, i) => { h[i] = (h[i] + v) >>> 0; });
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  h.forEach((v, i) => odv.setUint32(i * 4, v));
  return out;
}

function base58CheckOk(str: string, expectedVersions: number[]) {
  const raw = base58Decode(str);
  if (!raw || raw.length < 5) return false;
  const payload = raw.slice(0, -4);
  const sum = sha256(sha256(payload)).slice(0, 4);
  if (!sum.every((b, i) => b === raw[raw.length - 4 + i])) return false;
  return !expectedVersions || expectedVersions.includes(raw[0]);
}

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function bech32Ok(str: string) {
  const s = str.toLowerCase();
  if (s !== str && s !== str.toUpperCase()) return false;
  const pos = s.lastIndexOf('1');
  if (pos < 1 || pos + 7 > s.length || s.length > 90) return false;
  const hrp = s.slice(0, pos);
  const data: number[] = [];
  for (const ch of s.slice(pos + 1)) {
    const v = BECH32.indexOf(ch);
    if (v < 0) return false;
    data.push(v);
  }
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  const feed = (v: number) => {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= gen[i];
  };
  for (const ch of hrp) feed(ch.charCodeAt(0) >>> 5);
  feed(0);
  for (const ch of hrp) feed(ch.charCodeAt(0) & 31);
  data.forEach(feed);
  return chk === 1 || chk === 0x2bc830a3; // bech32 / bech32m
}

const COUNTRIES = new Set(('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
  'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
  'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(/\s+/));

const IBAN_LEN = Object.fromEntries(('AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DK18 DO28 EE20 EG29 ' +
  'ES24 FI18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 ' +
  'MC27 MD24 ME22 MK19 MR27 MT31 MU30 NL18 NO15 PK24 PL28 PS29 PT25 QA29 RO24 RS22 SA24 SC31 SE24 SI19 SK24 SM27 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20')
  .split(' ').map(s => [s.slice(0, 2), Number(s.slice(2))]));

const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', '10minutemail.com', 'yopmail.com', 'tempmail.com', 'temp-mail.org',
  'trashmail.com', 'sharklasers.com', 'getnada.com', 'throwawaymail.com', 'maildrop.cc', 'dispostable.com']);

const HASH_LEN: Record<string, number> = { md5: 32, sha1: 40, sha224: 56, sha256: 64, sha384: 96, sha512: 128, 'sha3-256': 64, 'sha3-512': 128 };

// ── Normalizers (pure, idempotent) ──────────────────────────────────────────
export const NORMALIZERS: Record<string, (v: string) => string> = {
  trim: (v: string) => String(v).trim(),
  lowercase: (v: string) => String(v).toLowerCase(),
  digits: (v: string) => String(v).replace(/\D+/g, ''),
  stripSpaces: (v: string) => String(v).replace(/\s+/g, ''),
  uppercaseNoSep: (v: string) => String(v).toUpperCase().replace(/[\s\-._]/g, ''),
  e164: (v: string) => {
    let s = String(v).trim().replace(/[\s().\-]/g, '');
    if (s.startsWith('00')) s = '+' + s.slice(2);
    return s;
  },
  hostnameFromUrl: (v: string) => {
    const s = String(v).trim();
    try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'http://' + s).hostname.toLowerCase(); } catch { return s; }
  },
};

// ── Validators ──────────────────────────────────────────────────────────────
const bad = (invalid: string) => ({ invalid });
const warn = (warning: string) => ({ warning });

function ipv4Parts(v: string) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((n, i) => n > 255 || (m[i + 1].length > 1 && m[i + 1][0] === '0'))) return null;
  return parts;
}

function ipv6Ok(v: string) {
  if (!/^[0-9a-fA-F:.]+$/.test(v) || !v.includes(':')) return false;
  try { return new URL(`http://[${v}]/`).hostname.length > 0; } catch { return false; }
}

function vinCheckDigit(vin: string) {
  const map: Record<string, number> = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
  const weights = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = vin[i];
    const val = /\d/.test(c) ? Number(c) : map[c];
    sum += val * weights[i];
  }
  const r = sum % 11;
  return r === 10 ? 'X' : String(r);
}

function validDate(s: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  if (m[4] && (Number(m[4]) > 23 || Number(m[5]) > 59)) return null;
  return dt;
}

/** Raw verdict of a validator: `invalid` / `warning` are i18n keys. */
export interface RawResult { invalid?: string; warning?: string; unchecked?: boolean }
/** Values of the other fields, handed to validators that compare fields. */
export interface ValidatorCtx { props?: Props; subtype?: string }
/** Extra parameters of a `{ name, ...params }` spec. */
type Params = { allowFuture?: boolean; min?: number | string | null; max?: number | string | null; pattern?: string; flags?: string; name?: string };
export type Validator = (v: string, ctx?: ValidatorCtx, params?: Params) => RawResult | null;

export const VALIDATORS: Record<string, Validator> = {
  email(v: string) {
    if (v.length > 254 || !/^[^\s@]{1,64}@[^\s@]+$/.test(v)) return bad('val.email.format');
    const domain = v.slice(v.lastIndexOf('@') + 1).toLowerCase();
    if (VALIDATORS.domain(domain)) return bad('val.email.format');
    return DISPOSABLE.has(domain) ? warn('val.email.disposable') : null;
  },
  ipv4(v: string) {
    const p = ipv4Parts(v);
    if (!p) return bad('val.ipv4.format');
    const [a, b] = p;
    const reserved = a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    return reserved ? warn('val.ipv4.private') : null;
  },
  ipv6(v: string) {
    if (!ipv6Ok(v)) return bad('val.ipv6.format');
    const host = new URL(`http://[${v}]/`).hostname.slice(1, -1);
    const first = parseInt(host.split(':')[0] || '0', 16);
    if (host === '::1' || host === '::' || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) return warn('val.ipv6.private');
    return null;
  },
  /** An IPv4 or an IPv6 address, for fields that accept either. */
  ip(v: string) {
    return ipv4Parts(v) ? VALIDATORS.ipv4(v) : ipv6Ok(v) ? VALIDATORS.ipv6(v) : bad('val.ip.format');
  },
  cidr(v: string) {
    const [ip, prefix, extra] = v.split('/');
    if (extra !== undefined || prefix === undefined || !/^\d{1,3}$/.test(prefix)) return bad('val.cidr.format');
    const n = Number(prefix);
    if (ipv4Parts(ip)) return n <= 32 ? null : bad('val.cidr.format');
    if (ipv6Ok(ip)) return n <= 128 ? null : bad('val.cidr.format');
    return bad('val.cidr.format');
  },
  domain(v: string) {
    const s = v.replace(/\.$/, '');
    if (s.length > 253 || !s.includes('.')) return bad('val.domain.format');
    const labels = s.split('.');
    const ok = labels.every((l) => l.length >= 1 && l.length <= 63 && /^[a-z0-9-]+$/i.test(l) && !l.startsWith('-') && !l.endsWith('-'));
    const tld = labels[labels.length - 1];
    return ok && (/^[a-z]{2,}$/i.test(tld) || /^xn--[a-z0-9-]+$/i.test(tld)) ? null : bad('val.domain.format');
  },
  onion(v: string) {
    const host = v.toLowerCase().replace(/^https?:\/\//, '').replace(/[/:?#].*$/, '');
    const name = host.replace(/\.onion$/, '').split('.').pop() ?? '';
    if (!host.endsWith('.onion')) return bad('val.onion.format');
    if (/^[a-z2-7]{16}$/.test(name)) return bad('val.onion.v2obsolete');
    // v3: 56 base32 chars; the last decoded byte is the version (3). The
    // SHA3 checksum bytes are not verified (no sync SHA3 in the browser).
    if (!/^[a-z2-7]{56}$/.test(name)) return bad('val.onion.format');
    const lastChar = name[55].charCodeAt(0);
    const lastVal = lastChar >= 97 ? lastChar - 97 : lastChar - 50 + 26;
    return lastVal === 3 ? null : bad('val.onion.format');
  },
  url(v: string) {
    try {
      const u = new URL(v);
      return ['http:', 'https:', 'ftp:', 'tor:'].includes(u.protocol) && u.hostname ? null : bad('val.url.format');
    } catch { return bad('val.url.format'); }
  },
  mac(v: string) {
    const shapes = [/^[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}$/i,/^([0-9a-f]{4}\.){2}[0-9a-f]{4}$/i, /^[0-9a-f]{12}$/i];
    if (!shapes.some(re => re.test(v))) return bad('val.mac.format');
    const first = parseInt(v.replace(/[:\-.]/g, '').slice(0, 2), 16);
    return (first & 0x02) || (first & 0x01) ? warn('val.mac.local') : null;
  },
  imei(v: string) { return /^\d{15}$/.test(v) && luhnValid(v) ? null : bad(/^\d{15}$/.test(v) ? 'val.imei.checksum' : 'val.imei.format'); },
  imeisv(v: string) { return /^\d{16}$/.test(v) ? null : bad('val.imei.format'); },
  iccid(v: string) {
    if (!/^\d{18,20}$/.test(v) || !v.startsWith('89')) return bad('val.iccid.format');
    return luhnValid(v) ? null : bad('val.iccid.checksum');
  },
  iban(v: string) {
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return bad('val.iban.format');
    const expected = IBAN_LEN[v.slice(0, 2)];
    if (!expected) return bad('val.iban.country');
    if (v.length !== expected) return bad('val.iban.format');
    const rearranged = v.slice(4) + v.slice(0, 4);
    let rem = 0;
    for (const ch of rearranged) {
      const code = ch.charCodeAt(0);
      const chunk = code >= 65 ? String(code - 55) : ch;
      for (const digit of chunk) rem = (rem * 10 + Number(digit)) % 97;
    }
    return rem === 1 ? null : bad('val.iban.checksum');
  },
  bic(v: string) { return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v) ? null : bad('val.bic.format'); },
  cardPan(v: string) {
    if (!/^\d{12,19}$/.test(v)) return bad('val.pan.format');
    return luhnValid(v) ? null : bad('val.pan.checksum');
  },
  vin(v: string) {
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(v)) return bad('val.vin.format');
    if (vinCheckDigit(v) === v[8]) return null;
    // The check digit is mandatory in North America (WMI starting 1-5) only.
    return /^[1-5]/.test(v) ? bad('val.vin.checksum') : warn('val.vin.checksum');
  },
  plate(v: string, ctx?: ValidatorCtx) {
    const country = String(ctx?.props?.registered_country || '').toUpperCase();
    if (country === 'FR') {
      if (/^[A-HJ-NP-TV-Z]{2}\d{3}[A-HJ-NP-TV-Z]{2}$/.test(v)) return null;
      if (/^\d{1,4}[A-Z]{1,3}(\d{2}|2A|2B|9[78]\d)$/.test(v)) return null;
      return bad('val.plate.format');
    }
    if (country === 'DE') return /^[A-ZÄÖÜ]{1,3}[A-Z]{1,2}\d{1,4}[EH]?$/.test(v) ? null : bad('val.plate.format');
    if (country === 'GB') return /^([A-Z]{2}\d{2}[A-Z]{3}|[A-Z]\d{1,3}[A-Z]{3}|[A-Z]{3}\d{1,3}[A-Z])$/.test(v) ? null : bad('val.plate.format');
    return { unchecked: true };
  },
  phoneE164(v: string) {
    if (/^\+[1-9]\d{7,14}$/.test(v)) return null;
    if (/^\d{6,15}$/.test(v)) return warn('val.phone.nocountry');
    return bad('val.phone.format');
  },
  btc(v: string) {
    if (/^(bc1|tb1|BC1|TB1)/.test(v)) return bech32Ok(v) ? null : bad('val.btc.checksum');
    if (!/^[123mn][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(v)) return bad('val.btc.format');
    return base58CheckOk(v, [0, 5, 111, 196]) ? null : bad('val.btc.checksum');
  },
  eth(v: string) { return /^0x[0-9a-fA-F]{40}$/.test(v) ? null : bad('val.eth.format'); },
  sol(v: string) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) return bad('val.sol.format');
    return base58Decode(v)?.length === 32 ? null : bad('val.sol.format');
  },
  xmr(v: string) { return /^[48][1-9A-HJ-NP-Za-km-z]{94}$|^[48][1-9A-HJ-NP-Za-km-z]{105}$/.test(v) ? null : bad('val.xmr.format'); },
  trx(v: string) {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v)) return bad('val.trx.format');
    return base58CheckOk(v, [0x41]) ? null : bad('val.trx.format');
  },
  txhash(v: string) { return /^(0x)?[0-9a-fA-F]{64}$/.test(v) ? null : bad('val.txhash.format'); },
  hash(v: string, ctx?: ValidatorCtx) {
    if (!HEX.test(v)) return bad('val.hash.format');
    const algo = String(ctx?.props?.algorithm || '').toLowerCase();
    const expected = HASH_LEN[algo];
    if (expected) return v.length === expected ? null : bad('val.hash.length');
    return Object.values(HASH_LEN).includes(v.length) ? null : bad('val.hash.length');
  },
  uuid(v: string) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? null : bad('val.uuid.format'); },
  ssid(v: string) { return new TextEncoder().encode(v).length <= 32 ? null : bad('val.ssid.length'); },
  pgpFingerprint(v: string) { return /^([0-9A-F]{40}|[0-9A-F]{64})$/i.test(v.replace(/\s+/g, '')) ? null : bad('val.pgp.format'); },
  what3words(v: string) { return /^\/*[a-z]+\.[a-z]+\.[a-z]+$/.test(v) ? null : bad('val.w3w.format'); },
  pluscode(v: string) {
    const m = /^([23456789CFGHJMPQRVWX0]{2,8})\+([23456789CFGHJMPQRVWX]{0,7})$/i.exec(v);
    return m && m[1].length % 2 === 0 ? null : bad('val.pluscode.format');
  },
  coords(v: string) {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
    if (!m) return bad('val.coords.format');
    const [lat, lng] = [Number(m[1]), Number(m[2])];
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return bad('val.coords.format');
    return lat === 0 && lng === 0 ? warn('val.coords.zero') : null;
  },
  lat(v: string) { const n = Number(v); return Number.isFinite(n) && n >= -90 && n <= 90 && v !== '' ? null : bad('val.coords.format'); },
  lng(v: string) { const n = Number(v); return Number.isFinite(n) && n >= -180 && n <= 180 && v !== '' ? null : bad('val.coords.format'); },
  country(v: string) { return COUNTRIES.has(v.toUpperCase()) ? null : bad('val.country.unknown'); },
  date(v: string, _ctx?: ValidatorCtx, params?: Params) {
    const dt = validDate(v);
    if (!dt) return bad('val.date.format');
    return !params?.allowFuture && dt.getTime() > Date.now() ? warn('val.date.future') : null;
  },
  range(v: string, ctx?: ValidatorCtx, params: Params = {}) {
    const other = ctx?.props?.[String(params.max ?? params.min)] as string | undefined;
    if (other === undefined || other === '' || other === null) return null;
    if (params.max) return v <= other ? null : bad('val.range.order');
    return v >= other ? null : bad('val.range.order');
  },
  len(v: string, _ctx?: ValidatorCtx, params?: Params) {
    if (params?.min != null && v.length < Number(params.min)) return bad('val.len.min');
    if (params?.max != null && v.length > Number(params.max)) return bad('val.len.max');
    return null;
  },
  regex(v: string, _ctx?: ValidatorCtx, params: Params = {}) {
    try { return new RegExp(params.pattern ?? "", params.flags).test(v) ? null : bad('val.regex.format'); } catch { return bad('val.regex.format'); }
  },
  numeric(v: string, _ctx?: ValidatorCtx, params?: Params) {
    const n = Number(v);
    if (v === '' || !Number.isFinite(n)) return bad('val.numeric.format');
    if (params?.min != null && n < Number(params.min)) return bad('val.numeric.format');
    if (params?.max != null && n > Number(params.max)) return bad('val.numeric.format');
    return null;
  },
};

/** Every i18n key a validator can emit; a test checks fr/en/de define them. */
export const ERROR_KEYS = [
  'val.required', 'val.email.format', 'val.email.disposable', 'val.ipv4.format', 'val.ipv4.private', 'val.ipv6.format', 'val.ipv6.private', 'val.ip.format',
  'val.cidr.format', 'val.domain.format', 'val.onion.format', 'val.onion.v2obsolete', 'val.url.format', 'val.mac.format', 'val.mac.local',
  'val.imei.format', 'val.imei.checksum', 'val.iccid.format', 'val.iccid.checksum', 'val.iban.format', 'val.iban.country', 'val.iban.checksum',
  'val.bic.format', 'val.pan.format', 'val.pan.checksum', 'val.vin.format', 'val.vin.checksum', 'val.plate.format', 'val.phone.format',
  'val.phone.nocountry', 'val.btc.format', 'val.btc.checksum', 'val.eth.format', 'val.sol.format', 'val.xmr.format', 'val.trx.format',
  'val.txhash.format', 'val.hash.format', 'val.hash.length', 'val.uuid.format', 'val.ssid.length', 'val.pgp.format', 'val.w3w.format',
  'val.pluscode.format', 'val.coords.format', 'val.coords.zero', 'val.country.unknown', 'val.date.format', 'val.date.future',
  'val.range.order', 'val.len.min', 'val.len.max', 'val.regex.format', 'val.numeric.format', 'val.rule.dateOrder', 'val.rule.hashLength',
];

// ── Runner ──────────────────────────────────────────────────────────────────
const asList = <T,>(x: T | T[] | null | undefined): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);

function isEmpty(v: unknown) { return v === undefined || v === null || (typeof v === 'string' && v.trim() === ''); }

/**
 * Normalize then validate one field value.
 * @param def   field definition ({ normalize, validate, required, ... })
 * @param raw   value as typed
 * @param ctx   { props, entity, subtype } — props are the entity's other values
 * @returns { state, value, errorKey? }
 */
export function validateField(def: Pick<FieldDef, 'validate' | 'normalize' | 'required'>, raw: unknown, ctx: ValidatorCtx = {}): FieldResult {
  if (isEmpty(raw)) return def.required ? { state: 'invalid', value: '', errorKey: 'val.required' } : { state: 'empty', value: '' };
  let value = typeof raw === 'string' ? raw : String(raw);
  for (const n of asList(def.normalize)) {
    const fn = NORMALIZERS[typeof n === 'string' ? n : n.name];
    if (fn) value = fn(value);
  }
  const specs = asList(def.validate);
  if (specs.length === 0) return { state: 'unchecked', value };
  let warning: string | null = null;
  let unchecked = false;
  for (const spec of specs) {
    const name = typeof spec === 'string' ? spec : spec.name;
    const fn = VALIDATORS[name];
    if (!fn) { unchecked = true; continue; }
    let res: RawResult | null;
    try { res = fn(value, ctx, typeof spec === 'string' ? {} : (spec as Params)); } catch { res = bad('val.' + name + '.format'); }
    if (res?.invalid) return { state: 'invalid', value, errorKey: res.invalid };
    if (res?.warning && !warning) warning = res.warning;
    if (res?.unchecked) unchecked = true;
  }
  if (warning) return { state: 'warning', value, errorKey: warning };
  return { state: unchecked ? 'unchecked' : 'valid', value };
}

/**
 * Cross-field rules declared on a subtype: [{ id, fields, check }].
 * Returns { [lastFieldKey]: Result } for each failing rule.
 */
export function checkRules(rules: FieldRule[] | undefined, props: Props = {}) {
  const out: Record<string, FieldResult> = {};
  for (const r of rules || []) {
    const last = r.fields[r.fields.length - 1];
    if (r.check === 'before') {
      const [a, b] = [props[r.fields[0]], props[r.fields[1]]];
      if (a && b && a > b) out[last] = { state: 'invalid', value: String(b), errorKey: 'val.rule.dateOrder' };
    } else if (r.check === 'hashLength') {
      const expected = HASH_LEN[String(props[r.fields[0]] || '').toLowerCase()];
      const v = props[r.fields[1]];
      if (expected && v && String(v).length !== expected) out[last] = { state: 'invalid', value: String(v), errorKey: 'val.rule.hashLength' };
    }
  }
  return out;
}
