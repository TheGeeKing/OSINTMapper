/**
 * Identity matching and search over entity fields.
 * See docs/entity-field-schema.md ("The `identifier` field", "Search").
 *
 * Pure: it only reads entities, so it can run on every render of a few
 * thousand entities (one pass over their schema fields, no network).
 */
import { ALL_ITEMS } from './constants.jsx';
import { NORMALIZERS } from './entityValidators.js';
import { getFields, readFieldValue, filledCustomRows } from './entityFields.js';

/**
 * Validators that mean "this value identifies something in the world". Two
 * fields using the same one, in any entity type, hold comparable values: an
 * IMEI in a phone and a technical IMEI, a MAC and a BSSID, an email in an
 * account and in a WHOIS record.
 */
const STRONG = {
  ipv4: 'ip', ipv6: 'ip', ip: 'ip', email: 'email', phoneE164: 'phone', imei: 'imei', iccid: 'iccid', iban: 'iban',
  cardPan: 'card', mac: 'mac', btc: 'btc', eth: 'eth', sol: 'sol', xmr: 'xmr', trx: 'trx', txhash: 'txhash',
  hash: 'hash', domain: 'domain', url: 'url', onion: 'onion', vin: 'vin', plate: 'plate', uuid: 'uuid',
  pgpFingerprint: 'pgp', bic: 'bic', what3words: 'w3w', pluscode: 'pluscode',
};

const MIN_TOKEN = 3;

const firstValidator = (def) => {
  const v = [].concat(def.validate || [])[0];
  return typeof v === 'string' ? v : v?.name;
};

/** The comparison namespace of a field, or null when it is not a shared identity. */
export function matchType(def) {
  return def.match || STRONG[firstValidator(def)] || null;
}

/** Case-, accent- and punctuation-insensitive form used to compare values. */
export const compact = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function normalized(def, raw) {
  let v = String(raw);
  for (const n of [].concat(def.normalize || [])) {
    const fn = NORMALIZERS[typeof n === 'string' ? n : n?.name];
    if (fn) v = fn(v);
  }
  return compact(v);
}

const canonicalSubtype = (subtype) => ALL_ITEMS[subtype]?.id ?? subtype;

const isTextual = (def) => !['bool', 'multiselect', 'coords', 'entityRef'].includes(def.kind);

/**
 * What an entity can be matched on: `[{ token, type, key, value }]`.
 *
 * - a field with a shared identity (see matchType) yields `m:<type>:<value>`,
 *   comparable across entity types;
 * - any other identifier field yields `s:<subtype>:<key>:<value>`, comparable
 *   within the same subtype only (a handle, a registration number...);
 * - an empty identifier falls back to the node label, so cases written before
 *   the schema existed (value typed as the name) still match.
 */
export function identityTokens(entity) {
  if (!entity) return [];
  const meta = entity.metadata || {};
  const out = [];
  for (const def of getFields(entity.subtype)) {
    if (!isTextual(def)) continue;
    let raw = readFieldValue(meta, def);
    let fromLabel = false;
    if ((raw === '' || raw == null) && def.identifier && entity.label) { raw = entity.label; fromLabel = true; }
    if (raw === '' || raw == null) continue;
    const value = normalized(def, raw);
    if (value.length < MIN_TOKEN) continue;
    const type = matchType(def);
    if (type) out.push({ token: `m:${type}:${value}`, type, key: def.key, value: String(raw), fromLabel });
    else if (def.identifier) out.push({ token: `s:${canonicalSubtype(entity.subtype)}:${def.key}:${value}`, type: null, key: def.key, value: String(raw), fromLabel });
  }
  return out;
}

/** Index `token -> [entity ids]`; build it once, then ask many questions. */
export function buildIdentityIndex(entities) {
  const index = new Map();
  for (const e of entities || []) {
    for (const { token } of identityTokens(e)) {
      if (!index.has(token)) index.set(token, new Set());
      index.get(token).add(e.id);
    }
  }
  return index;
}

/**
 * Other entities holding the same identifying value as `entity`.
 *
 * `duplicate` means same subtype too (probably the same thing entered twice);
 * otherwise the entities are `related` (the same value seen in two roles).
 * `linked` says a link between the two already exists.
 */
