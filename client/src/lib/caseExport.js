/**
 * What the exports print and write for an entity's schema fields, and the
 * JSON export itself. Kept out of the monolith so both can be tested.
 */
import { getFields, readFieldValue, filledCustomRows } from './entityFields.js';
import { redactCase } from './redaction.js';

/**
 * Label / value rows for the schema fields an entity has filled in.
 * `tr` translates labels and option names; `byId` (Map of id -> entity) turns
 * entity references into names. Coordinates are left out: latitude and
 * longitude are separate rows already. Free rows come last, labelled with their own key.
 */
export function fieldRows(entity, { tr = (k) => k, byId = new Map() } = {}) {
  const meta = entity?.metadata || {};
  const rows = [];
  for (const def of getFields(entity?.subtype)) {
    if (def.kind === 'coords') continue;
    const raw = readFieldValue(meta, def);
    if (raw === '' || raw == null || (Array.isArray(raw) && !raw.length)) continue;
    let value;
    if (def.kind === 'bool') value = raw === true || raw === 'true' ? tr('export.oui') : tr('export.non');
    else if (def.kind === 'select') { const o = (def.options || []).find(x => x.id === raw); value = o?.labelKey ? tr(o.labelKey) : String(raw); }
    else if (def.kind === 'multiselect') value = raw.map(id => { const o = (def.options || []).find(x => x.id === id); return o?.labelKey ? tr(o.labelKey) : id; }).join(', ');
    else if (def.kind === 'entityRef') value = byId.get(raw)?.label || String(raw);
    else value = String(raw);
    rows.push({ key: def.key, label: tr(def.labelKey), value });
  }
  for (const r of filledCustomRows(meta)) rows.push({ key: `custom.${r.id}`, label: r.key.trim() || '—', value: r.value, free: true });
  return rows;
}

/**
 * The case as a JSON-ready object. In `redact` mode sensitive fields (and the
 * exact sensitive values found in free text) are masked and the file says so.
 */
export function buildCaseJson({ caseInfo = {}, entities = [], links = [], stickers = [], postits = [], redact = false, note = '', now = new Date() } = {}) {
  const base = { version: '5.0', exportMode: redact ? 'redacted' : 'full' };
  if (!redact) return { ...base, caseInfo, entities, links, stickers, postits, exportedAt: now.toISOString() };
  const r = redactCase({ entities, links, caseInfo });
  return { ...base, caseInfo: r.caseInfo, entities: r.entities, links: r.links, stickers, postits, exportedAt: now.toISOString(), redaction: { masked: r.masked, note } };
}
