import type { EntityMeta } from './entityTypes.ts';

/** A comment left on an entity or a link. */
export interface Comment {
  id?: string;
  text: string;
  author?: string;
  createdAt?: string;
  date?: string;
  [key: string]: unknown;
}

/** Fields every object of the board shares. */
interface Placed {
  id: string;
  x: number;
  y: number;
  author?: string;
  createdAt?: string;
}

export interface Entity extends Placed {
  type: string;
  subtype: string;
  label: string;
  description: string;
  notes: string;
  color: string;
  metadata: EntityMeta;
  comments: Comment[];
  [key: string]: unknown;
}

export interface Link {
  source?: string;
  bidirectional?: boolean;
  id: string;
  from: string;
  to: string;
  type: string;
  label: string;
  color: string;
  strength: string;
  confidence: number;
  date: string;
  comments: Comment[];
  author?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface Sticker extends Placed {
  emoji: string;
  label: string;
}

export interface Postit extends Placed {
  text: string;
  color: string;
  w: number;
  h: number;
}

/** One line of the action log. */
export interface TimelineEvent {
  id?: string;
  action: string;
  user?: string;
  time?: string | number;
  timestamp?: string | number;
  entityId?: string;
  kind?: string;
  [key: string]: unknown;
}

/** A line of the merged timeline: action log, remote history, comments and dated items. */
export interface TimelineEntry extends TimelineEvent {
  sortDate?: string | number;
  acteurs?: string[];
  color?: string;
}

export interface GeoPoint { lat: number; lng: number; source?: string; label?: string; color?: string; id?: string }

export interface Graph {
  entities: Entity[];
  links: Link[];
  stickers: Sticker[];
  postits: Postit[];
}
