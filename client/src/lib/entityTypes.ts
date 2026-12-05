/**
 * Types of the entity-field engine (docs/entity-field-schema.md): the schema
 * data (entityFieldDefs.ts), its resolution (entityFields.ts) and the checks
 * (entityValidators.ts).
 */

/** A normalizer / validator reference: its name, or `{ name, ...params }`. */
export type Spec = string | { name: string; [param: string]: unknown };

/** What a field input hands back: text, a checkbox, or the chosen options. */
export type FieldValue = string | boolean | string[];

export type FieldKind =
  | 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'select' | 'multiselect' | 'bool'
  | 'url' | 'email' | 'phone' | 'country' | 'coords' | 'money' | 'entityRef';

export interface FieldOption {
  id: string;
  labelKey?: string;
}

/** `showIf`: the field only applies when another one holds a given value. */
export interface FieldCondition {
  key: string;
  in?: unknown[];
  eq?: unknown;
}

export interface FieldDef {
  key: string;
  kind: FieldKind;
  labelKey: string;
  /** Where the value lives: `metadata.props[key]` (default) or `metadata[key]`. */
  storage?: 'metadata' | 'props';
  placeholder?: string;
  placeholderKey?: string;
  action?: string;
  half?: boolean;
  required?: boolean;
  identifier?: boolean;
  match?: string;
  sensitive?: boolean;
  /** How the export masks a sensitive value (e.g. `last4`). */
  redact?: string;
  normalize?: Spec | Spec[];
  validate?: Spec | Spec[];
  options?: FieldOption[];
  showIf?: FieldCondition;
}

/** A cross-field rule (`check`: `before` or `hashLength`). */
export interface FieldRule {
  id: string;
  fields: string[];
  check: string;
}

export interface SchemaEntry {
  fields?: FieldDef[];
  hide?: string[];
  rules?: FieldRule[];
  sectionKey?: string;
  sectionIcon?: string;
}

export type SchemaValue = FieldDef[] | SchemaEntry;

export interface FieldSchema {
  categories: Record<string, SchemaValue>;
  subtypes: Record<string, SchemaValue>;
}

/** Outcome of checking one field. */
export interface FieldResult {
  state: 'valid' | 'invalid' | 'warning' | 'empty' | 'unchecked';
  value: string;
  errorKey?: string;
  overridden?: boolean;
}

/** Entity values keyed by field key. */
export type Props = Record<string, unknown>;

/** `metadata.custom_rows`: free key/value rows (docs/entity-field-schema.md, "custom"). */
export interface CustomRow {
  id: string;
  key: string;
  value: string;
  sensitive: boolean;
}

/** Entity metadata as the field engine reads and writes it. */
/** A file attached to an entity (an uploaded image or document). */
export interface FileEntry { url: string; name: string; ext?: string; size?: number; kind?: string }

/** One line of an entity's own edit history. */
export interface HistoryEntry { date?: string; action: string; user?: string; [key: string]: unknown }

export interface EntityMeta {
  files?: FileEntry[];
  /** Set by the flag-tracker plugin. */
  isFlag?: boolean;
  flag?: string | null;
  flagSourceKey?: string | null;
  _history?: HistoryEntry[];
  reliability?: string;
  credibility?: string;
  time?: string;
  address?: string;
  date?: string;
  photo?: string;
  status?: string;
  tags?: string[];
  aliases?: string[];
  lat?: string;
  lng?: string;
  props?: Props;
  props_raw?: Record<string, string>;
  props_overrides?: Record<string, boolean>;
  custom_rows?: unknown;
  [key: string]: unknown;
}
