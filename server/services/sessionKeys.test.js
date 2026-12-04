import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getSessionKey, setSessionKey, clearSessionKeys, getAnySessionKey } from './sessionKeys.js';

const H = 60 * 60 * 1000;
beforeEach(() => { vi.useFakeTimers(); clearSessionKeys('c1'); clearSessionKeys('c2'); });
afterEach(() => vi.useRealTimers());

describe('clés de session des enquêtes chiffrées', () => {
  it('retrouve la clé posée', () => {
    setSessionKey('c1', 'u1', 'pw');
    expect(getSessionKey('c1', 'u1')).toBe('pw');
  });
  it('null si inconnue', () => {
    expect(getSessionKey('c1', 'u1')).toBeNull();
    expect(getSessionKey('zz', 'u1')).toBeNull();
  });
  it('isole les utilisateurs et les enquêtes', () => {
    setSessionKey('c1', 'u1', 'a'); setSessionKey('c2', 'u1', 'b');
    expect(getSessionKey('c1', 'u2')).toBeNull();
    expect(getSessionKey('c2', 'u1')).toBe('b');
  });
  it('expire après 2 h sans usage', () => {
    setSessionKey('c1', 'u1', 'pw');
    vi.advanceTimersByTime(2 * H + 1);
    expect(getSessionKey('c1', 'u1')).toBeNull();
  });
  it('reste valide juste avant l’expiration', () => {
    setSessionKey('c1', 'u1', 'pw');
    vi.advanceTimersByTime(2 * H - 1000);
    expect(getSessionKey('c1', 'u1')).toBe('pw');
  });
  it('chaque lecture prolonge la clé', () => {
    setSessionKey('c1', 'u1', 'pw');
    for (let i = 0; i < 5; i++) { vi.advanceTimersByTime(1.5 * H); expect(getSessionKey('c1', 'u1')).toBe('pw'); }
  });
  it('setSessionKey remplace et réinitialise le délai', () => {
    setSessionKey('c1', 'u1', 'old');
    vi.advanceTimersByTime(1.9 * H);
    setSessionKey('c1', 'u1', 'new');
    vi.advanceTimersByTime(1.9 * H);
    expect(getSessionKey('c1', 'u1')).toBe('new');
  });
  it('clearSessionKeys retire tous les utilisateurs de l’enquête seulement', () => {
    setSessionKey('c1', 'u1', 'a'); setSessionKey('c1', 'u2', 'a'); setSessionKey('c2', 'u1', 'b');
    clearSessionKeys('c1');
    expect(getSessionKey('c1', 'u1')).toBeNull();
    expect(getSessionKey('c1', 'u2')).toBeNull();
    expect(getSessionKey('c2', 'u1')).toBe('b');
  });
  it('getAnySessionKey : n’importe quel utilisateur valide', () => {
    expect(getAnySessionKey('c1')).toBeNull();
    setSessionKey('c1', 'u1', 'pw');
    expect(getAnySessionKey('c1')).toBe('pw');
  });
  it('getAnySessionKey saute les clés expirées', () => {
    setSessionKey('c1', 'u1', 'vieux');
    vi.advanceTimersByTime(2 * H + 1);
    setSessionKey('c1', 'u2', 'frais');
    expect(getAnySessionKey('c1')).toBe('frais');
  });
  it('getAnySessionKey null quand tout a expiré', () => {
    setSessionKey('c1', 'u1', 'pw');
    vi.advanceTimersByTime(2 * H + 1);
    expect(getAnySessionKey('c1')).toBeNull();
  });
});
