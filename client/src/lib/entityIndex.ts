/**
 * Identity matching and search over entity fields.
 * See docs/entity-field-schema.md ("The `identifier` field", "Search").
 *
 * Pure: it only reads entities, so it can run on every render of a few
 * thousand entities (one pass over their schema fields, no network).
 */
import { ALL_ITEMS } from './constants.tsx';
import { NORMALIZERS } from './entityValidators.ts';
import { getFields, readFieldValue, filledCustomRows } from './entityFields.ts';
import type { FieldDef, EntityMeta, Spec } from './entityTypes.ts';

/** The slice of an entity the identity and search code reads. */
export interface IndexedEntity { id: string; subtype?: string; label?: string; description?: string; notes?: string; metadata?: EntityMeta }
interface IdentityToken { token: string; type: string | null; key: string; value: string; fromLabel: boolean }
interface SearchRow { text: string; label?: string; labelKey: string; identifier?: boolean; weak?: boolean }
export interface SearchHit<E extends IndexedEntity = IndexedEntity> { entity: E; score: number; where: { labelKey: string; label?: string; value: string } | null }

const asList = (v: Spec | Spec[] | undefined): Spec[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const specName = (n: Spec) => (typeof n === 'string' ? n : n?.name);

/**
 * Validators that mean "this value identifies something in the world". Two
 * fields using the same one, in any entity type, hold comparable values: an
 * IMEI in a phone and a technical IMEI, a MAC and a BSSID, an email in an
 * account and in a WHOIS record.
 */
const STRONG: Record<string, string> = {
  ipv4: 'ip', ipv6: 'ip', ip: 'ip', email: 'email', phoneE164: 'phone', imei: 'imei', iccid: 'iccid', iban: 'iban',
  cardPan: 'card', mac: 'mac', btc: 'btc', eth: 'eth', sol: 'sol', xmr: 'xmr', trx: 'trx', txhash: 'txhash',
  hash: 'hash', domain: 'domain', url: 'url', onion: 'onion', vin: 'vin', plate: 'plate', uuid: 'uuid',
  pgpFingerprint: 'pgp', bic: 'bic', what3words: 'w3w', pluscode: 'pluscode',
};

const MIN_TOKEN = 3;

const firstValidator = (def: Pick<FieldDef, 'validate'>) => {
  const v = asList(def.validate)[0];
  return v === undefined ? undefined : specName(v);
};

/** The comparison namespace of a field, or null when it is not a shared identity. */
export function matchType(def: Pick<FieldDef, 'validate' | 'match'>): string | null {
  const v = firstValidator(def);
  return def.match || (v ? STRONG[v] : undefined) || null;
}

/** Case-, accent- and punctuation-insensitive form used to compare values. */
export const compact = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function normalized(def: Pick<FieldDef, 'normalize'>, raw: unknown) {
  let v = String(raw);
  for (const n of asList(def.normalize)) {
    const fn = NORMALIZERS[specName(n)];
    if (fn) v = fn(v);
  }
  return compact(v);
}

const canonicalSubtype = (subtype: string | undefined) => (subtype && ALL_ITEMS[subtype]?.id) ?? subtype;

const isTextual = (def: Pick<FieldDef, 'kind'>) => !['bool', 'multiselect', 'coords', 'entityRef'].includes(def.kind);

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
export function identityTokens(entity: IndexedEntity | null | undefined): IdentityToken[] {
  if (!entity) return [];
  const meta = entity.metadata || {};
  const out: IdentityToken[] = [];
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
export function buildIdentityIndex(entities: IndexedEntity[] | null | undefined) {
  const index = new Map<string, Set<string>>();
  for (const e of entities || []) {
    for (const { token } of identityTokens(e)) {
      if (!index.has(token)) index.set(token, new Set());
      index.get(token)!.add(e.id);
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
export function findRelated<E extends IndexedEntity>(entity: IndexedEntity | null | undefined, entities: E[] | null | undefined, links: { from: string; to: string; id?: string }[] = [], index: Map<string, Set<string>> = buildIdentityIndex(entities)) {
  if (!entity) return [];
  const byId = new Map((entities || []).map((e) => [e.id, e]));
  const mine = identityTokens(entity);
  const found = new Map<string, { entity: E; shared: { key: string; type: string | null; value: string }[] }>();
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
  const linkedTo = new Set<string>();
  for (const l of links || []) {
    if (l.from === entity.id) linkedTo.add(l.to);
    else if (l.to === entity.id) linkedTo.add(l.from);
  }
  return [...found.values()]
    .map(h => ({ ...h, duplicate: canonicalSubtype(h.entity.subtype) === canonicalSubtype(entity.subtype), linked: linkedTo.has(h.entity.id) }))
    .sort((a, b) => (Number(b.duplicate) - Number(a.duplicate)) || String(a.entity.label).localeCompare(String(b.entity.label)));
}

/** Every searchable text of an entity, with the i18n key naming where it came from. */
function haystack(entity: IndexedEntity) {
  const meta = (entity.metadata || {}) as EntityMeta & { tags?: string[]; aliases?: string[]; address?: string };
  const rows: SearchRow[] = [];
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
export function searchEntities<E extends IndexedEntity>(entities: E[] | null | undefined, query: string | null | undefined, { limit = 30, minLength = 2 }: { limit?: number; minLength?: number } = {}): SearchHit<E>[] {
  const q = fold(String(query ?? '').trim());
  if (q.length < minLength) return [];
  const qc = compact(q);
  const results: SearchHit<E>[] = [];
  for (const entity of entities || []) {
    const label = fold(entity.label);
    const labelC = compact(entity.label);
    let best: SearchHit<E> | null = null as SearchHit<E> | null;
    const offer = (score: number, where: SearchHit['where']) => { if (!best || score > best.score) best = { entity, score, where }; };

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
    if (best) results.push(best as SearchHit<E>);
  }
  results.sort((a, b) => (b.score - a.score) || String(a.entity.label).localeCompare(String(b.entity.label)));
  return results.slice(0, limit);
}
