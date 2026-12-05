import type { Entity, Link, Postit, Sticker, TimelineEvent } from './graphTypes.ts';

/** A peer seen through Yjs awareness (one per connection). */
export interface Collaborator {
  /** The Yjs client id: identifies a connection, not an account. */
  id: number;
  /** The account id; null for a peer that has not announced one. */
  userId: string | null;
  name: string;
  color: string;
  cursor: { x: number; y: number } | null;
  selection: string | string[] | null;
  editing: { ids: string[]; ts: number } | null;
}

/** A member present in the room, as announced by the custom websocket. */
export interface RoomUser {
  id: string;
  name?: string;
  color?: string;
  collabRole?: string;
  [key: string]: unknown;
}

export interface JoinRequest {
  user: RoomUser;
  autoJoined?: boolean;
}

export interface ChatMessage {
  id: string;
  userId: string;
  userName: string;
  userColor?: string;
  text: string;
  ts: number;
}

/** A member of the case, as listed by the API (connected or not). */
export interface CaseMember {
  id: string;
  username?: string;
  displayName?: string;
  role: string;
  [key: string]: unknown;
}

/** État chargé à l'ouverture d'une enquête (HTTP en solo, premier client en collaboratif). */
export interface InitialState {
  entities: Entity[];
  links: Link[];
  stickers: Sticker[];
  postits: Postit[];
  timeline: TimelineEvent[];
  caseInfo: Record<string, unknown>;
  /** Le chargement a échoué : l'autosave ne doit pas écraser l'enquête réelle. */
  loadFailed?: boolean;
}

/** Réponse de `GET /api/yjs-state/:id` : les éléments sont indexés par id. */
export interface YjsStateResponse {
  role?: string;
  entities?: Record<string, Entity>;
  links?: Record<string, Link>;
  stickers?: Record<string, Sticker>;
  postits?: Record<string, Postit>;
  timeline?: TimelineEvent[];
  meta?: Record<string, unknown>;
}

/** Événements distants diffusés aux abonnés, avec les arguments de leurs écouteurs. */
export interface CollabEvents {
  'entity:add': [Entity];
  'entity:update': [string, Entity];
  'entity:delete': [string];
  'link:add': [Link];
  'link:update': [string, Link];
  'link:delete': [string];
  'sticker:add': [Sticker];
  'sticker:update': [string, Sticker];
  'sticker:delete': [string];
  'postit:add': [Postit];
  'postit:update': [string, Postit];
  'postit:delete': [string];
  'timeline:add': [TimelineEvent];
}

/** Arguments du hook `useCollaboration`. */
export interface UseCollaborationArgs {
  roomId?: string | null;
  userName?: string | null;
  wsUrl?: string;
  collabMode?: boolean;
}
