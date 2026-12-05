/**
 * Per-type field schema for entities. See docs/entity-field-schema.md.
 *
 * Values live in `entity.metadata.props[key]`. A schema entry is either an
 * array of field definitions or `{ fields, hide, rules }`:
 *   - `fields`: definitions; a key already inherited from the category replaces it
 *   - `hide`:   inherited keys to drop (subtype entries only)
 *   - `rules`:  cross-field rules for checkRules()
 *
 * The definitions are in entityFieldDefs.js; this module is the engine that
 * resolves and checks them.
 */
import { ALL_ITEMS } from './constants.tsx';
import { NORMALIZERS, VALIDATORS, validateField, checkRules } from './entityValidators.ts';
import { FIELD_SCHEMA } from './entityFieldDefs.ts';
import type { CustomRow, EntityMeta, FieldCondition, FieldDef, FieldKind, FieldResult, FieldRule, FieldValue, FieldSchema, Props, SchemaEntry, SchemaValue } from './entityTypes.ts';

export const FIELD_KINDS: FieldKind[] = [
  'text', 'textarea', 'number', 'date', 'datetime', 'select', 'multiselect', 'bool',
  'url', 'email', 'phone', 'country', 'coords', 'money', 'entityRef',
];

// Definitions live in entityFieldDefs.js (pure data); `storage`, `sectionKey` and the
// other options are described in docs/entity-field-schema.md.
export { FIELD_SCHEMA };

const asEntry = (e: SchemaValue | undefined): SchemaEntry => (Array.isArray(e) ? { fields: e } : e || {});

/** Older saved cases may carry a retired subtype id; ALL_ITEMS maps it to the current one. */
const canonical = (subtype: string) => ALL_ITEMS[subtype]?.id ?? subtype;

/** Panel section heading for a subtype: the category's own, else the generic one. */
export function getSection(subtype: string, schema: FieldSchema = FIELD_SCHEMA) {
  const entry = asEntry(schema.categories?.[ALL_ITEMS[subtype]?.category ?? '']);
  return { titleKey: entry.sectionKey || 'panneau.section.specifiques', icon: entry.sectionIcon || '🧩' };
}

/** Value of a field as the panel shows it. */
export function readFieldValue(meta: EntityMeta = {}, def: Pick<FieldDef, 'storage' | 'kind' | 'key'>): unknown {
  if (def.kind === 'coords') return meta.lat && meta.lng ? `${meta.lat}, ${meta.lng}` : '';
  const v = def.storage === 'metadata' ? meta[def.key] : meta.props?.[def.key];
  return v === undefined || v === null ? (def.kind === 'multiselect' ? [] : '') : v;
}

/**
 * New metadata after the user changed one field. Pure: returns a copy.
 * `commit` (on blur) also applies the field's normalizers and keeps what was
 * typed in `props_raw` when they changed it.
 */
export function writeFieldValue(meta: EntityMeta = {}, def: Pick<FieldDef, 'storage' | 'kind' | 'normalize' | 'key'>, raw: FieldValue, { commit = false }: { commit?: boolean } = {}): EntityMeta {
  if (def.kind === 'coords') {
    const m = String(raw).match(/(-?\d+\.?\d*)\s*[,;\s]\s*(-?\d+\.?\d*)/);
    if (m) return { ...meta, lat: m[1], lng: m[2] };
    return raw ? meta : { ...meta, lat: '', lng: '' };
  }
  let value: FieldValue = raw;
  let rawKept: string | undefined;
  if (commit && typeof raw === 'string' && def.normalize) {
    let normalized: string = raw;
    for (const n of [def.normalize].flat()) {
      const fn = NORMALIZERS[typeof n === 'string' ? n : n.name];
      if (fn) normalized = fn(normalized);
    }
    value = normalized;
    if (normalized !== raw) rawKept = raw;
  }
  if (def.storage === 'metadata') return { ...meta, [def.key]: value };
  const props = { ...(meta.props || {}), [def.key]: value };
  const next: EntityMeta = { ...meta, props };
  const prevRaw = { ...(meta.props_raw || {}) };
  if (rawKept !== undefined) prevRaw[def.key] = rawKept;
  else if (commit || raw === '') delete prevRaw[def.key];
  if (Object.keys(prevRaw).length) next.props_raw = prevRaw; else delete next.props_raw;
  return next;
}

