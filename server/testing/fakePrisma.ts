/**
 * Faux client Prisma en mémoire, limité à ce qu'utilisent les routes testées.
 * Les tests de routes passent par une vraie pile Express : seul le stockage est factice.
 */

/** Une ligne de table : les colonnes dépendent de la table, le faux client n'en connaît aucune. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
type Where = Row | undefined;
type OrderBy = Record<string, 'asc' | 'desc'> | undefined;

const NOMS_TABLES = ['plugin', 'pluginPreference', 'caseSnapshot', 'user', 'case', 'caseAccess', 'auditLog', 'invite', 'upload'] as const;
type NomTable = (typeof NOMS_TABLES)[number];

let seq = 0;
export const db: Record<NomTable, Row[]> = {
  plugin: [], pluginPreference: [], caseSnapshot: [], user: [], case: [], caseAccess: [], auditLog: [], invite: [], upload: [],
};
export const reset = () => { for (const k of NOMS_TABLES) db[k] = []; seq = 0; };

function ok(row: unknown, cond: unknown): boolean {
  if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
    const c = cond as Row;
    if ('not' in c && row === c.not) return false;
    if ('in' in c && !c.in.includes(row)) return false;
    if ('gt' in c && !((row as number) > c.gt)) return false;
    if ('gte' in c && !((row as number) >= c.gte)) return false;
    if ('equals' in c && row !== c.equals) return false;
    return true;
  }
  return row === cond;
}

function match(row: Row, where: Where = {}): boolean {
  for (const [k, v] of Object.entries(where)) {
    if (k.includes('_') && v && typeof v === 'object' && !(k in row)) { if (!match(row, v)) return false; continue; }
    if (k === 'access' && v?.some) { if (!db.caseAccess.some(a => a.caseId === row.id && match(a, v.some))) return false; continue; }
    if (k === 'AND') { if (!(v as Where[]).every(w => match(row, w))) return false; continue; }
    if (!ok(row[k], v)) return false;
  }
  return true;
}

function apply(row: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] || 0) + v.increment;
    else row[k] = v;
  }
}

function withIncludes(row: Row | undefined, include: Row | undefined) {
  if (!row || !include) return row;
  const out: Row = { ...row };
  if (include.access) out.access = db.caseAccess.filter(a => a.caseId === row.id).map(a => ({ ...a, user: db.user.find(u => u.id === a.userId) }));
  if (include.history) out.history = [];
  return out;
}

function sorted(rows: Row[], orderBy: OrderBy) {
  if (!orderBy) return rows;
  const [[k, dir]] = Object.entries(orderBy);
  return [...rows].sort((a, b) => (dir === 'desc' ? -1 : 1) * (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0));
}

interface Args { where?: Where; data?: Row; include?: Row; select?: Record<string, boolean>; orderBy?: OrderBy; skip?: number; take?: number; create?: Row; update?: Row }

function table(name: NomTable, defaults: () => Row = () => ({})) {
  const t = () => db[name];
  return {
    findUnique: async ({ where, include }: Args) => { const r = t().find(r => match(r, where)); return r ? withIncludes({ ...r }, include) : null; },
    findFirst: async ({ where, orderBy }: Args = {}) => { const r = sorted(t().filter(r => match(r, where)), orderBy)[0]; return r ? { ...r } : null; },
    findMany: async ({ where, skip = 0, take, select, include, orderBy }: Args = {}) => {
      let r = sorted(t().filter(x => match(x, where)), orderBy).slice(skip); if (take) r = r.slice(0, take);
      return r.map(x => include ? withIncludes(x, include) : select ? Object.fromEntries(Object.keys(select).filter(k => select[k] && k in x).map(k => [k, x[k]])) : { ...x });
    },
    count: async ({ where }: Args = {}) => t().filter(r => match(r, where)).length,
    create: async ({ data }: Args) => {
      const { access, ...rest } = data!;
      const row: Row = { id: `id${++seq}`, createdAt: new Date(Date.now() + seq), ...defaults(), ...rest };
      t().push(row);
      if (access?.create) db.caseAccess.push({ id: `id${++seq}`, caseId: row.id, ...access.create });
      return row;
    },
    update: async ({ where, data }: Args) => {
      const row = t().find(r => match(r, where));
      if (!row) throw Object.assign(new Error('Record to update not found'), { code: 'P2025' });
      apply(row, data!); return row;
    },
    updateMany: async ({ where, data }: Args) => { const rows = t().filter(r => match(r, where)); rows.forEach(r => apply(r, data!)); return { count: rows.length }; },
    upsert: async ({ where, create, update }: Args) => {
      const row = t().find(r => match(r, where));
      if (row) { apply(row, update!); return row; }
      const n: Row = { id: `id${++seq}`, createdAt: new Date(), ...create }; t().push(n); return n;
    },
    delete: async ({ where }: Args) => { const i = t().findIndex(r => match(r, where)); if (i < 0) throw new Error('P2025'); return t().splice(i, 1)[0]; },
    deleteMany: async ({ where }: Args = {}) => { const keep = t().filter(r => !match(r, where)); const n = t().length - keep.length; db[name] = keep; return { count: n }; },
  };
}

export class FakePrismaClient {
  user = table('user', () => ({ role: 'ANALYST', active: true, protected: false, tokenVersion: 0 }));
  case = table('case', () => ({ status: 'ACTIVE', encrypted: false, description: null, tags: '[]', settings: null }));
  caseAccess = table('caseAccess');
  auditLog = table('auditLog');
  invite = table('invite', () => ({ usedCount: 0, revokedAt: null }));
  upload = table('upload');
  plugin = table('plugin', () => ({ approved: true }));
  pluginPreference = table('pluginPreference');
  caseSnapshot = table('caseSnapshot');
}
export const prismaMock = () => ({ PrismaClient: FakePrismaClient });
