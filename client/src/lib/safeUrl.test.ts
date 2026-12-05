import { describe, it, expect } from 'vitest';
import { safeUrl } from './safeUrl.ts';

describe('safeUrl', () => {
  it('accepte chemins relatifs, http(s) et images data:', () => {
    expect(safeUrl('/api/uploads/abc.png')).toBe('/api/uploads/abc.png');
    expect(safeUrl('https://exemple.fr/a')).toBe('https://exemple.fr/a');
    expect(safeUrl('http://exemple.fr')).toBe('http://exemple.fr');
    expect(safeUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });
  it('refuse javascript:, data:text et schémas inconnus, quelle que soit la casse ou les espaces', () => {
    for (const u of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', '\tjavascript:alert(1)', 'data:text/html,<script>', 'vbscript:x', '//evil.example/x', 'ftp://x', '']) {
      expect(safeUrl(u)).toBeUndefined();
    }
    expect(safeUrl(null)).toBeUndefined();
    expect(safeUrl({} as unknown as string)).toBeUndefined();
  });
});
