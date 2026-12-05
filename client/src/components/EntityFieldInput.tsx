import type { Palette } from '../lib/theme.tsx';
import React from 'react';
import type { FieldDef, FieldResult, FieldValue } from '../lib/entityTypes.ts';
import type { Translator } from '../i18n';
import type { Entity } from '../lib/graphTypes.ts';

interface Props {
  def: FieldDef;
  value: unknown;
  result?: FieldResult;
  t: Palette;
  tr: Translator;
  readOnly?: boolean;
  entities?: Pick<Entity, 'id' | 'label'>[];
  selfId?: string | null;
  onChange: (value: FieldValue) => void;
  onCommit?: (value: FieldValue) => void;
}

/**
 * One schema-driven input, picked by the field's `kind`.
 *
 * It owns no data: the panel passes the current value and gets `onChange`
 * (every keystroke) and `onCommit` (blur / selection), where normalizers run.
 * `result` is the field's validation result; the badge under the input is
 * informational only, in soft mode nothing is ever refused.
 */
const BADGE: Record<string, { glyph: string; colorKey: keyof Palette }> = {
  valid: { glyph: '✓', colorKey: 'success' },
  invalid: { glyph: '✕', colorKey: 'danger' },
  warning: { glyph: '⚠', colorKey: 'warning' },
};

function inputStyle(t: Palette) {
  return { width: '100%', padding: '8px 10px', background: t.bg, color: t.text, border: `1px solid ${t.border}`, borderRadius: 6, fontSize: 12, outline: 'none' };
}

export default function EntityFieldInput({ def, value, result, t, tr, readOnly, entities = [], selfId, onChange, onCommit }: Props) {
  const style = inputStyle(t);
  const placeholder = def.placeholderKey ? tr(def.placeholderKey) : def.placeholder;
  const badge = result && BADGE[result.state];
  const tone = badge ? t[badge.colorKey] : undefined;
  const text = value == null ? "" : String(value);
  const framed = tone && result?.state !== 'valid' ? { ...style, border: `1px solid ${tone}80` } : style;
  const common = { readOnly, placeholder, 'aria-invalid': result?.state === 'invalid' || undefined };
  const commit = (v: FieldValue) => onCommit?.(v);

  let control;
  switch (def.kind) {
    case 'textarea':
      control = <textarea {...common} rows={3} value={text} onChange={e => onChange(e.target.value)} onBlur={e => commit(e.target.value)} style={{ ...framed, resize: 'vertical', fontFamily: 'inherit' }} />;
      break;
    case 'number':
      control = <input {...common} type="number" value={text} onChange={e => onChange(e.target.value)} onBlur={e => commit(e.target.value)} style={framed} />;
      break;
    case 'date':
      control = <input {...common} type="date" value={text.split('T')[0]} onChange={e => { onChange(e.target.value); commit(e.target.value); }} style={framed} />;
      break;
    case 'datetime':
      control = <input {...common} type="datetime-local" value={text} onChange={e => { onChange(e.target.value); commit(e.target.value); }} style={framed} />;
      break;
    case 'select':
      control = (
        <select value={text} disabled={readOnly} onChange={e => { onChange(e.target.value); commit(e.target.value); }} style={framed}>
          <option value="" />
          {(def.options || []).map((o) => <option key={o.id} value={o.id}>{o.labelKey ? tr(o.labelKey) : o.id}</option>)}
        </select>
      );
      break;
    case 'multiselect': {
      const chosen = Array.isArray(value) ? value : [];
      control = (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {(def.options || []).map((o) => {
            const on = chosen.includes(o.id);
            return (
              <button key={o.id} type="button" disabled={readOnly}
                onClick={() => { const next = on ? chosen.filter(x => x !== o.id) : [...chosen, o.id]; onChange(next); commit(next); }}
                style={{ padding: '4px 10px', fontSize: 10, fontWeight: 600, borderRadius: 6, cursor: readOnly ? 'default' : 'pointer', background: on ? t.accent + '20' : t.surfaceAlt, color: on ? t.accent : t.textSecondary, border: `1px solid ${on ? t.accent + '60' : t.border}` }}>
                {o.labelKey ? tr(o.labelKey) : o.id}
              </button>
            );
          })}
        </div>
      );
      break;
    }
    case 'bool':
      control = <input type="checkbox" disabled={readOnly} checked={value === true || value === 'true'} onChange={e => { onChange(e.target.checked); commit(e.target.checked); }} />;
      break;
    case 'entityRef':
      control = (
        <select value={text} disabled={readOnly} onChange={e => { onChange(e.target.value); commit(e.target.value); }} style={framed}>
          <option value="" />
          {entities.filter((e) => e.id !== selfId).map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
        </select>
      );
      break;
    default: // text, url, email, phone, country, coords, money
      control = <input {...common} value={text} onChange={e => onChange(e.target.value)} onBlur={e => commit(e.target.value)} style={framed} />;
  }

  return (
    <div>
      {control}
      {badge && (
        <div data-field-state={result.state} style={{ fontSize: 10, marginTop: 3, color: tone, display: 'flex', gap: 5, alignItems: 'baseline' }}>
          <span aria-hidden="true">{badge.glyph}</span>
          {result.errorKey && <span>{tr(result.errorKey)}</span>}
        </div>
      )}
    </div>
  );
}
