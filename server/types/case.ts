/** Un objet du graphe (entité, lien, sticker, post-it) : seul `id` est connu du serveur. */
export interface CaseItem {
  id: string;
  [key: string]: unknown;
}

/** Contenu d'un fichier d'enquête (clair, ou déchiffré). */
export interface CaseData {
  version?: number;
  savedAt?: string;
  meta: Record<string, unknown>;
  entities: CaseItem[];
  links: CaseItem[];
  stickers: CaseItem[];
  postits: CaseItem[];
  timeline: unknown[];
}

export interface SaveOptions {
  encrypted?: boolean;
  password?: string | null;
}
