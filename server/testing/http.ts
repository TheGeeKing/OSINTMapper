import express from 'express';
import cookieParser from 'cookie-parser';
import '../middleware/asyncErrors.ts';
import { signToken } from '../services/auth.ts';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { db, type Row } from './fakePrisma.ts';

/**
 * Corps JSON d'une réponse : sa forme dépend de la route appelée et les tests
 * en lisent des chemins profonds. `any` assumé ici, une seule fois, à la frontière.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JsonBody = any;

/** Monte un routeur dans une vraie appli Express sur un port éphémère. */
export async function serve(mountPath: string, router: RequestHandler) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));
  app.use(mountPath, router);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ code: 'server_error', error: String(err?.message) }); });
  const server = await new Promise<Server>(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  /** Requête authentifiée par un vrai JWT (cookie). `as` = ligne utilisateur ou null. */
  async function call(method: string, url: string, { as = null, body, token }: { as?: Row | null; body?: unknown; token?: string | null } = {}) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const t = token ?? (as ? signToken({ id: as.id, tv: as.tokenVersion ?? 0 }) : null);
    if (t) headers.Cookie = `token=${t}`;
    const res = await fetch(base + url, { method, headers, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) });
    let json: JsonBody = null; try { json = await res.json(); } catch { /* corps vide */ }
    return { status: res.status, body: json, headers: res.headers };
  }
  return { call, close: () => new Promise<void>(r => { server.close(() => r()); }) };
}

export interface TestUser { id: string; username: string; displayName: string; passwordHash: string; role: string; active: boolean; protected: boolean; tokenVersion: number; createdAt: Date; [k: string]: unknown }
export interface TestCase { id: string; title: string; status: string; encrypted: boolean; tags: string; settings: string | null; description: string | null; createdAt: Date; [k: string]: unknown }
export type TestServer = Awaited<ReturnType<typeof serve>>;

export const addUser = (over: Row = {}): TestUser => {
  const u = { id: `u${db.user.length + 1}`, username: `user${db.user.length + 1}`, displayName: 'x', passwordHash: 'x', role: 'ANALYST', active: true, protected: false, tokenVersion: 0, createdAt: new Date(), ...over };
  db.user.push(u); return u;
};
export const addCase = (ownerId: string | null, over: Row = {}): TestCase => {
  const c = { id: `c${db.case.length + 1}`, title: 'T', status: 'ACTIVE', encrypted: false, tags: '[]', settings: null, description: null, createdAt: new Date(), ...over };
  db.case.push(c);
  if (ownerId) db.caseAccess.push({ id: `a${db.caseAccess.length + 1}`, caseId: c.id, userId: ownerId, role: 'OWNER' });
  return c;
};
export const grant = (caseId: string, userId: string, role: string) => db.caseAccess.push({ id: `a${db.caseAccess.length + 1}`, caseId, userId, role });
