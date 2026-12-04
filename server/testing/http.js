import express from 'express';
import cookieParser from 'cookie-parser';
import '../middleware/asyncErrors.js';
import { signToken } from '../services/auth.js';
import { db } from './fakePrisma.js';

/** Monte un routeur dans une vraie appli Express sur un port éphémère. */
export async function serve(mountPath, router) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));
  app.use(mountPath, router);
  app.use((err, req, res, next) => { res.status(500).json({ code: 'server_error', error: String(err?.message) }); });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  /** Requête authentifiée par un vrai JWT (cookie). `as` = ligne utilisateur ou null. */
  async function call(method, url, { as = null, body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const t = token ?? (as ? signToken({ id: as.id, username: as.username, role: as.role, tv: as.tokenVersion ?? 0 }) : null);
    if (t) headers.Cookie = `token=${t}`;
    const res = await fetch(base + url, { method, headers, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) });
    let json = null; try { json = await res.json(); } catch { /* corps vide */ }
    return { status: res.status, body: json, headers: res.headers };
  }
  return { call, close: () => new Promise(r => server.close(r)) };
}

export const addUser = (over = {}) => {
  const u = { id: `u${db.user.length + 1}`, username: `user${db.user.length + 1}`, displayName: 'x', passwordHash: 'x', role: 'ANALYST', active: true, protected: false, tokenVersion: 0, createdAt: new Date(), ...over };
  db.user.push(u); return u;
};
export const addCase = (ownerId, over = {}) => {
  const c = { id: `c${db.case.length + 1}`, title: 'T', status: 'ACTIVE', encrypted: false, tags: '[]', settings: null, description: null, createdAt: new Date(), ...over };
  db.case.push(c);
  if (ownerId) db.caseAccess.push({ id: `a${db.caseAccess.length + 1}`, caseId: c.id, userId: ownerId, role: 'OWNER' });
  return c;
};
export const grant = (caseId, userId, role) => db.caseAccess.push({ id: `a${db.caseAccess.length + 1}`, caseId, userId, role });
