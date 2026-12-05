/**
 * Contexte passé aux composants de plugin.
 *
 * Avant, chaque point d'intégration composait sa propre liste de props : le
 * panneau plein écran en fournissait 19, l'onglet d'entité seulement 8. Un
 * plugin déclarant les deux hooks fonctionnait dans un mode et échouait dans
 * l'autre sur un `addEntity is not a function`, masqué par l'ErrorBoundary.
 *
 * Désormais tout hook reçoit LA MÊME forme. Ce qui n'est pas disponible dans un
 * mode donné vaut `null` - jamais `undefined` - pour qu'un plugin puisse tester
 * une capacité au lieu de la découvrir en plantant :
 *
 *   if (!ctx.addEntity) return <p>Indisponible dans ce mode</p>;
 */

import type { Palette } from '../../lib/theme.tsx';
import { api } from '../../lib/api.ts';
import type { Entity, Link, Sticker, Postit, Comment } from '../../lib/graphTypes.ts';
import type { EntityMeta } from '../../lib/entityTypes.ts';
import type { useCollaboration } from '../../legacy/useCollaboration.ts';
import type { PluginSettings } from './types.ts';

export type PluginMode = 'fullscreen' | 'entity-tab';

/** Description of an entity for `ctx.bulkAdd`; `ref` names it inside the payload. */
export interface BulkEntity {
  ref?: string | number;
  subtype: string;
  label?: string;
  description?: string;
  notes?: string;
  x?: number;
  y?: number;
  color?: string;
  metadata?: EntityMeta;
  comments?: Comment[];
  createdAt?: string;
}
export interface BulkLink {
  from: string | number;
  to: string | number;
  type?: string;
  label?: string;
  strength?: string;
  confidence?: number;
  bidirectional?: boolean;
  date?: string;
  metadata?: Record<string, unknown>;
  comments?: Comment[];
  createdAt?: string;
}
export interface BulkPayload { entities?: BulkEntity[]; links?: BulkLink[] }
export interface BulkResult {
  entities: Entity[];
  links: Link[];
  idByRef: Record<string, string>;
  ignored: (string | { raison: string })[];
}

/** What the host knows when it mounts a plugin component. Anything missing becomes `null`. */
export interface PluginContextSource {
  mode?: PluginMode;
  pluginId?: string | null;
  entity?: Entity | null;
  entities?: Entity[];
  links?: Link[];
  stickers?: Sticker[];
  postits?: Postit[];
  addEntity?: (subtype: string, x?: number, y?: number) => Entity | undefined;
  updateEntity?: (id: string, patch: Partial<Entity> | ((e: Entity) => Partial<Entity>)) => void;
  deleteEntity?: (id: string) => void;
  addLink?: (from: string, to: string) => Link | undefined;
  updateLink?: (id: string, patch: Partial<Link>) => void;
  deleteLink?: (id: string) => void;
  bulkAdd?: (payload: BulkPayload) => BulkResult | null;
  selectedId?: string | null;
  setSelectedId?: (id: string | null) => void;
  theme?: Palette;
  onClose?: () => void;
  settings?: PluginSettings;
  updateSettings?: (key: string, value: unknown) => void;
  caseId?: string | null;
  userName?: string | null;
  collab?: ReturnType<typeof useCollaboration>;
  isViewer?: boolean;
}

// 2.2.0 - ajout de `ctx.bulkAdd`. Ajout de capacité uniquement, comme `ctx.api`
// en 2.1.0 : les plugins existants ne s'en servent pas et continuent de
// fonctionner, d'où une mineure (la compatibilité est vérifiée sur la majeure,
// côté serveur comme client).
export const SDK_VERSION = '2.2.0';

/** Modes d'intégration possibles. */
export const PLUGIN_MODES = ['fullscreen', 'entity-tab'];

