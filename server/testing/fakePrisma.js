/**
 * Faux client Prisma en mémoire, limité à ce qu'utilisent les routes testées.
 * Les tests de routes passent par une vraie pile Express : seul le stockage est factice.
 */
let seq = 0;
export const db = { plugin: [], pluginPreference: [], caseSnapshot: [], user: [], case: [], caseAccess: [], auditLog: [], invite: [], upload: [] };
export const reset = () => { for (const k of Object.keys(db)) db[k] = []; seq = 0; };

function ok(row, cond) {
  if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
    if ('not' in cond && row === cond.not) return false;
    if ('in' in cond && !cond.in.includes(row)) return false;
    if ('gt' in cond && !(row > cond.gt)) return false;
    if ('gte' in cond && !(row >= cond.gte)) return false;
    if ('equals' in cond && row !== cond.equals) return false;
    return true;
  }
  return row === cond;
}
function match(row, where = {}) {
  for (const [k, v] of Object.entries(where)) {
    if (k.includes('_') && v && typeof v === 'object' && !(k in row)) { if (!match(row, v)) return false; continue; }
    if (k === 'access' && v?.some) { if (!db.caseAccess.some(a => a.caseId === row.id && match(a, v.some))) return false; continue; }
    if (k === 'AND') { if (!v.every(w => match(row, w))) return false; continue; }
    if (!ok(row[k], v)) return false;
  }
  return true;
}
function apply(row, data) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] || 0) + v.increment;
    else row[k] = v;
  }
}

function withIncludes(name, row, include) {
  if (!row || !include) return row;
  const out = { ...row };
  if (include.access) out.access = db.caseAccess.filter(a => a.caseId === row.id).map(a => ({ ...a, user: db.user.find(u => u.id === a.userId) }));
  if (include.history) out.history = [];
  return out;
}

function sorted(rows, orderBy) {
  if (!orderBy) return rows;
  const [[k, dir]] = Object.entries(orderBy);
  return [...rows].sort((a, b) => (dir === 'desc' ? -1 : 1) * (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0));
}

function table(name, defaults = () => ({})) {
  const t = () => db[name];
  return {
    findUnique: async ({ where, include }) => { const r = t().find(r => match(r, where)); return r ? withIncludes(name, { ...r }, include) : null; },
    findFirst: async ({ where, orderBy } = {}) => { const r = sorted(t().filter(r => match(r, where)), orderBy)[0]; return r ? { ...r } : null; },
    findMany: async ({ where, skip = 0, take, select, include, orderBy } = {}) => {
      let r = sorted(t().filter(x => match(x, where)), orderBy).slice(skip); if (take) r = r.slice(0, take);
      return r.map(x => include ? withIncludes(name, x, include) : select ? Object.fromEntries(Object.keys(select).filter(k => select[k] && k in x).map(k => [k, x[k]])) : { ...x });
    },
    count: async ({ where } = {}) => t().filter(r => match(r, where)).length,
    create: async ({ data }) => {
      const { access, ...rest } = data;
      const row = { id: `id${++seq}`, createdAt: new Date(Date.now() + seq), ...defaults(), ...rest };
      t().push(row);
      if (access?.create) db.caseAccess.push({ id: `id${++seq}`, caseId: row.id, ...access.create });
      return row;
    },
    update: async ({ where, data }) => {
      const row = t().find(r => match(r, where));
      if (!row) { const e = new Error('Record to update not found'); e.code = 'P2025'; throw e; }
      apply(row, data); return row;
    },
    updateMany: async ({ where, data }) => { const rows = t().filter(r => match(r, where)); rows.forEach(r => apply(r, data)); return { count: rows.length }; },
    upsert: async ({ where, create, update }) => {
      const row = t().find(r => match(r, where));
      if (row) { apply(row, update); return row; }
      const n = { id: `id${++seq}`, createdAt: new Date(), ...create }; t().push(n); return n;
    },
    delete: async ({ where }) => { const i = t().findIndex(r => match(r, where)); if (i < 0) throw new Error('P2025'); return t().splice(i, 1)[0]; },
    deleteMany: async ({ where } = {}) => { const keep = t().filter(r => !match(r, where)); const n = t().length - keep.length; db[name] = keep; return { count: n }; },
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
