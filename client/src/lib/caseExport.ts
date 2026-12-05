/**
 * What the exports print and write for an entity's schema fields, and the
 * JSON export itself. Kept out of the monolith so both can be tested.
 */
import { getFields, readFieldValue, filledCustomRows } from './entityFields.ts';
import { redactCase, type RedactableEntity, type Labelled } from './redaction.ts';
import type { Translator } from '../i18n';
import type { EntityMeta } from './entityTypes.ts';

export interface FieldRow { key: string; label: string; value: string; free?: boolean }

/**
 * Label / value rows for the schema fields an entity has filled in.
 * `tr` translates labels and option names; `byId` (Map of id -> entity) turns
 * entity references into names. Coordinates are left out: latitude and
 * longitude are separate rows already. Free rows come last, labelled with their own key.
 */
export function fieldRows(entity: { id?: string; label?: string; subtype?: string; metadata?: EntityMeta } | null | undefined, { tr = (k) => k, byId = new Map() }: { tr?: Translator; byId?: Map<string, { label?: string }> } = {}): FieldRow[] {
  const meta = entity?.metadata || {};
  const rows: FieldRow[] = [];
  for (const def of getFields(entity?.subtype)) {
    if (def.kind === 'coords') continue;
    const raw = readFieldValue(meta, def);
    if (raw === '' || raw == null || (Array.isArray(raw) && !raw.length)) continue;
    let value: string;
    if (def.kind === 'bool') value = raw === true || raw === 'true' ? tr('export.oui') : tr('export.non');
    else if (def.kind === 'select') { const o = (def.options || []).find((x) => x.id === raw); value = o?.labelKey ? tr(o.labelKey) : String(raw); }
    else if (def.kind === 'multiselect') value = (raw as string[]).map((id) => { const o = (def.options || []).find((x) => x.id === id); return o?.labelKey ? tr(o.labelKey) : id; }).join(', ');
    else if (def.kind === 'entityRef') value = byId.get(String(raw))?.label || String(raw);
    else value = String(raw);
    rows.push({ key: def.key, label: tr(def.labelKey), value });
  }
  for (const r of filledCustomRows(meta)) rows.push({ key: `custom.${r.id}`, label: r.key.trim() || '—', value: r.value, free: true });
  return rows;
}

/** Inputs of `buildCaseJson`: every part is optional. */
export interface BuildCaseJsonArgs {
  caseInfo?: { title?: string; description?: string; [k: string]: unknown };
  entities?: RedactableEntity[];
  links?: Labelled[];
  stickers?: { id: string }[];
  postits?: { id: string }[];
  redact?: boolean;
  note?: string;
  now?: Date;
}

/**
 * The case as a JSON-ready object. In `redact` mode sensitive fields (and the
 * exact sensitive values found in free text) are masked and the file says so.
 */
export function buildCaseJson({ caseInfo = {}, entities = [], links = [], stickers = [], postits = [], redact = false, note = '', now = new Date() }: BuildCaseJsonArgs = {}) {
  const base = { version: '5.0', exportMode: redact ? 'redacted' : 'full' };
  if (!redact) return { ...base, caseInfo, entities, links, stickers, postits, exportedAt: now.toISOString() };
  const r = redactCase({ entities, links, caseInfo });
  return { ...base, caseInfo: r.caseInfo, entities: r.entities, links: r.links, stickers, postits, exportedAt: now.toISOString(), redaction: { masked: r.masked, note } };
}