/**
 * Accès HTTP à l'API de l'application, pour les plugins qui ont besoin du
 * serveur (historique de versions, exports, ressources métier…).
 *
 * Le chemin est relatif et préfixé par `/api` : Vite proxifie `/api` en
 * développement, donc l'appel reste same-origin des deux côtés - un plugin n'a
 * pas à deviner le port 4444. Le jeton de session est joint automatiquement,
 * ainsi que le cookie : un auteur de plugin n'a aucune authentification à gérer.
 *
 * Ce n'est PAS un bac à sable : le plugin s'exécute avec les droits de
 * l'utilisateur connecté, et le serveur reste seul juge des accès.
 */
function buildApi() {
  const call = (method: string) => <T = unknown>(path: string, body?: unknown): Promise<T> => {
    if (typeof path !== 'string' || !path.startsWith('/')) {
      return Promise.reject(new Error('chemin d\'API invalide (doit commencer par "/")'));
    }
    return api<T>(`/api${path}`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  };
  return {
    get: call('GET'),
    post: call('POST'),
    put: call('PUT'),
    del: call('DELETE'),
  };
}

/**
 * Construit le contexte normalisé d'un plugin.
 * Toute clé absente de `src` est explicitement mise à null.
 */
export function buildPluginContext(src: PluginContextSource = {}) {
  const cap = <T,>(v: T | undefined): T | null => (v === undefined ? null : v);

  return {
    // ─── Métadonnées d'exécution ───
    host: {
      sdkVersion: SDK_VERSION,
      mode: src.mode || ('fullscreen' as PluginMode),
      pluginId: cap(src.pluginId),
    },

    // ─── Données (lecture seule) ───
    entity: cap(src.entity),          // uniquement en mode entity-tab
    entities: src.entities || [],
    links: src.links || [],
    stickers: src.stickers || [],
    postits: src.postits || [],

    // ─── Mutations (synchronisées via Yjs) ───
    addEntity: cap(src.addEntity),
    updateEntity: cap(src.updateEntity),
    deleteEntity: cap(src.deleteEntity),
    addLink: cap(src.addLink),
    updateLink: cap(src.updateLink),
    deleteLink: cap(src.deleteLink),

    /**
     * Insertion en masse - SDK 2.2.
     *
     * Un import n'est pas une suite de créations : appeler `addEntity` en
     * boucle produit autant de pas d'annulation que d'éléments (annuler un
     * import de 24 entités demanderait 57 Ctrl+Z), rejoue l'anti-chevauchement
     * à chaque appel - ce qui défait la disposition importée au fur et à
     * mesure qu'on la pose - et relie mal : `addEntity` rend un identifiant
     * qu'il faut avoir avant de créer les liens.
     *
     * `bulkAdd` fait le tout en UNE transaction : un pas d'annulation, un seul
     * passage d'anti-chevauchement à la fin, et une résolution `ref` → id qui
     * permet de décrire les liens avec les identifiants du fichier source.
     *
     *   const { idByRef } = ctx.bulkAdd({
     *     entities: [{ ref: 'a', subtype: 'person_male', label: 'Dupont' }],
     *     links:    [{ from: 'a', to: 'b', label: 'connaît' }],
     *   });
     *
     * Vaut `null` hors du mode plein écran et pour un VIEWER.
     */
    bulkAdd: cap(src.bulkAdd),

    // ─── Sélection ───
    selectedId: cap(src.selectedId),
    setSelectedId: cap(src.setSelectedId),

    // ─── Présentation ───
    theme: src.theme || ({} as Record<string, string>),
    onClose: cap(src.onClose),

    // ─── Réglages du plugin ───
    settings: src.settings || ({} as PluginSettings),
    updateSettings: cap(src.updateSettings),

    // ─── Serveur ───
    api: buildApi(),

    // ─── Contexte applicatif ───
    caseId: cap(src.caseId),
    userName: cap(src.userName),
    collab: cap(src.collab),
    isViewer: !!src.isViewer,
    canEdit: !src.isViewer && !!src.updateEntity,
  };
}

/** The props every plugin component receives. */
export type PluginContext = ReturnType<typeof buildPluginContext>;
