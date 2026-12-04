/**
 * Redacted exports. See docs/entity-field-schema.md ("Search, export, graph").
 *
 * Fields flagged `sensitive` in the schema are masked in the export copy; the
 * case itself is never touched (everything here returns copies). Besides the
 * fields, the exact sensitive values are also scrubbed from free text the
 * analyst may have copied them into (names, descriptions, notes, tags, link
 * labels, history, timeline), otherwise an IBAN hidden in its field would
 * reappear in the node label or in the report timeline.
 *
 * What it does NOT do: it matches values literally, ignoring case. A value
 * retyped with other spacing, a photo of a card or an attached file is not
 * detected. The export banner says so.
 */
import { getFields, readFieldValue, readCustomRows } from './entityFields.js';

export const MASK = '•';
const MIN_SCRUB = 6; // shorter values would hit unrelated text

const alnum = (c) => /[\p{L}\p{N}]/u.test(c);

/** Mask one value in the given style: 'all' | 'last4' | 'first6last4'. */
export function maskValue(value, style = 'all') {
  const chars = [...String(value ?? '')];
  const kept = chars.filter(alnum);
  const all = MASK.repeat(4);
  if (style === 'last4') return kept.length <= 4 ? all : `${MASK.repeat(4)} ${kept.slice(-4).join('')}`;
  if (style === 'first6last4') {
    if (kept.length <= 10) return all;
    return kept.slice(0, 6).join('') + MASK.repeat(kept.length - 10) + kept.slice(-4).join('');
  }
  return all;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace every sensitive value found in `text`; returns `[newText, replacements]`. */
function scrubText(text, secrets) {
  if (typeof text !== 'string' || !text || !secrets.length) return [text, 0];
  let out = text;
  let n = 0;
  for (const { raw, masked } of secrets) {
    const re = new RegExp(escapeRe(raw), 'gi');
    out = out.replace(re, () => { n++; return masked; });
  }
  return [out, n];
}

/** Every sensitive value of the case, longest first so a value never half-matches inside another. */
function collectSecrets(entities) {
  const seen = new Map();
  for (const e of entities || []) {
    const meta = e.metadata || {};
    for (const def of getFields(e.subtype)) {
      if (!def.sensitive) continue;
      const v = readFieldValue(meta, def);
      if (typeof v !== 'string' || !v.trim()) continue;
      const raw = v.trim();
      if (raw.length < MIN_SCRUB) continue;
      if (!seen.has(raw.toLowerCase())) seen.set(raw.toLowerCase(), { raw, masked: maskValue(raw, def.redact) });
      // The value as typed before normalization is a second spelling of the same secret.
      const typed = meta.props_raw?.[def.key];
      if (typeof typed === 'string' && typed.trim().length >= MIN_SCRUB && !seen.has(typed.trim().toLowerCase())) {
        seen.set(typed.trim().toLowerCase(), { raw: typed.trim(), masked: maskValue(raw, def.redact) });
      }
    }
  }
  for (const e of entities || []) {
    for (const r of readCustomRows(e.metadata)) {
      const v = r.value.trim();
      if (r.sensitive && v.length >= MIN_SCRUB && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), { raw: v, masked: maskValue(v, 'all') });
    }
  }
  return [...seen.values()].sort((a, b) => b.raw.length - a.raw.length);
}

/**
 * Redacted copy of an entity. `secrets` comes from collectSecrets so that
 * values living in OTHER entities are scrubbed from this one's free text too.
 * Returns `{ entity, masked }`.
 */
function redactOne(entity, secrets) {
  const meta = { ...(entity.metadata || {}) };
  let masked = 0;
  const props = meta.props ? { ...meta.props } : null;
  const raws = meta.props_raw ? { ...meta.props_raw } : null;

  for (const def of getFields(entity.subtype)) {
    if (!def.sensitive) continue;
    const v = readFieldValue(entity.metadata || {}, def);
    if (typeof v !== 'string' || !v.trim()) continue;
    const m = maskValue(v, def.redact);
    if (def.storage === 'metadata') meta[def.key] = m; else if (props) props[def.key] = m;
    if (raws && def.key in raws) delete raws[def.key];
    masked++;
  }
  if (Array.isArray(meta.custom_rows)) {
    meta.custom_rows = readCustomRows(meta).map((r) => {
      if (!r.sensitive || !r.value.trim()) return r;
      masked++;
      return { ...r, value: maskValue(r.value, 'all') };
    });
  }
  if (props) meta.props = props;
  if (raws) { if (Object.keys(raws).length) meta.props_raw = raws; else delete meta.props_raw; }

  const text = (s) => { const [out, n] = scrubText(s, secrets); masked += n; return out; };
  const list = (a) => (Array.isArray(a) ? a.map(text) : a);
  if (meta.tags) meta.tags = list(meta.tags);
  if (meta.aliases) meta.aliases = list(meta.aliases);
  if (typeof meta.address === 'string') meta.address = text(meta.address);
  if (Array.isArray(meta._history)) meta._history = meta._history.map(h => (h && typeof h.action === 'string' ? { ...h, action: text(h.action) } : h));

  const out = { ...entity, metadata: meta };
  for (const k of ['label', 'description', 'notes']) if (typeof entity[k] === 'string') out[k] = text(entity[k]);
  if (Array.isArray(entity.comments)) out.comments = entity.comments.map(c => (c && typeof c.text === 'string' ? { ...c, text: text(c.text) } : c));
  return { entity: out, masked };
}

/**
 * Redact a whole case.
 * @param {object} c  `{ entities, links, caseInfo, timeline }`, any part optional
 * @returns the same shape, as copies, plus `masked` (how many values were hidden)
 */
export function redactCase({ entities = [], links = [], caseInfo = {}, timeline = [] } = {}) {
  const secrets = collectSecrets(entities);
  let masked = 0;
  const redacted = entities.map((e) => { const r = redactOne(e, secrets); masked += r.masked; return r.entity; });
  const text = (s) => { const [out, n] = scrubText(s, secrets); masked += n; return out; };
  return {
    entities: redacted,
    links: links.map(l => (l && typeof l.label === 'string' ? { ...l, label: text(l.label) } : l)),
    caseInfo: { ...caseInfo, ...(caseInfo.title ? { title: text(caseInfo.title) } : {}), ...(caseInfo.description ? { description: text(caseInfo.description) } : {}) },
    timeline: timeline.map(ev => (ev && typeof ev.action === 'string' ? { ...ev, action: text(ev.action) } : ev)),
    masked,
  };
}
