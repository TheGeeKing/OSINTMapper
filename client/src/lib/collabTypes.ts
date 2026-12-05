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
