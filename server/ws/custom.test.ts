import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EventEmitter } from 'events';

vi.mock('@prisma/client', async () => (await import('../testing/fakePrisma.ts')).prismaMock());
const yjs = vi.hoisted(() => ({ reconnected: [] as unknown[][] }));
vi.mock('./yjs.ts', () => ({ reconnectYjsUser: (...a: unknown[]) => { yjs.reconnected.push(a); } }));
const { db, reset } = await import('../testing/fakePrisma.ts');
type Row = import('../testing/fakePrisma.ts').Row;
const { addUser, addCase, grant } = await import('../testing/http.ts');
const { issueTicket } = await import('../services/wsTicket.ts');
const { setupCustomWs, expulserDeLaSalle, getRoomStats } = await import('./custom.ts');

let handler: (ws: FauxSocket, req: { query: Record<string, unknown>; cookies: Record<string, unknown> }) => void;
setupCustomWs({ ws: (_p: string, h: typeof handler) => { handler = h; } } as unknown as Parameters<typeof setupCustomWs>[0]);

/** Socket factice : retient ce qui est envoyé. */
class FauxSocket extends EventEmitter {
  readyState = 1;
  sent: Row[] = [];
  closedWith: [number | undefined, string | undefined] | null = null;
  send = (d: string) => this.sent.push(JSON.parse(d));
  close = (code?: number, reason?: string) => { this.readyState = 3; this.closedWith = [code, reason]; this.emit('close'); };
  say = async (msg: unknown) => { this.emit('message', JSON.stringify(msg)); await new Promise(r => setTimeout(r, 15)); };
  types = () => this.sent.map(m => m.type);
}

function socket(query: Record<string, unknown> = {}, cookies: Record<string, unknown> = {}) {
  const ws = new FauxSocket();
  handler(ws, { query, cookies });
  return ws;
}
const connect = async (user: Row, caseId: string, extra: Record<string, unknown> = {}) => {
  const ws = socket({ ticket: issueTicket(user.id, caseId).ticket });
  await ws.say({ type: 'join', caseId, ...extra });
  return ws;
};

let owner: Row, analyst: Row, viewer: Row, outsider: Row, c: Row;
beforeEach(() => {
  reset(); yjs.reconnected.length = 0;
  owner = addUser({ username: 'owner' }); analyst = addUser({ username: 'an' }); viewer = addUser({ username: 'vw' }); outsider = addUser({ username: 'out' });
  c = addCase(owner.id); grant(c.id, analyst.id, 'ANALYST'); grant(c.id, viewer.id, 'VIEWER');
  // salle propre : on expulse tout le monde
  for (let i = 1; i <= 12; i++) expulserDeLaSalle(c.id, `u${i}`);
});