/** `{ key: value }` for every field of a subtype, ready for checkEntityProps. */
export function collectValues(subtype: string, meta: EntityMeta = {}, schema: FieldSchema = FIELD_SCHEMA) {
  const out: Props = {};
  for (const def of getFields(subtype, schema)) out[def.key] = readFieldValue(meta, def);
  return out;
}

/** Field definitions that apply to a subtype: category base, then subtype changes. */
export function getFields(subtype: string | undefined, schema: FieldSchema = FIELD_SCHEMA): FieldDef[] {
  const category = ALL_ITEMS[subtype ?? '']?.category ?? '';
  const base = asEntry(schema.categories?.[category]);
  const own = asEntry(schema.subtypes?.[canonical(subtype ?? '')]);
  const hidden = new Set(own.hide || []);
  const out = (base.fields || []).filter((f) => !hidden.has(f.key));
  for (const f of own.fields || []) {
    const i = out.findIndex((x) => x.key === f.key);
    if (i >= 0) out[i] = f; else out.push(f);
  }
  return out;
}

/** Cross-field rules for a subtype (category rules first, then its own). */
export function getRules(subtype: string, schema: FieldSchema = FIELD_SCHEMA): FieldRule[] {
  const category = ALL_ITEMS[subtype]?.category ?? '';
  return [...(asEntry(schema.categories?.[category]).rules || []), ...(asEntry(schema.subtypes?.[canonical(subtype)]).rules || [])];
}

/** The field marked `identifier` for a subtype, if any. */
export function getIdentifierField(subtype: string, schema: FieldSchema = FIELD_SCHEMA) {
  return getFields(subtype, schema).find((f) => f.identifier) || null;
}

/**
 * The node label follows the identifier field until the analyst names it by
 * hand. No flag is stored: the label "follows" while it is still empty, still
 * the type's default name, or still equal to the identifier's previous value.
 * Returns the new label, or null to leave it alone.
 */
export function followIdentifier(entity: { subtype?: string; label?: string } | null, def: Pick<FieldDef, 'identifier'> | null | undefined, before: unknown, after: unknown) {
  if (!def?.identifier || !entity) return null;
  const next = String(after ?? '').trim();
  if (!next) return null;
  const label = String(entity.label ?? '').trim();
  const prev = String(before ?? '').trim();
  const isDefault = label === String(ALL_ITEMS[entity.subtype ?? '']?.label ?? '').trim();
  if (label && !isDefault && label !== prev) return null;
  return next === label ? null : next;
}

/**
 * Free key/value rows, offered on every entity next to the schema fields
 * (docs/entity-field-schema.md, "custom"). Stored as an ordered array in
 * `metadata.custom_rows`: `[{ id, key, value, sensitive }]`. Rows are never
 * validated; `sensitive` makes the export mask the value.
 */
export function readCustomRows(meta: EntityMeta = {}): CustomRow[] {
  const rows: Partial<CustomRow>[] = Array.isArray(meta?.custom_rows) ? meta.custom_rows : [];
  return rows
    .map((r, i) => (r && typeof r === 'object' ? { id: r.id ?? `r${i}`, key: String(r.key ?? ''), value: String(r.value ?? ''), sensitive: !!r.sensitive } : null))
    .filter((r): r is CustomRow => r !== null);
}

/** Rows filled in enough to be searched and exported (a key or a value). */
export const filledCustomRows = (meta: EntityMeta | undefined) => readCustomRows(meta).filter((r) => r.key.trim() || r.value.trim());

