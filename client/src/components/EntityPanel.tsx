import React, { useState, useMemo, useEffect, useCallback, type ReactNode, type CSSProperties } from 'react';
import type { Palette } from '../lib/theme.tsx';
import { buildPluginContext } from '../plugins/core/context.ts';
import { PluginErrorBoundary } from '../plugins/core/ErrorBoundary.tsx';
import { getLocale, traduire, useT } from '../i18n';
import { libellePlugin } from '../lib/constantesTraduites.ts';
import { safeUrl } from '../lib/safeUrl.ts';
import { getFields, getSection, writeFieldValue, followIdentifier, readFieldValue, readCustomRows, writeCustomRows, newCustomRow, collectValues, checkEntityProps, needsReview } from '../lib/entityFields.ts';
import EntityFieldInput from './EntityFieldInput.tsx';
import { findRelated } from '../lib/entityIndex.ts';
import { errMessage } from '../lib/errors.ts';
import type { CatalogItem, CATEGORIES as CATEGORIES_T, LINK_TYPES as LINK_TYPES_T, I as Icons_T, getStrengthFromConfidence as strength_T } from '../lib/constants.tsx';
import type { createPluginEngine } from '../plugins/core/engine.ts';
import type { useCollaboration } from '../legacy/useCollaboration.ts';
import type { Entity, Link, Sticker, Postit } from '../lib/graphTypes.ts';
import type { EntityMeta, FieldDef, FieldValue, FileEntry, CustomRow } from '../lib/entityTypes.ts';

interface UploadResult { url: string; filename?: string; ext?: string; size?: number; kind?: string }

/** The handlers and data the board hands to the side panel. */
export interface EntityPanelProps {
  caseId: string | null;
  userName?: string;
  collab: ReturnType<typeof useCollaboration>;
  stickers: Sticker[];
  postits: Postit[];
  setSelectedId: (id: string | null) => void;
  open: boolean;
  entity: Entity | null | undefined;
  link: Link | null | undefined;
  t: Palette;
  selectedId: string | null;
  selectedLinkId: string | null;
  onClose: () => void;
  onCloseLink: () => void;
  updateEntity: (id: string, patch: Partial<Entity> | ((e: Entity) => Partial<Entity>)) => void;
  deleteEntity: (id: string) => void;
  duplicateEntity: (id: string) => void;
  updateLink: (id: string, patch: Partial<Link>) => void;
  deleteLink: (id: string) => void;
  links: Link[];
  entities: Entity[];
  linkCount: Record<string, number>;
  setLinkingFrom: (id: string | null) => void;
  setHoldActive: (on: boolean) => void;
  logAction: (action: string) => void;
  genId: () => string;
  addEntity?: (subItemId: string, x?: number, y?: number) => Entity | undefined;
  addLink?: (from: string, to: string) => Link | undefined;
  CATEGORIES: typeof CATEGORIES_T;
  ALL_ITEMS: Record<string, CatalogItem>;
  LINK_TYPES: typeof LINK_TYPES_T;
  Icons: typeof Icons_T;
  isViewer: boolean;
  normalizeAddress: (address: string) => string;
  getStrengthFromConfidence: typeof strength_T;
  pluginEngine: ReturnType<typeof createPluginEngine>;
}

type EntityViewProps = Omit<EntityPanelProps, 'open' | 'entity' | 'link' | 'selectedId' | 'selectedLinkId' | 'onClose' | 'onCloseLink'> & {
  entity: Entity;
  selectedId: string;
  onAttachProof?: (entityId: string | null, entity: Entity) => void;
};

/** Extensions / MIME acceptés côté file picker (alignés sur le serveur). */
const ACCEPT_IMAGES = 'image/png,image/jpeg,image/gif,image/webp';
const ACCEPT_FILES = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.csv,.json,.odt,.ods,.odp,image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/csv,application/json,application/vnd.oasis.opendocument.text,application/vnd.oasis.opendocument.spreadsheet,application/vnd.oasis.opendocument.presentation';

/**
 * Envoie un data-URI à /api/upload (images + documents allowlistés serveur).
 * @returns {Promise<{url:string,ext:string,kind:string,size:number,filename:string}>}
 */
async function uploadDataUri(data: string, caseId: string | null, filename: string): Promise<UploadResult> {
  const res = await fetch('/api/upload', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data, caseId, filename }),
  });
  const json = await res.json();
  if (!json.url) {
    throw Object.assign(new Error(json.error || 'Upload failed'), { code: json.code });
  }
  return json;
}

function readFileAsDataUri(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error('FileReader failed'));
    r.readAsDataURL(file);
  });
}

/**
 * EntityPanel - Right panel for entity and link editing.
 * Extracted from OSINTMapper monolith + enriched with OSINT fields.
 */

// ═══ CONSTANTS ═══
// Libellés et descriptions dans le dictionnaire (`otan.fiab.<id>`, `otan.cred.<id>`) :
// la cotation est une échelle normalisée, ses identifiants ne bougent pas.
const RELIABILITY = [
  { id: 'A', color: '#10b981' },
  { id: 'B', color: '#3b82f6' },
  { id: 'C', color: '#06b6d4' },
  { id: 'D', color: '#f59e0b' },
  { id: 'E', color: '#ef4444' },
  { id: 'F', color: '#64748b' },
];

const CREDIBILITY = [
  { id: '1', color: '#10b981' },
  { id: '2', color: '#3b82f6' },
  { id: '3', color: '#06b6d4' },
  { id: '4', color: '#f59e0b' },
  { id: '5', color: '#ef4444' },
  { id: '6', color: '#64748b' },
];

// Libellé dans le dictionnaire (`statut.<id>`) : le monolithe et ce panneau
// affichaient le même statut depuis deux listes distinctes.
const STATUSES = [
  { id: 'unverified', icon: '❓', color: '#f59e0b' },
  { id: 'confirmed', icon: '✅', color: '#10b981' },
  { id: 'denied', icon: '❌', color: '#ef4444' },
  { id: 'archived', icon: '📦', color: '#64748b' },
];

