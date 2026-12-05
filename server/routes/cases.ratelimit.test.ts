import type { TestServer } from '../testing/http.ts';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'om-rl-'));
process.env.DATA_DIR = tmp;
vi.mock('@prisma/client', async () => (await import('../testing/fakePrisma.ts')).prismaMock());
vi.mock('../ws/yjs.ts', () => ({ closeYjsRoom: () => 0, reconnectYjsUser: () => 0, resumeRoom: async () => true }));
vi.mock('../ws/custom.ts', () => ({ expulserDeLaSalle: () => 0 }));
const { reset } = await import('../testing/fakePrisma.ts');
const { serve, addUser, addCase } = await import('../testing/http.ts');
const router = (await import('./cases.ts')).default;

let s: TestServer;
beforeAll(async () => { s = await serve('/api/cases', router); });
afterAll(async () => { await s.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(reset);

describe('limitation des tentatives de déverrouillage', () => {
  it('répond 429 après 20 essais', async () => {
    const owner = addUser(); const c = addCase(owner.id, { encrypted: true });
    let last: Awaited<ReturnType<TestServer['call']>> | undefined;
    for (let i = 0; i < 25; i++) last = await s.call('POST', `/api/cases/${c.id}/unlock`, { as: owner, body: { password: 'faux' } });
    expect(last!.status).toBe(429);
  });
});