export function findRelated(entity, entities, links = [], index = buildIdentityIndex(entities)) {
  if (!entity) return [];
  const byId = new Map((entities || []).map(e => [e.id, e]));
  const mine = identityTokens(entity);
  const found = new Map();
  for (const t of mine) {
    for (const id of index.get(t.token) || []) {
      if (id === entity.id) continue;
      const other = byId.get(id);
      if (!other) continue;
      const hit = found.get(id) || { entity: other, shared: [] };
      hit.shared.push({ key: t.key, type: t.type, value: t.value });
      found.set(id, hit);
    }
  }
  const linkedTo = new Set();
  for (const l of links || []) {
    if (l.from === entity.id) linkedTo.add(l.to);
    else if (l.to === entity.id) linkedTo.add(l.from);
  }
  return [...found.values()]
    .map(h => ({ ...h, duplicate: canonicalSubtype(h.entity.subtype) === canonicalSubtype(entity.subtype), linked: linkedTo.has(h.entity.id) }))
    .sort((a, b) => (b.duplicate - a.duplicate) || String(a.entity.label).localeCompare(String(b.entity.label)));
}

/** Every searchable text of an entity, with the i18n key naming where it came from. */
function haystack(entity) {
  const meta = entity.metadata || {};
  const rows = [];
  const idKeys = new Set(identityTokens(entity).map(t => t.key));
  for (const def of getFields(entity.subtype)) {
    if (!isTextual(def)) continue;
    const v = readFieldValue(meta, def);
    if (v === '' || v == null) continue;
    rows.push({ text: String(v), labelKey: def.labelKey, identifier: idKeys.has(def.key) && (def.identifier || !!matchType(def)) });
  }
  for (const r of filledCustomRows(meta)) rows.push({ text: r.value, label: r.key, labelKey: 'panneau.section.libres' });
  for (const t of meta.tags || []) rows.push({ text: t, labelKey: 'panneau.champ.tags' });
  for (const a of meta.aliases || []) rows.push({ text: a, labelKey: 'panneau.champ.alias' });
  if (meta.address) rows.push({ text: meta.address, labelKey: 'panneau.champ.adresse' });
  if (entity.description) rows.push({ text: entity.description, labelKey: 'panneau.champ.description' });
  if (entity.notes) rows.push({ text: entity.notes, labelKey: 'panneau.champ.notes', weak: true });
  return rows;
}

/**
 * Find entities by name or by any field value.
 * A phone typed as "+33 6 12 34 56 78" finds "+33612345678", and "gare" finds "Gare".
 * Returns `[{ entity, score, where: { labelKey, value } | null }]`, best first;
 * `where` is null when the name itself matched; it carries `label` (the row's own name) for free rows.
 */
export function searchEntities(entities, query, { limit = 30, minLength = 2 } = {}) {
  const q = fold(String(query ?? '').trim());
  if (q.length < minLength) return [];
  const qc = compact(q);
  const results = [];
  for (const entity of entities || []) {
    const label = fold(entity.label);
    const labelC = compact(entity.label);
    let best = null;
    const offer = (score, where) => { if (!best || score > best.score) best = { entity, score, where }; };

    if (label === q || (qc && labelC === qc)) offer(100, null);
    else if (label.startsWith(q)) offer(80, null);
    else if (label.includes(q) || (qc.length >= MIN_TOKEN && labelC.includes(qc))) offer(60, null);

    for (const row of haystack(entity)) {
      const text = fold(row.text);
      const textC = compact(row.text);
      const exact = text === q || (qc && textC === qc);
      const part = text.includes(q) || (qc.length >= MIN_TOKEN && textC.includes(qc));
      if (!exact && !part) continue;
      const score = row.weak ? 10 : exact ? (row.identifier ? 95 : 70) : row.identifier ? 50 : 30;
      offer(score, { labelKey: row.labelKey, ...(row.label ? { label: row.label } : {}), value: row.text });
    }
    if (best) results.push(best);
  }
  results.sort((a, b) => (b.score - a.score) || String(a.entity.label).localeCompare(String(b.entity.label)));
  return results.slice(0, limit);
}