const COLORS = ['#6366f1', '#8b5cf6', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#f97316', '#eab308', '#64748b'];

// ═══ HELPERS ═══
function Fl({ label, t, children }: { label: ReactNode; t: Palette; children?: ReactNode }) {
  return <div><div style={{ fontSize: 11, fontWeight: 700, color: t.textMuted, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.03em' }}>{label}</div>{children}</div>;
}

/**
 * Groupe de champs du panneau d'entité.
 *
 * Tout est visible en permanence : le regroupement sert de repère de lecture,
 * pas de mécanisme de masquage. L'intitulé est volontairement discret - plus
 * clair que les libellés de champs - pour structurer sans capter l'œil.
 *
 * (Une version repliable a été essayée : elle obligeait à un clic pour saisir
 * une donnée, ce qui coûte plus cher que le défilement qu'elle économisait.)
 */
function Section({ title, icon, t, children }: { title: ReactNode; icon?: ReactNode; t: Palette; children?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 7,
        fontSize: 10, fontWeight: 700, color: t.textMuted, opacity: 0.75,
        textTransform: 'uppercase', letterSpacing: '.07em',
        paddingTop: 4,
      }}>
        <span style={{ fontSize: 11, opacity: 0.9 }}>{icon}</span>
        <span>{title}</span>
        <span style={{ flex: 1, height: 1, background: t.border, marginLeft: 2 }} />
      </div>
      {children}
    </div>
  );
}

/**
 * Curseur de confiance d'un lien.
 *
 * Les pseudo-éléments d'un `input[type=range]` (::-webkit-slider-thumb,
 * ::-moz-range-thumb) ne sont pas atteignables en style inline : il faut une
 * feuille, d'où le <style> local. `accentColor` seul ne permettait ni de
 * dimensionner la poignée ni de peindre la piste.
 *
 * La piste porte les paliers de LINK_STRENGTHS (rouge < 30 ≤ ambre < 70 ≤ vert) :
 * les seuils qui font basculer la couleur du lien deviennent visibles, au lieu
 * de se deviner en déplaçant le curseur. Ils doivent rester alignés sur
 * `getStrengthFromConfidence`, sinon la poignée annonce une couleur que le
 * graphe ne trace pas.
 */
function ConfidenceSlider({ t, color, value, disabled, onChange }: { t: Palette; color: string; value: number; disabled?: boolean; onChange: (v: number) => void }) {
  // Composant distinct : sa propre traduction, comme EntityView.
  const tr = useT();
  const css = `
.om-conf { -webkit-appearance:none; appearance:none; width:100%; height:22px; background:transparent; cursor:pointer; margin:2px 0; }
.om-conf:disabled { cursor:default; opacity:.45; }
.om-conf:focus { outline:none; }

.om-conf::-webkit-slider-runnable-track {
  height:6px; border-radius:99px; border:1px solid ${t.border};
  background:linear-gradient(to right, ${t.danger} 0 30%, ${t.warning} 30% 70%, ${t.success} 70% 100%);
}
.om-conf::-webkit-slider-thumb {
  -webkit-appearance:none; appearance:none;
  width:16px; height:16px; border-radius:50%; margin-top:-6px;
  background:var(--c); border:2px solid ${t.surface};
  box-shadow:0 0 0 1px var(--c), 0 2px 6px ${t.shadow};
  transition:transform .12s ease;
}
.om-conf:not(:disabled):hover::-webkit-slider-thumb { transform:scale(1.12); }
.om-conf:not(:disabled):active::-webkit-slider-thumb { transform:scale(1.22); }
.om-conf:focus-visible::-webkit-slider-thumb { box-shadow:0 0 0 1px var(--c), 0 0 0 4px ${t.accent}55; }

.om-conf::-moz-range-track {
  height:6px; border-radius:99px; border:1px solid ${t.border};
  background:linear-gradient(to right, ${t.danger} 0 30%, ${t.warning} 30% 70%, ${t.success} 70% 100%);
}
.om-conf::-moz-range-thumb {
  width:14px; height:14px; border-radius:50%;
  background:var(--c); border:2px solid ${t.surface};
  box-shadow:0 0 0 1px var(--c), 0 2px 6px ${t.shadow};
  transition:transform .12s ease;
}
.om-conf:not(:disabled):hover::-moz-range-thumb { transform:scale(1.12); }
.om-conf:not(:disabled):active::-moz-range-thumb { transform:scale(1.22); }
.om-conf:focus-visible::-moz-range-thumb { box-shadow:0 0 0 1px var(--c), 0 0 0 4px ${t.accent}55; }
`;
  return (
    <div>
      <style>{css}</style>
      <input
        type="range" min={0} max={100} step={1} className="om-conf"
        value={value} disabled={disabled}
        onChange={e => onChange(parseInt(e.target.value, 10))}
        style={{ '--c': color } as CSSProperties}
      />
      {/* Repères des seuils : la couleur du lien bascule exactement là. */}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9, color: t.textMuted, marginTop: -2, letterSpacing: '.02em' }}>
        <span>0 · {tr('panneau.nonQualifie')}</span><span>30</span><span>70</span><span>{tr('panneau.confiance')} · 100</span>
      </div>
    </div>
  );
}

function inp(t: Palette) { return { width: '100%', padding: '8px 10px', background: t.bg, color: t.text, border: `1px solid ${t.border}`, borderRadius: 6, fontSize: 12, outline: 'none' }; }
function sBtn(t: Palette) { return { background: 'none', border: 'none', color: t.textMuted, cursor: 'pointer', padding: 4 }; }

function fmtDate(d?: string | number | Date | null): string {
  if (!d) return '';
  try { return new Date(d).toLocaleString(getLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  catch { return String(d); }
}

/** Tag chip with remove button */
function Tag({ label, color, onRemove, t }: { label: ReactNode; color?: string; onRemove?: (() => void) | null; t: Palette }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', background: (color || t.accent) + '20', border: `1px solid ${(color || t.accent)}40`, borderRadius: 6, fontSize: 10, fontWeight: 600, color: color || t.accent }}>
      {label}
      {onRemove && <button onClick={onRemove} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, fontSize: 10, lineHeight: 1 }}>✕</button>}
    </span>
  );
}