/** Metadata with `rows` as the free rows; an empty list removes the property. */
export function writeCustomRows(meta: EntityMeta = {}, rows: CustomRow[] = []): EntityMeta {
  const next: EntityMeta = { ...meta };
  if (rows.length) next.custom_rows = rows; else delete next.custom_rows;
  return next;
}

/** A new empty row; `id` must be unique within the entity. */
export const newCustomRow = (id: string): CustomRow => ({ id, key: '', value: '', sensitive: false });

/**
 * Check every filled field of an entity. Returns `{ [key]: Result }` with one
 * entry per schema field plus the cross-field rule failures. Derived on
 * demand, never stored, so it cannot go stale.
 * `overrides` is `metadata.props_overrides`: keys the analyst accepted as is.
 */
export function checkEntityProps(subtype: string, props: Props = {}, { schema = FIELD_SCHEMA, overrides = {}, mode = 'soft' }: { schema?: FieldSchema; overrides?: Record<string, boolean>; mode?: string } = {}): Record<string, FieldResult> {
  if (mode === 'off') return {};
  const out: Record<string, FieldResult> = {};
  for (const def of getFields(subtype, schema)) {
    if (def.showIf && !conditionHolds(def.showIf, props)) continue;
    const res = validateField(def, props[def.key], { props, subtype });
    out[def.key] = overrides[def.key] && res.state === 'invalid' ? { ...res, state: 'warning', overridden: true } : res;
  }
  const rules = checkRules(getRules(subtype, schema), props);
  for (const [key, res] of Object.entries(rules)) if (!overrides[key]) out[key] = res;
  return out;
}

/** True when any checked field is invalid. */
export const needsReview = (results: Record<string, FieldResult>) => Object.values(results).some(r => r.state === 'invalid');

function conditionHolds(cond: FieldCondition, props: Props) {
  const v = props[cond.key];
  if (cond.in) return cond.in.includes(v);
  if (cond.eq !== undefined) return v === cond.eq;
  return true;
}

/** Problems with a schema itself (used by the test suite and when adding definitions). */
export function lintSchema(schema: FieldSchema = FIELD_SCHEMA) {
  const problems: string[] = [];
  const lintFields = (where: string, fields: FieldDef[] = []) => {
    const keys = new Set<string>();
    let identifiers = 0;
    for (const f of fields) {
      if (!f.key || !f.kind || !f.labelKey) problems.push(`${where}: field needs key, kind and labelKey (${f.key || '?'})`);
      if (f.kind && !FIELD_KINDS.includes(f.kind)) problems.push(`${where}.${f.key}: unknown kind "${f.kind}"`);
      if (keys.has(f.key)) problems.push(`${where}: duplicate key "${f.key}"`);
      keys.add(f.key);
      if (f.identifier) identifiers++;
      for (const n of [f.normalize ?? []].flat()) if (!NORMALIZERS[typeof n === 'string' ? n : n.name]) problems.push(`${where}.${f.key}: unknown normalizer`);
      for (const v of [f.validate ?? []].flat()) if (!VALIDATORS[typeof v === 'string' ? v : v.name]) problems.push(`${where}.${f.key}: unknown validator`);
      if ((f.kind === 'select' || f.kind === 'multiselect') && !f.options?.length) problems.push(`${where}.${f.key}: select without options`);
      if (f.redact && !f.sensitive) problems.push(`${where}.${f.key}: redact without sensitive`);
    }
    if (identifiers > 1) problems.push(`${where}: more than one identifier`);
  };
  for (const [cat, entry] of Object.entries(schema.categories || {})) lintFields(`category ${cat}`, asEntry(entry).fields);
  for (const [sub, entry] of Object.entries(schema.subtypes || {})) {
    if (!ALL_ITEMS[sub]) problems.push(`subtype ${sub}: unknown subtype`);
    lintFields(`subtype ${sub}`, getFields(sub, schema));
  }
  return problems;
}