describe('admission', () => {
  it('le propriétaire entre, rôle éditeur, avec custom:init et roster', async () => {
    const ws = await connect(owner, c.id);
    expect(ws.types()).toEqual(expect.arrayContaining(['custom:init', 'roster']));
    expect(ws.sent.find((m) => m.type === 'custom:init')).toMatchObject({ isOwner: true, collabRole: 'editor' });
  });
  it('un VIEWER en base est viewer en salle', async () => {
    await connect(owner, c.id);
    const v = await connect(viewer, c.id);
    // un modérateur est présent : le viewer attend l'approbation
    expect(v.types()).toContain('join:pending');
  });
  it('sans modérateur présent, l’arrivant est admis d’office', async () => {
    const a = await connect(analyst, c.id);
    expect(a.sent.find((m) => m.type === 'custom:init')).toMatchObject({ collabRole: 'editor', isOwner: false });
  });
  it('refuse un non-membre', async () => {
    const ws = await connect(outsider, c.id);
    expect(ws.sent).toEqual([{ type: 'join:denied', reason: 'no_access' }]);
  });
  it('refuse sans authentification', async () => {
    const ws = socket(); await ws.say({ type: 'join', caseId: c.id });
    expect(ws.sent).toEqual([{ type: 'join:denied', reason: 'invalid_token' }]);
  });
  it('refuse un ticket émis pour une autre enquête', async () => {
    const ws = socket({ ticket: issueTicket(owner.id, 'autre').ticket });
    await ws.say({ type: 'join', caseId: c.id });
    expect(ws.types()).toEqual(['join:denied']);
  });
  it('ignore un join sans identifiant de salle valide', async () => {
    const ws = socket({ ticket: issueTicket(owner.id, c.id).ticket });
    await ws.say({ type: 'join', caseId: 42 }); await ws.say({ type: 'join' });
    expect(ws.sent).toEqual([]);
  });
  it('une socket ne peut pas changer de salle', async () => {
    const other = addCase(owner.id);
    const ws = await connect(owner, c.id);
    const n = ws.sent.length;
    await ws.say({ type: 'join', caseId: other.id });
    expect(ws.sent).toHaveLength(n);
  });
  it('une couleur invalide est remplacée', async () => {
    const ws = await connect(owner, c.id, { color: 'red;background:url(x)' });
    const adm = addUser({ role: 'ADMIN' });
    const a = await connect(adm, c.id, { color: '#12ab34' });
    expect(ws.sent.find((m) => m.type === 'user:joined')!.user.color).toBe('#12ab34');
    expect(a.sent.find((m) => m.type === 'roster')!.users.find((u: { id: string }) => u.id === owner.id).color).toMatch(/^hsl\(/);
  });
  it('un admin plateforme entre sans approbation', async () => {
    await connect(owner, c.id);
    const adm = addUser({ role: 'ADMIN' });
    const ws = await connect(adm, c.id);
    expect(ws.types()).toContain('custom:init');
  });
});

describe('approbation par un modérateur', () => {
  it('approuver admet l’arrivant ; il est mémorisé', async () => {
    const o = await connect(owner, c.id);
    const a = await connect(analyst, c.id);
    expect(o.sent.find((m) => m.type === 'join:request')!.user.id).toBe(analyst.id);
    await o.say({ type: 'join:approve', userId: analyst.id });
    expect(a.types()).toContain('custom:init');
  });
  it('refuser notifie sans admettre', async () => {
    const o = await connect(owner, c.id); const a = await connect(analyst, c.id);
    await o.say({ type: 'join:deny', userId: analyst.id });
    expect(a.sent.at(-1)).toEqual({ type: 'join:denied', reason: 'refused' });
    expect(a.types()).not.toContain('custom:init');
  });
  it('un non-modérateur ne peut pas approuver', async () => {
    const o = await connect(owner, c.id); const a = await connect(analyst, c.id);
    const v = await connect(viewer, c.id);
    await o.say({ type: 'join:approve', userId: analyst.id });
    await a.say({ type: 'join:approve', userId: viewer.id });
    expect(v.types()).not.toContain('custom:init');
  });
  it('une socket en attente ne peut ni chatter ni modérer', async () => {
    const o = await connect(owner, c.id); const a = await connect(analyst, c.id);
    const before = o.sent.length;
    await a.say({ type: 'chat', text: 'coucou' });
    await a.say({ type: 'kick', targetUserId: owner.id });
    expect(o.sent.slice(before).filter((m) => m.type === 'chat' || m.type === 'user:kicked')).toEqual([]);
  });
});

describe('chat', () => {
  it('diffuse à tous, texte tronqué à 500', async () => {
    const o = await connect(owner, c.id);
    await o.say({ type: 'chat', text: 'x'.repeat(900) });
    expect(o.sent.find((m) => m.type === 'chat')!.message.text).toHaveLength(500);
  });
  it.each(['', '   ', 5, null, { a: 1 }])('ignore %j', async (text) => {
    const o = await connect(owner, c.id);
    await o.say({ type: 'chat', text });
    expect(o.types()).not.toContain('chat');
  });
  it('limite à 10 messages par fenêtre', async () => {
    const o = await connect(owner, c.id);
    for (let i = 0; i < 12; i++) await o.say({ type: 'chat', text: `m${i}` });
    expect(o.sent.filter((m) => m.type === 'chat')).toHaveLength(10);
    expect(o.types()).toContain('chat:throttled');
  });
  it('JSON invalide ignoré sans fermer la socket', async () => {
    const o = await connect(owner, c.id);
    o.emit('message', '{pas du json'); await new Promise(r => setTimeout(r, 10));
    expect(o.readyState).toBe(1);
  });
  it.each(['null', '42', '"texte"', 'true'])('JSON valide mais pas un objet (%s) ignoré sans fermer la socket', async (brut) => {
    const o = await connect(owner, c.id);
    const avant = o.sent.length;
    o.emit('message', brut); await new Promise(r => setTimeout(r, 10));
    expect(o.readyState).toBe(1);
    expect(o.sent).toHaveLength(avant);
  });
});

describe('rôles', () => {
  it('le propriétaire fait passer un éditeur en lecture seule : base + reconnexion Yjs', async () => {
    const o = await connect(owner, c.id); const a = await connect(analyst, c.id);
    await o.say({ type: 'join:approve', userId: analyst.id });
    await o.say({ type: 'role:set', targetUserId: analyst.id, role: 'viewer' });
    expect(db.caseAccess.find(x => x.userId === analyst.id)!.role).toBe('VIEWER');
    expect(a.sent.find((m) => m.type === 'role:changed')).toEqual({ type: 'role:changed', collabRole: 'viewer' });
    expect(yjs.reconnected).toEqual([[c.id, analyst.id]]);
    expect(db.auditLog.map(l => l.action)).toContain('case:access:role');
  });
  it('le propriétaire est immuable', async () => {
    const o = await connect(owner, c.id);
    await o.say({ type: 'role:set', targetUserId: owner.id, role: 'viewer' });
    expect(o.sent.at(-1)).toEqual({ type: 'role:denied', reason: 'owner_immutable' });
    expect(db.caseAccess.find(x => x.userId === owner.id)!.role).toBe('OWNER');
  });
  it('un admin plateforme non inscrit : refus explicite', async () => {
    const o = await connect(owner, c.id);
    const adm = addUser({ role: 'ADMIN' });
    await o.say({ type: 'role:set', targetUserId: adm.id, role: 'viewer' });
    expect(o.sent.at(-1)).toMatchObject({ type: 'role:denied', reason: 'not_a_member' });
  });
  it('un non-modérateur ne change aucun rôle', async () => {
    const a = await connect(analyst, c.id);
    await a.say({ type: 'role:set', targetUserId: viewer.id, role: 'editor' });
    expect(db.caseAccess.find(x => x.userId === viewer.id)!.role).toBe('VIEWER');
  });
});

describe('expulsion', () => {
  it('kick par un modérateur ferme la socket ciblée', async () => {
    const o = await connect(owner, c.id); const a = await connect(analyst, c.id);
    await o.say({ type: 'join:approve', userId: analyst.id });
    await o.say({ type: 'kick', targetUserId: analyst.id });
    expect(a.closedWith![0]).toBe(1000);
    expect(a.types()).toContain('kicked');
  });
  it('un non-modérateur ne peut pas expulser', async () => {
    const a = await connect(analyst, c.id); const v = await connect(viewer, c.id);
    await a.say({ type: 'kick', targetUserId: viewer.id });
    expect(v.closedWith).toBeNull();
  });
  it('expulserDeLaSalle (accès révoqué) ferme les sockets et prévient les autres', async () => {
    const o = await connect(owner, c.id); const a = await connect(analyst, c.id);
    await o.say({ type: 'join:approve', userId: analyst.id });
    expect(expulserDeLaSalle(c.id, analyst.id)).toBe(1);
    expect(a.types()).toContain('kicked');
    expect(o.sent.at(-1)).toEqual({ type: 'user:left', userId: analyst.id });
    expect(expulserDeLaSalle(c.id, analyst.id)).toBe(0);
    expect(expulserDeLaSalle('inconnue', 'x')).toBe(0);
  });
  it('le départ du propriétaire est annoncé', async () => {
    const o = await connect(owner, c.id); const a = await connect(analyst, c.id);
    await o.say({ type: 'join:approve', userId: analyst.id });
    o.close();
    expect(a.types()).toEqual(expect.arrayContaining(['user:left', 'owner:disconnected']));
  });
  it('getRoomStats reflète les connexions', async () => {
    await connect(owner, c.id);
    expect(getRoomStats().find(r => r.caseId === c.id)!.clients).toBe(1);
  });
});