// ═══ ENTITY PANEL ═══
function EntityView({ entity, t, updateEntity, deleteEntity, duplicateEntity, links, entities, deleteLink,
  caseId, userName, collab, stickers, postits, setSelectedId, addEntity, addLink, updateLink, setLinkingFrom, setHoldActive, selectedId, logAction, genId, CATEGORIES, ALL_ITEMS, LINK_TYPES, linkCount, Icons, isViewer, normalizeAddress, onAttachProof, pluginEngine }: EntityViewProps) {
  // `EntityView` est un composant À PART de `EntityPanel` : il lui faut sa
  // propre traduction, la déclarer dans l'autre ne la porte pas ici.
  const tr = useT();
  const [activeTab, setActiveTab] = useState('info');
  const [showHistory, setShowHistory] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [aliasInput, setAliasInput] = useState('');

  const info = ALL_ITEMS[entity.subtype] || { label: entity.label, desc: '', color: entity.color };
  const cat = CATEGORIES.find((c) => c.id === entity.type);
  const meta: EntityMeta = entity.metadata || {};
  const entityLinks = links.filter((l) => l.from === selectedId || l.to === selectedId);

  // Champs propres au type (voir docs/entity-field-schema.md). Le résultat de
  // validation est dérivé à chaque rendu, jamais stocké : il ne peut pas vieillir.
  const specificFields = getFields(entity.subtype);
  const section = getSection(entity.subtype);
  const fieldValues = collectValues(entity.subtype, meta);
  const fieldResults = checkEntityProps(entity.subtype, fieldValues);
  const toReview = needsReview(fieldResults);
  // Même valeur ailleurs dans le dossier : doublon probable ou même objet vu sous un autre rôle.
  const related = useMemo(() => findRelated(entity, entities, links), [entity, entities, links]);
  const changeField = (def: FieldDef, value: FieldValue, commit = false) => {
    if (commit) {
      const next = writeFieldValue(meta, def, value, { commit: true });
      if (JSON.stringify(next) === JSON.stringify(meta)) return;
    }
    updateEntity(selectedId, (e) => {
      const before = readFieldValue(e.metadata || {}, def);
      const metadata = writeFieldValue(e.metadata || {}, def, value, { commit });
      const label = followIdentifier(e, def, before, readFieldValue(metadata, def));
      return label == null ? { metadata } : { metadata, label };
    });
  };
  // Champs libres : lignes clé/valeur ajoutées à la main, sur n'importe quel type.
  const customRows = readCustomRows(meta);
  const editRows = (fn: (rows: CustomRow[]) => CustomRow[]) => updateEntity(selectedId, (e) => ({ metadata: writeCustomRows(e.metadata || {}, fn(readCustomRows(e.metadata))) }));
  const addCustomRow = () => editRows((rows) => [...rows, newCustomRow('r' + Date.now().toString(36) + rows.length)]);
  const patchCustomRow = (id: string, patch: { key?: string; value?: string; sensitive?: boolean; }) => editRows((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const removeCustomRow = (id: string) => editRows((rows) => rows.filter((r) => r.id !== id));
  const geocode = async () => {
    const query = meta.address || entity.description || '';
    if (query.length < 5) { alert(tr('panneau.adresseCourte')); return; }
    try {
      const r = await fetch(`/api/geocode?q=${encodeURIComponent(normalizeAddress(query))}`);
      const d = await r.json();
      if (d[0]) upMeta({ lat: d[0].lat, lng: d[0].lon });
      else alert(tr('panneau.adresseIntrouvable'));
    } catch (err) { alert(tr('panneau.erreur', { message: errMessage(err) })); }
  };
  const renderField = (def: FieldDef) => (
    <Fl key={def.key} label={tr(def.labelKey)} t={t}>
      <EntityFieldInput def={def} value={fieldValues[def.key]} result={fieldResults[def.key]} t={t} tr={tr}
        readOnly={isViewer} entities={entities} selfId={selectedId}
        onChange={(v) => changeField(def, v)} onCommit={(v) => changeField(def, v, true)} />
      {def.action === 'geocode' && !isViewer && (
        <button onClick={geocode} style={{ marginTop: 8, width: '100%', padding: '8px 12px', background: '#10b98120', border: '1px solid #10b98140', borderRadius: 8, color: '#10b981', cursor: 'pointer', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>📍 {tr('panneau.geolocaliser')}</button>
      )}
    </Fl>
  );
  // Deux champs `half` consécutifs partagent une ligne (latitude / longitude).
  const specificRows: FieldDef[][] = [];
  for (const def of specificFields) {
    const last = specificRows[specificRows.length - 1];
    if (def.half && last && last.length === 1 && last[0].half) last.push(def);
    else specificRows.push([def]);
  }

  // Toujours partir de l'entité courante (etat frais) pour ne pas écraser
  // d'autres champs metadata entre deux updates asynchrones.
  const upMeta = (patch: Partial<EntityMeta>) => updateEntity(selectedId, (e) => ({
    metadata: { ...(e.metadata || {}), ...patch },
  }));

  const toFileEntry = (json: UploadResult, originalName: string) => ({
    url: json.url,
    name: json.filename || originalName || json.url,
    ext: json.ext,
    size: json.size,
    kind: json.kind,
  });

  const isImageEntry = (f: FileEntry) => f && (f.kind === 'image' || /^(png|jpe?g|gif|webp)$/i.test(f.ext || '') || /\.(png|jpe?g|gif|webp)(\?|$)/i.test(f.url || ''));

  /**
   * Ajoute des images à la galerie (metadata.files) SANS écraser les existantes.
   * Si une photo d'avatar existe déjà, elle est conservée et aussi listée dans files.
   * metadata.photo (avatar graphe) n'est définie que si elle était vide.
   */
  const addEntityImages = useCallback((entries: FileEntry[]) => {
    if (!entries?.length) return;
    updateEntity(selectedId, (e) => {
      const m: EntityMeta = e.metadata || {};
      let files = Array.isArray(m.files) ? [...m.files] : [];
      const urls = new Set(files.map((f) => f.url).filter(Boolean));

      // Garder l'ancienne photo dans la galerie si elle n'y est pas encore.
      if (m.photo && !urls.has(m.photo)) {
        const name = String(m.photo).split('/').pop() || 'photo';
        const ext = (name.split('.').pop() || 'png').toLowerCase();
        files.unshift({ url: m.photo, name, ext, kind: 'image' });
        urls.add(m.photo);
      }

      for (const entry of entries) {
        if (!entry?.url || urls.has(entry.url)) continue;
        files.push({ ...entry, kind: entry.kind || 'image' });
        urls.add(entry.url);
      }

      // Avatar graphe : première image, jamais remplacée automatiquement.
      const photo = m.photo || entries[0]?.url || '';
      return { metadata: { ...m, photo, files } };
    });
  }, [selectedId, updateEntity]);

  /** Ajoute des pièces jointes (docs + images) — n'écrase jamais photo ni fichiers existants. */
  const appendAttachedFiles = useCallback((entries: FileEntry[]) => {
    if (!entries?.length) return;
    updateEntity(selectedId, (e) => {
      const m: EntityMeta = e.metadata || {};
      let files = Array.isArray(m.files) ? [...m.files] : [];
      const urls = new Set(files.map((f) => f.url).filter(Boolean));
      if (m.photo && !urls.has(m.photo)) {
        const name = String(m.photo).split('/').pop() || 'photo';
        files.unshift({ url: m.photo, name, ext: (name.split('.').pop() || '').toLowerCase(), kind: 'image' });
        urls.add(m.photo);
      }
      for (const entry of entries) {
        if (!entry?.url || urls.has(entry.url)) continue;
        files.push(entry);
        urls.add(entry.url);
      }
      const patch: Partial<Entity> = { metadata: { ...m, files } };
      if ((e.type === 'document' || e.subtype === 'doc_other' || e.subtype === 'document') && !e.description) {
        patch.description = entries[0].url;
      }
      return patch;
    });
  }, [selectedId, updateEntity]);

  const uploadMany = useCallback(async (fileList: ArrayLike<File> | null | undefined, { asImages = false, maxBytes = Infinity }: { asImages?: boolean; maxBytes?: number } = {}) => {
    const list = Array.from(fileList || []).filter(Boolean);
    if (!list.length) return;
    const entries: FileEntry[] = [];
    for (const f of list) {
      if (f.size > maxBytes) {
        alert(asImages ? tr('panneau.imageTropLourde') : tr('panneau.fichierTropLourd'));
        continue;
      }
      try {
        const data = await readFileAsDataUri(f);
        const json = await uploadDataUri(data, caseId, f.name);
        entries.push(toFileEntry(json, f.name));
      } catch (err) {
        alert(tr('panneau.erreur', { message: errMessage(err) }));
      }
    }
    if (!entries.length) return;
    if (asImages) addEntityImages(entries);
    else appendAttachedFiles(entries);
  }, [caseId, tr, addEntityImages, appendAttachedFiles]);

  // Galerie : photo avatar + toutes les images dans files (dédupliquées).
  const imageGallery = useMemo(() => {
    const out: { url: string; name: string }[] = [];
    const seen = new Set<string>();
    const push = (url: string | undefined, name: string) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      out.push({ url, name: name || url.split('/').pop() || 'image' });
    };
    if (meta.photo) push(meta.photo, 'avatar');
    for (const f of (Array.isArray(meta.files) ? meta.files : [])) {
      if (isImageEntry(f)) push(f.url, f.name);
    }
    return out;
  }, [meta.photo, meta.files]);

  // Ctrl+V : ajoute la capture à la galerie, sans écraser les images déjà là.
  useEffect(() => {
    if (isViewer || !selectedId || !caseId) return undefined;
    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
      const items = e.clipboardData?.items;
      if (!items?.length) return;
      let imageFile: File | null = null;
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          if (item.type === 'image/svg+xml') continue;
          imageFile = item.getAsFile();
          if (imageFile) break;
        }
      }
      if (!imageFile) return;
      e.preventDefault();
      try {
        if (imageFile.size > 10 * 1024 * 1024) {
          alert(tr('panneau.imageTropLourde'));
          return;
        }
        const data = await readFileAsDataUri(imageFile);
        const json = await uploadDataUri(data, caseId, imageFile.name || 'clipboard.png');
        addEntityImages([toFileEntry(json, imageFile.name || 'clipboard.png')]);
        logAction?.(tr('panneau.imageCollee'));
      } catch (err) {
        alert(tr('panneau.erreur', { message: errMessage(err) }));
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isViewer, selectedId, caseId, addEntityImages, tr, logAction]);

  // Plugin tabs (entity-tab hook)
  const pluginTabs = useMemo(() => {
    if (!pluginEngine) return [];
    return pluginEngine.getByHook('entity-tab').map((pl) => ({
      id: `plugin_${pl.id}`,
      pluginId: pl.id,
      label: libellePlugin(pl, 'entity-tab'),
      icon: pl.hookConfig.icon || pl.manifest.icon,
      Panel: pl.components.Panel,
      settings: pl.settings,
    }));
    // `tr` change d'identité au changement de langue : sans lui, les onglets
    // resteraient dans la langue précédente.
  }, [pluginEngine, tr]);

  const tabs = [
    { id: 'info', label: 'Infos', icon: '📋' },
    { id: 'links', label: `Liens (${linkCount[selectedId] || 0})`, icon: '🔗' },
    { id: 'notes', label: 'Notes', icon: '📝' },
    ...pluginTabs,
  ];

  return <>
    {/* Header */}
    <div style={{ padding: '12px 16px', borderBottom: `1px solid ${t.border}`, display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ width: 36, height: 36, borderRadius: 10, background: info.color + '18', border: `1px solid ${info.color}30`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ width: 12, height: 12, borderRadius: 6, background: info.color }} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entity.label}</div>
        <div style={{ fontSize: 11, color: t.textMuted }}>{cat?.icon} {cat?.label} · {info.label}</div>
      </div>
      {toReview && <span title={tr("panneau.aVerifierAide")} style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 6, background: t.warning + "20", color: t.warning, whiteSpace: "nowrap" }}>⚠ {tr("panneau.aVerifier")}</span>}
      {/* Status badge */}
      {(() => { const s = STATUSES.find(s => s.id === (meta.status || 'unverified')); return s ? <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 6, background: s.color + '20', color: s.color, whiteSpace: 'nowrap' }}>{s.icon} {tr('statut.' + s.id)}</span> : null; })()}
    </div>

    {/* Tabs */}
    <div style={{ display: 'flex', borderBottom: `1px solid ${t.border}`, padding: '0 16px' }}>
      {tabs.map(tb => (
        <button key={tb.id} onClick={() => setActiveTab(tb.id)} style={{
          padding: '8px 14px', fontSize: 11, fontWeight: 600, background: 'none', border: 'none',
          borderBottom: activeTab === tb.id ? `2px solid ${t.accent}` : '2px solid transparent',
          color: activeTab === tb.id ? t.accent : t.textSecondary, cursor: 'pointer',
        }}>{tb.icon} {tb.label}</button>
      ))}
    </div>

    {/* Content */}
    <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>

      {activeTab === 'info' && <>
                {/* Champs groupés par nature. Les intitulés sont de simples repères de
            lecture : tout reste visible, rien ne se replie. */}
        <Section t={t} title={tr('panneau.section.identite')} icon="🪪">
          <Fl label={tr('panneau.champ.nom')} t={t}><input value={entity.label} onChange={e => updateEntity(selectedId, { label: e.target.value })} style={inp(t)} readOnly={isViewer} /></Fl>
          <Fl label={tr('panneau.champ.sousType')} t={t}><select value={entity.subtype} disabled={isViewer} onChange={e => { const ni = ALL_ITEMS[e.target.value]; if (ni) updateEntity(selectedId, { subtype: e.target.value, type: ni.category, color: ni.color }); }} style={inp(t)}>{cat?.items.map((it) => <option key={it.id} value={it.id}>{it.label}</option>)}</select></Fl>
          <Fl label={tr('panneau.champ.description')} t={t}><textarea value={entity.description} onChange={e => updateEntity(selectedId, { description: e.target.value })} rows={2} placeholder={tr('panneau.ph.description')} readOnly={isViewer} style={{ ...inp(t), resize: 'vertical', fontFamily: 'inherit' }} /></Fl>

          {/* Tags */}
          <Fl label={tr('panneau.champ.tags')} t={t}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: (meta.tags?.length) ? 6 : 0 }}>
              {(meta.tags || []).map((tag, i) => <Tag key={i} label={tag} t={t} onRemove={isViewer ? null : () => upMeta({ tags: (meta.tags || []).filter((_, j) => j !== i) })} />)}
            </div>
            {!isViewer && <input value={tagInput} onChange={e => setTagInput(e.target.value)} placeholder={tr('panneau.ph.ajouterTag')} style={{ ...inp(t), fontSize: 11 }}
              onKeyDown={e => { if (e.key === 'Enter' && tagInput.trim()) { upMeta({ tags: [...(meta.tags || []), tagInput.trim()] }); setTagInput(''); } }} />}
          </Fl>

          {/* Aliases */}
          <Fl label={tr('panneau.champ.alias')} t={t}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: (meta.aliases?.length) ? 6 : 0 }}>
              {(meta.aliases || []).map((a, i) => <Tag key={i} label={a} color="#a855f7" t={t} onRemove={isViewer ? null : () => upMeta({ aliases: (meta.aliases || []).filter((_, j) => j !== i) })} />)}
            </div>
            {!isViewer && <input value={aliasInput} onChange={e => setAliasInput(e.target.value)} placeholder={tr('panneau.ph.ajouterAlias')} style={{ ...inp(t), fontSize: 11 }}
              onKeyDown={e => { if (e.key === 'Enter' && aliasInput.trim()) { upMeta({ aliases: [...(meta.aliases || []), aliasInput.trim()] }); setAliasInput(''); } }} />}
          </Fl>

        </Section>
        {(customRows.length > 0 || !isViewer) && (
          <Section t={t} title={tr('panneau.section.libres')} icon="🗒️">
            {customRows.map((r) => (
              <div key={r.id} data-custom-row style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input value={r.key} readOnly={isViewer} placeholder={tr('panneau.libre.cle')} aria-label={tr('panneau.libre.cle')} onChange={e => patchCustomRow(r.id, { key: e.target.value })} style={{ ...inp(t), flex: '0 0 34%', minWidth: 0 }} />
                <input value={r.value} readOnly={isViewer} placeholder={tr('panneau.libre.valeur')} aria-label={tr('panneau.libre.valeur')} onChange={e => patchCustomRow(r.id, { value: e.target.value })} style={{ ...inp(t), flex: 1, minWidth: 0 }} />
                {!isViewer && <>
                  <button type="button" data-custom-sensitive aria-pressed={r.sensitive} title={tr('panneau.libre.sensible')} onClick={() => patchCustomRow(r.id, { sensitive: !r.sensitive })} style={{ background: r.sensitive ? t.warning + '30' : 'transparent', border: `1px solid ${r.sensitive ? t.warning : t.border}`, borderRadius: 6, cursor: 'pointer', padding: '4px 6px', fontSize: 12 }}>🔒</button>
                  <button type="button" data-custom-remove title={tr('panneau.libre.retirer')} aria-label={tr('panneau.libre.retirer')} onClick={() => removeCustomRow(r.id)} style={{ background: 'transparent', border: 'none', color: t.textMuted, cursor: 'pointer', fontSize: 14 }}>✕</button>
                </>}
              </div>
            ))}
            {!isViewer && <button type="button" data-custom-add onClick={addCustomRow} style={{ padding: '7px 12px', background: 'transparent', border: `1px dashed ${t.border}`, borderRadius: 8, color: t.textSecondary, cursor: 'pointer', fontSize: 12 }}>＋ {tr('panneau.libre.ajouter')}</button>}
          </Section>
        )}
        {specificFields.length > 0 && (
          <Section t={t} title={tr(section.titleKey)} icon={section.icon}>
            {specificRows.map(row => row.length === 1
              ? renderField(row[0])
              : <div key={row.map((d) => d.key).join()} style={{ display: "flex", gap: 8 }}>{row.map(renderField)}</div>)}
            {related.length > 0 && (
              <div data-related style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 8, background: t.surfaceAlt, border: `1px solid ${t.border}`, borderRadius: 8 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: t.textMuted, textTransform: 'uppercase', letterSpacing: '.04em' }}>{tr('panneau.valeursPartagees')}</div>
                {related.slice(0, 5).map(h => (
                  <div key={h.entity.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                    <span style={{ padding: '1px 6px', borderRadius: 5, fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap', background: (h.duplicate ? t.warning : t.accent) + '20', color: h.duplicate ? t.warning : t.accent }}>
                      {h.duplicate ? tr('panneau.doublon') : tr('panneau.memeValeur')}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }} title={h.entity.label}>{h.entity.label}</span>
                    <span style={{ fontSize: 9, color: t.textMuted, whiteSpace: 'nowrap' }}>{ALL_ITEMS[h.entity.subtype]?.label}</span>
                    <button type="button" onClick={() => setSelectedId(h.entity.id)} style={{ padding: '2px 6px', fontSize: 10, background: 'none', border: `1px solid ${t.border}`, borderRadius: 5, color: t.textSecondary, cursor: 'pointer' }}>{tr('panneau.voirEntite')}</button>
                    {h.linked
                      ? <span style={{ fontSize: 9, color: t.textMuted, whiteSpace: 'nowrap' }}>{tr('panneau.dejaLie')}</span>
                      : (!isViewer && addLink && <button type="button" onClick={() => addLink(selectedId, h.entity.id)} style={{ padding: '2px 6px', fontSize: 10, background: t.accent + '18', border: `1px solid ${t.accent}50`, borderRadius: 5, color: t.accent, cursor: 'pointer' }}>{tr('panneau.lierEntite')}</button>)}
                  </div>
                ))}
                {related.length > 5 && <div style={{ fontSize: 10, color: t.textMuted }}>+{related.length - 5}</div>}
              </div>
            )}
          </Section>
        )}
        <Section t={t} title={tr('panneau.section.classification')} icon="🔒">
          {/* Status */}
          <Fl label={tr('panneau.champ.statut')} t={t}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {STATUSES.map(s => (
                <button key={s.id} disabled={isViewer} onClick={() => upMeta({ status: s.id })} style={{
                  padding: '4px 10px', fontSize: 10, fontWeight: 600, borderRadius: 6, cursor: isViewer ? 'default' : 'pointer',
                  background: (meta.status || 'unverified') === s.id ? s.color + '20' : t.surfaceAlt,
                  color: (meta.status || 'unverified') === s.id ? s.color : t.textSecondary,
                  border: `1px solid ${(meta.status || 'unverified') === s.id ? s.color + '60' : t.border}`,
                }}>{s.icon} {tr('statut.' + s.id)}</button>
              ))}
            </div>
          </Fl>

          {/* Reliability - NATO/Admiralty dual scale */}
          <Fl label={tr('panneau.champ.otanSource')} t={t}>
            <div style={{ display: 'flex', gap: 3 }}>
              {RELIABILITY.map(r => (
                <button key={r.id} disabled={isViewer} onClick={() => upMeta({ reliability: r.id })} title={`${r.id} - ${tr('otan.fiab.' + r.id)}: ${tr('otan.fiab.' + r.id + '.desc')}`} style={{
                  flex: 1, padding: '6px 0', fontSize: 13, fontWeight: 800, borderRadius: 6, cursor: isViewer ? 'default' : 'pointer', textAlign: 'center',
                  background: (meta.reliability || 'F') === r.id ? r.color + '25' : t.surfaceAlt,
                  color: (meta.reliability || 'F') === r.id ? r.color : t.textMuted,
                  border: `1px solid ${(meta.reliability || 'F') === r.id ? r.color + '60' : t.border}`,
                }}>{r.id}</button>
              ))}
            </div>
            <div style={{ fontSize: 10, color: t.textMuted, marginTop: 3 }}>
              {meta.reliability || 'F'} - {tr('otan.fiab.' + (meta.reliability || 'F'))}
            </div>
          </Fl>

          <Fl label={tr('panneau.champ.otanInfo')} t={t}>
            <div style={{ display: 'flex', gap: 3 }}>
              {CREDIBILITY.map(r => (
                <button key={r.id} disabled={isViewer} onClick={() => upMeta({ credibility: r.id })} title={`${r.id} - ${tr('otan.cred.' + r.id)}: ${tr('otan.cred.' + r.id + '.desc')}`} style={{
                  flex: 1, padding: '6px 0', fontSize: 13, fontWeight: 800, borderRadius: 6, cursor: isViewer ? 'default' : 'pointer', textAlign: 'center',
                  background: (meta.credibility || '6') === r.id ? r.color + '25' : t.surfaceAlt,
                  color: (meta.credibility || '6') === r.id ? r.color : t.textMuted,
                  border: `1px solid ${(meta.credibility || '6') === r.id ? r.color + '60' : t.border}`,
                }}>{r.id}</button>
              ))}
            </div>
            <div style={{ fontSize: 10, color: t.textMuted, marginTop: 3 }}>
              {meta.credibility || '6'} - {tr('otan.cred.' + (meta.credibility || '6'))}
            </div>
            <div style={{ fontSize: 10, fontWeight: 700, color: t.accent, marginTop: 6, padding: '4px 8px', background: t.accent + '10', borderRadius: 6, textAlign: 'center' }}>
              {tr('panneau.cotation', { note: `${meta.reliability || 'F'}${meta.credibility || '6'}` })}
            </div>
          </Fl>

        </Section>
        <Section t={t} title={tr('panneau.section.temporel')} icon="📅">
          {/* Date + Time */}
          <div style={{ display: 'flex', gap: 8 }}>
            <Fl label={tr('panneau.champ.date')} t={t}><input type="date" value={meta.date?.split('T')[0] || meta.date || ''} readOnly={isViewer} onChange={e => { const time = meta.time || ''; const val = time ? e.target.value + 'T' + time : e.target.value; upMeta({ date: val }); }} style={inp(t)} /></Fl>
            <Fl label={tr('panneau.champ.heure')} t={t}><input type="time" value={meta.time || ''} readOnly={isViewer} onChange={e => { const date = meta.date?.split('T')[0] || meta.date || ''; const val = date && e.target.value ? date + 'T' + e.target.value : date; upMeta({ time: e.target.value, date: val }); }} style={inp(t)} /></Fl>
          </div>

        </Section>
        <Section t={t} title={tr('panneau.section.media')} icon="🖼️">
          {/* Galerie d'images : chaque upload s'ajoute, rien n'est écrasé */}
          <Fl label={tr('panneau.champ.photo')} t={t}>
            <input value={meta.photo?.startsWith('/api/') ? meta.photo : (meta.photo || '')} readOnly={isViewer} onChange={e => upMeta({ photo: e.target.value })} placeholder={tr('panneau.ph.url')} style={inp(t)} />
          </Fl>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
            {!isViewer && <button type="button" onClick={() => {
              const fi = document.createElement('input');
              fi.type = 'file';
              fi.accept = ACCEPT_IMAGES;
              fi.multiple = true;
              fi.onchange = async (e) => {
                await uploadMany((e.target as HTMLInputElement).files, { asImages: true, maxBytes: 10 * 1024 * 1024 });
              };
              fi.click();
            }} style={{ padding: '6px 12px', background: t.accent, color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>📷 {tr('panneau.importerImage')}</button>}
          </div>
          {imageGallery.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8, marginTop: 8 }}>
              {imageGallery.map((img) => {
                const isAvatar = meta.photo === img.url;
                return (
                  <div key={img.url} style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', border: `2px solid ${isAvatar ? t.accent : t.border}`, background: t.surfaceAlt }}>
                    <a href={safeUrl(img.url)} target="_blank" rel="noopener noreferrer">
                      <img src={img.url} alt={img.name} style={{ width: '100%', height: 88, objectFit: 'cover', display: 'block' }} onError={e => { (e.target as HTMLImageElement).style.opacity = '0.3'; }} />
                    </a>
                    {!isViewer && (
                      <div style={{ display: 'flex', gap: 2, padding: 4, background: t.surface }}>
                        {!isAvatar && (
                          <button type="button" title={tr('panneau.definirAvatar')} onClick={() => upMeta({ photo: img.url })} style={{ flex: 1, fontSize: 9, padding: '2px 4px', border: `1px solid ${t.border}`, borderRadius: 4, background: t.surfaceAlt, color: t.textSecondary, cursor: 'pointer' }}>★</button>
                        )}
                        {isAvatar && <span style={{ flex: 1, fontSize: 9, textAlign: 'center', color: t.accent, fontWeight: 700 }}>★</span>}
                        <button type="button" title={tr('panneau.supprimer')} onClick={() => updateEntity(selectedId, (e) => {
                          const m: EntityMeta = e.metadata || {};
                          const files = (Array.isArray(m.files) ? m.files : []).filter((f) => f.url !== img.url);
                          const photo = m.photo === img.url ? (files.find(isImageEntry)?.url || '') : m.photo;
                          return { metadata: { ...m, photo, files } };
                        })} style={{ fontSize: 9, padding: '2px 6px', border: 'none', borderRadius: 4, background: '#ef444420', color: '#ef4444', cursor: 'pointer' }}>✕</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {!isViewer && <div style={{ fontSize: 9, color: t.textMuted, marginTop: 4 }}>{tr('panneau.collerHint')}</div>}

          {/* Fichiers joints — multi-upload, preview par fichier */}
          <Fl label={tr('panneau.champ.fichiers')} t={t}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 6 }}>
              {(Array.isArray(meta.files) ? meta.files : []).map((f, idx) => {
                const isImg = isImageEntry(f);
                return (
                  <div key={(f.url || '') + idx} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px', background: t.surfaceAlt, borderRadius: 8, fontSize: 11 }}>
                    {isImg && f.url ? (
                      <a href={safeUrl(f.url)} target="_blank" rel="noopener noreferrer" style={{ flexShrink: 0 }}>
                        <img src={f.url} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6, border: `1px solid ${t.border}` }} onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                      </a>
                    ) : (
                      <div style={{ width: 48, height: 48, borderRadius: 6, background: t.surface, border: `1px solid ${t.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>📄</div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <a href={safeUrl(f.url)} target="_blank" rel="noopener noreferrer" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: t.accent, fontWeight: 600, textDecoration: 'none' }}>{f.name || f.url || '?'}</a>
                      <div style={{ fontSize: 9, color: t.textMuted, marginTop: 2 }}>
                        {(f.ext || '').toUpperCase()}{f.size ? ` · ${(f.size / 1024).toFixed(0)} Ko` : ''}
                      </div>
                    </div>
                    {!isViewer && <button type="button" onClick={() => updateEntity(selectedId, (e) => {
                      const m: EntityMeta = e.metadata || {};
                      const files = (Array.isArray(m.files) ? m.files : []).filter((_, i) => i !== idx);
                      const removed = (Array.isArray(m.files) ? m.files : [])[idx];
                      const photo = removed?.url && m.photo === removed.url
                        ? (files.find(isImageEntry)?.url || '')
                        : m.photo;
                      return { metadata: { ...m, photo, files } };
                    })} style={{ padding: '2px 6px', background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 11 }} title={tr('panneau.supprimer')}>✕</button>}
                  </div>
                );
              })}
            </div>
            {!isViewer && <button type="button" onClick={() => {
              const fi = document.createElement('input');
              fi.type = 'file';
              fi.accept = ACCEPT_FILES;
              fi.multiple = true;
              fi.onchange = async (e) => {
                await uploadMany((e.target as HTMLInputElement).files, { asImages: false, maxBytes: 25 * 1024 * 1024 });
              };
              fi.click();
            }} style={{ width: '100%', padding: '8px 12px', background: t.accent, color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>📎 {tr('panneau.importerFichier')}</button>}
            <div style={{ fontSize: 9, color: t.textMuted, marginTop: 4 }}>{tr('panneau.fichiersHint')}</div>
          </Fl>

          {/* Attachments - creates linked proof entities */}
          <Fl label={tr('panneau.champ.piecesJointes')} t={t}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 6 }}>
              {entityLinks.filter((l) => {
                const oid = l.from === selectedId ? l.to : l.from;
                const other = entities.find((e) => e.id === oid);
                return other?.subtype === 'document' || other?.subtype === 'evidence' || other?.subtype === 'photo';
              }).map((l) => {
                const oid = l.from === selectedId ? l.to : l.from;
                const other = entities.find((e) => e.id === oid);
                return (
                  <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', background: t.surfaceAlt, borderRadius: 6, fontSize: 11 }}>
                    <span>📎</span>
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: t.text, fontWeight: 600 }}>{other?.label || '?'}</span>
                    <span style={{ fontSize: 9, color: t.textMuted }}>{other?.subtype}</span>
                  </div>
                );
              })}
            </div>
            {!isViewer && onAttachProof && <button onClick={() => onAttachProof(selectedId, entity)} style={{ width: '100%', padding: '8px 12px', background: t.surfaceAlt, border: `1px dashed ${t.border}`, borderRadius: 6, color: t.textSecondary, cursor: 'pointer', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>📎 {tr('panneau.attacherPreuve')}</button>}
          </Fl>

        </Section>
        <Section t={t} title={tr('panneau.section.apparence')} icon="🎨">
          {/* Color */}
          <Fl label={tr('panneau.champ.couleur')} t={t}><div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{COLORS.map(c => <button key={c} disabled={isViewer} onClick={() => updateEntity(selectedId, { color: c })} style={{ width: 20, height: 20, borderRadius: 4, background: c, border: entity.color === c ? '2px solid #fff' : '2px solid transparent', cursor: isViewer ? 'default' : 'pointer' }} />)}</div></Fl>

          {/* History button */}
          <button onClick={() => setShowHistory(!showHistory)} style={{ padding: '6px 10px', background: t.surfaceAlt, border: `1px solid ${t.border}`, borderRadius: 6, color: t.textSecondary, cursor: 'pointer', fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            🕐 {showHistory ? 'Masquer l\'historique' : 'Afficher l\'historique'}
          </button>
          {showHistory && (
            <div style={{ background: t.surfaceAlt, borderRadius: 8, padding: 10, maxHeight: 180, overflowY: 'auto' }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: t.textMuted, marginBottom: 6 }}>{tr('panneau.historique')}</div>
              {(meta._history || []).length === 0
                ? <div style={{ fontSize: 11, color: t.textMuted, fontStyle: 'italic' }}>{tr('panneau.aucunHistorique')}</div>
                : (meta._history || []).slice().reverse().map((h, i) => (
                  <div key={i} style={{ padding: '4px 0', borderBottom: `1px solid ${t.border}`, fontSize: 10 }}>
                    <span style={{ color: t.textMuted }}>{fmtDate(h.date)}</span> - <span style={{ color: t.text }}>{h.action}</span>
                    {h.user && <span style={{ color: t.textMuted }}> · {h.user}</span>}
                  </div>
                ))
              }
            </div>
          )}
        </Section>
      </>}

      {activeTab === 'links' && <>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {entityLinks.map((l) => {
            const oid = l.from === selectedId ? l.to : l.from;
            const other = entities.find((e) => e.id === oid);
            const lt = LINK_TYPES.find((x) => x.id === l.type);
            return (
              <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', background: t.surfaceAlt, borderRadius: 8, fontSize: 12 }}>
                <div style={{ width: 8, height: 8, borderRadius: 4, background: lt?.color || t.accent, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{other?.label || '?'}</div>
                  <div style={{ fontSize: 10, color: lt?.color || t.textMuted }}>{lt?.label || l.type}{l.bidirectional ? ' ↔' : ' →'}</div>
                </div>
                {!isViewer && <button onClick={() => deleteLink(l.id)} style={{ background: 'none', border: 'none', color: t.danger, cursor: 'pointer', padding: 2 }}>{Icons.trash}</button>}
              </div>
            );
          })}
          {entityLinks.length === 0 && <div style={{ fontSize: 11, color: t.textMuted, padding: 8, textAlign: 'center' }}>{tr('panneau.aucunLien')}</div>}
        </div>
        {!isViewer && <button onClick={() => { setLinkingFrom(selectedId); setHoldActive(true); }} style={{ padding: '8px 12px', background: t.surfaceAlt, border: `1px dashed ${t.border}`, borderRadius: 6, color: t.textSecondary, cursor: 'pointer', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>{Icons.link} Créer un lien</button>}
      </>}

      {activeTab === 'notes' && <>
        <Fl label={tr('panneau.champ.notes')} t={t}><textarea value={entity.notes} onChange={e => updateEntity(selectedId, { notes: e.target.value })} rows={5} readOnly={isViewer} placeholder={tr('panneau.ph.notes')} style={{ ...inp(t), resize: 'vertical', fontFamily: 'inherit' }} /></Fl>
        <Fl label={`Commentaires (${entity.comments?.length || 0})`} t={t}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {(entity.comments || []).map((c, i) => (
              <div key={c.id || i} style={{ padding: '6px 8px', background: t.surfaceAlt, borderRadius: 6, fontSize: 11 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                  <span style={{ color: t.textMuted, fontSize: 10 }}>{c.date ? fmtDate(c.date) : '-'} · {c.author || tr('commun.vous')}</span>
                  {!isViewer && <button onClick={() => { const nc = [...(entity.comments || [])]; nc.splice(i, 1); updateEntity(selectedId, { comments: nc }); }} style={{ background: 'none', border: 'none', color: t.danger, cursor: 'pointer', fontSize: 10 }}>✕</button>}
                </div>
                <div style={{ color: t.text }}>{c.text}</div>
              </div>
            ))}
            {!isViewer && <input placeholder={tr('panneau.ph.ajouterCommentaire')} style={{ ...inp(t), fontSize: 11 }} onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLInputElement).value.trim()) { const nc = [...(entity.comments || []), { id: genId(), text: (e.target as HTMLInputElement).value.trim(), date: new Date().toISOString(), author: userName || tr('commun.vous') }]; updateEntity(selectedId, { comments: nc }); (e.target as HTMLInputElement).value = ''; logAction(tr('panneau.commentaireAjoute')); } }} />}
          </div>
        </Fl>
      </>}

      {/* Plugin tabs */}
      {pluginTabs.map((pt) => activeTab === pt.id && pt.Panel && (
        <PluginErrorBoundary key={pt.id} pluginId={pt.pluginId} pluginName={pt.label} theme={t}>
          {/* Même contexte qu'en plein écran : un plugin déclarant les deux
              hooks ne doit pas perdre la moitié de ses capacités ici. */}
          <pt.Panel {...buildPluginContext({
            mode: 'entity-tab', pluginId: pt.pluginId,
            entity, entities, links, stickers, postits,
            addEntity, updateEntity, deleteEntity,
            addLink, updateLink, deleteLink,
            selectedId, setSelectedId,
            theme: t,
            settings: pt.settings,
            updateSettings: (k: string, v: unknown) => pluginEngine?.updateSetting(pt.pluginId, k, v),
            caseId, userName, collab,
            isViewer,
          })} />
        </PluginErrorBoundary>
      ))}
    </div>

    {/* Provenance de la fiche : qui l'a créée et quand.
        Retirée du corps de la carte sur le canvas - elle y occupait un tiers de
        la hauteur pour de la métadonnée d'édition. Elle a sa place ici, en pied,
        et reste visible en lecture seule (contrairement aux boutons d'action). */}
    {(entity.author || entity.createdAt) && (
      <div style={{
        padding: '8px 16px', borderTop: `1px solid ${t.border}`, background: t.bg,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 8, fontSize: 10.5, color: t.textMuted, flexWrap: 'wrap',
      }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}
          title={entity.author ? tr('panneau.titre.creePar', { nom: entity.author }) : ''}>
          <span>👤</span>
          <span style={{ fontWeight: 600, color: t.textSecondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {entity.author || tr('panneau.auteurInconnu')}
          </span>
        </span>
        {entity.createdAt && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }} title={tr('panneau.titre.creeLe', { date: fmtDate(entity.createdAt) })}>
            <span>🕐</span>{fmtDate(entity.createdAt)}
          </span>
        )}
      </div>
    )}

    {/* Footer */}
    {!isViewer && (
      <div style={{ padding: '12px 16px', borderTop: `1px solid ${t.border}`, display: 'flex', gap: 8 }}>
        <button onClick={() => duplicateEntity(selectedId)} style={{ flex: 1, padding: 9, background: t.surfaceAlt, border: `1px solid ${t.border}`, borderRadius: 8, color: t.text, cursor: 'pointer', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>{Icons.copy} {tr('panneau.dupliquer')}</button>
        <button onClick={() => deleteEntity(selectedId)} style={{ flex: 1, padding: 9, background: t.danger + '15', border: `1px solid ${t.danger}30`, borderRadius: 8, color: t.danger, cursor: 'pointer', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>{Icons.trash} {tr('panneau.supprimer')}</button>
      </div>
    )}
  </>;
}

// ═══ MAIN EXPORT ═══
export default function EntityPanel({ caseId, userName, collab, stickers, postits, setSelectedId, open, entity, link, t, selectedId, onCloseLink, updateEntity, deleteEntity, duplicateEntity, updateLink, deleteLink, links, entities, linkCount, setLinkingFrom, setHoldActive, logAction, genId, addEntity, addLink, CATEGORIES, ALL_ITEMS, LINK_TYPES, Icons, isViewer, normalizeAddress, getStrengthFromConfidence, pluginEngine }: EntityPanelProps) {
  const tr = useT();

  // Create a proof entity linked to the current entity
  const handleAttachProof = (_entityId: string | null, ent: Entity) => {
    if (!addEntity || !addLink) return;
    const proofId = genId();
    const proofEnt = { id: proofId, type: 'data', subtype: 'document', label: traduire('panneau.preuveDe', { label: ent.label }), description: '', notes: '', x: ent.x + 200, y: ent.y + 50, color: '#64748b', metadata: { status: 'unverified', reliability: 'F' }, comments: [], author: userName || traduire('commun.vous'), createdAt: new Date().toISOString() };
    // We need to use the raw setters since addEntity expects a subItemId
    // Instead, directly call the mutations if available
    addEntity('document', ent.x + 200, ent.y + 50);
  };

  return (
    <div style={{ width: open ? 340 : 0, minWidth: open ? 340 : 0, height: '100vh', background: t.surface, borderLeft: open ? `1px solid ${t.border}` : 'none', transition: 'all 0.25s', overflow: 'hidden', display: 'flex', flexDirection: 'column', zIndex: 10 }}>
      {open && entity && <EntityView caseId={caseId} userName={userName} collab={collab} stickers={stickers} postits={postits} setSelectedId={setSelectedId} addEntity={addEntity} addLink={addLink} updateLink={updateLink} entity={entity} t={t} updateEntity={updateEntity} deleteEntity={deleteEntity} duplicateEntity={duplicateEntity} links={links} entities={entities} deleteLink={deleteLink} setLinkingFrom={setLinkingFrom} setHoldActive={setHoldActive} selectedId={selectedId ?? entity.id} logAction={logAction} genId={genId} CATEGORIES={CATEGORIES} ALL_ITEMS={ALL_ITEMS} LINK_TYPES={LINK_TYPES} linkCount={linkCount} Icons={Icons} isViewer={isViewer} normalizeAddress={normalizeAddress} getStrengthFromConfidence={getStrengthFromConfidence} onAttachProof={handleAttachProof} pluginEngine={pluginEngine} />}

      {open && link && !entity && (() => {
        const ls = getStrengthFromConfidence(link.confidence || 0);
        return <>
          <div style={{ padding: '12px 16px', borderBottom: `1px solid ${t.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><div style={{ width: 12, height: 12, borderRadius: 6, background: t[ls.tone] }} /><div style={{ fontSize: 13, fontWeight: 700 }}>{tr('panneau.proprietesLien')}</div></div>
            <button onClick={onCloseLink} style={sBtn(t)}>{Icons.x}</button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Fl label={tr('panneau.champ.typeRelation')} t={t}><select value={link.type} disabled={isViewer} onChange={e => { const lt = LINK_TYPES.find((l) => l.id === e.target.value); updateLink(link.id, { type: e.target.value, color: lt?.color }); }} style={inp(t)}>{LINK_TYPES.map((lt) => <option key={lt.id} value={lt.id}>{lt.label}</option>)}</select></Fl>
            <Fl label={tr('panneau.champ.direction')} t={t}><button disabled={isViewer} onClick={() => updateLink(link.id, { bidirectional: !link.bidirectional })} style={{ width: '100%', padding: '8px 12px', background: link.bidirectional ? t.accent + '20' : t.surfaceAlt, border: `1px solid ${link.bidirectional ? t.accent : t.border}`, borderRadius: 6, cursor: isViewer ? 'default' : 'pointer', fontSize: 12, fontWeight: 600, color: t.text, display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ fontSize: 16 }}>{link.bidirectional ? '↔️' : '→'}</span>{link.bidirectional ? tr('panneau.bidirectionnel') : 'Unidirectionnel'}</button></Fl>
            <Fl label={tr('panneau.confianceLabel', { n: link.confidence || 0, palier: tr('confiance.' + ls.id) })} t={t}>
              <ConfidenceSlider t={t} color={t[ls.tone]} value={link.confidence || 0} disabled={isViewer}
                onChange={(v: number) => updateLink(link.id, { confidence: v, strength: getStrengthFromConfidence(v).id })} />
            </Fl>
            <Fl label={tr('panneau.champ.label')} t={t}><input value={link.label} readOnly={isViewer} onChange={e => updateLink(link.id, { label: e.target.value })} placeholder={tr('panneau.ph.labelOptionnel')} style={inp(t)} /></Fl>
            <Fl label={tr('panneau.champ.date')} t={t}><input type="date" value={link.date || ''} readOnly={isViewer} onChange={e => updateLink(link.id, { date: e.target.value })} style={inp(t)} /></Fl>
            <Fl label={tr('panneau.champ.source')} t={t}><input value={link.source || ''} readOnly={isViewer} onChange={e => updateLink(link.id, { source: e.target.value })} placeholder={tr('panneau.ph.source')} style={inp(t)} /></Fl>
            {!isViewer && <button onClick={() => deleteLink(link.id)} style={{ padding: 9, background: t.danger + '15', border: `1px solid ${t.danger}30`, borderRadius: 8, color: t.danger, cursor: 'pointer', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>{Icons.trash} {tr('panneau.supprimer')}</button>}
          </div>
        </>;
      })()}
    </div>
  );
}
