import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { issueTicket, consumeTicket, revokeUserTickets } from './wsTicket.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('tickets WebSocket', () => {
  it('un ticket émis est valide pour son enquête', () => {
    const { ticket } = issueTicket('u1', 'c1');
    expect(consumeTicket(ticket, 'c1')).toEqual({ userId: 'u1' });
  });
  it('est réutilisable (reconnexion y-websocket)', () => {
    const { ticket } = issueTicket('u1', 'c1');
    consumeTicket(ticket, 'c1');
    expect(consumeTicket(ticket, 'c1')).toEqual({ userId: 'u1' });
  });
  it('refuse une autre enquête', () => {
    const { ticket } = issueTicket('u1', 'c1');
    expect(consumeTicket(ticket, 'c2')).toBeNull();
  });
  it('refuse un ticket inconnu, vide ou absent', () => {
    expect(consumeTicket('nope', 'c1')).toBeNull();
    expect(consumeTicket('', 'c1')).toBeNull();
    expect(consumeTicket(undefined, 'c1')).toBeNull();
  });
  it('expire après 2 h', () => {
    const { ticket } = issueTicket('u1', 'c1');
    vi.advanceTimersByTime(2 * 3600 * 1000 + 1);
    expect(consumeTicket(ticket, 'c1')).toBeNull();
  });
  it('valide juste avant l’expiration', () => {
    const { ticket } = issueTicket('u1', 'c1');
    vi.advanceTimersByTime(2 * 3600 * 1000 - 1000);
    expect(consumeTicket(ticket, 'c1')).not.toBeNull();
  });
  it('les tickets sont uniques et non devinables', () => {
    const set = new Set(Array.from({ length: 200 }, () => issueTicket('u', 'c').ticket));
    expect(set.size).toBe(200);
    for (const t of set) expect(t.length).toBeGreaterThanOrEqual(32);
  });
  it('revokeUserTickets ne révoque que cet utilisateur', () => {
    const a = issueTicket('u1', 'c1').ticket;
    const b = issueTicket('u1', 'c2').ticket;
    const c = issueTicket('u2', 'c1').ticket;
    revokeUserTickets('u1');
    expect(consumeTicket(a, 'c1')).toBeNull();
    expect(consumeTicket(b, 'c2')).toBeNull();
    expect(consumeTicket(c, 'c1')).toEqual({ userId: 'u2' });
  });
});
