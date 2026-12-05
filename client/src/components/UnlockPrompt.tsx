import { useT } from '../i18n';
import React, { useState } from 'react';
import { themes } from '../lib/theme';

/**
 * Écran de saisie du mot de passe d'une enquête chiffrée.
 * Partagé par /case/:id et /room/:id : la seconde l'ignorait, d'où une enquête
 * chiffrée impossible à ouvrir depuis un lien de salle une fois la clé perdue.
 */
export default function UnlockPrompt({ onUnlock, onCancel, error }: { onUnlock: (password: string) => void | Promise<void>; onCancel: () => void; error?: string | null }) {
  const tr = useT();
  const t = themes.dark;
  const [password, setPassword] = useState('');
  const go = () => { if (password) onUnlock(password); };
  return (
    <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: t.bg, color: t.text, fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" }}>
      <div style={{ textAlign: 'center', background: t.surface, border: `1px solid ${t.border}`, borderRadius: 16, padding: 40, maxWidth: 400, width: '90%' }}>
        <div style={{ fontSize: 48, marginBottom: 12 }}>🔐</div>
        <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>{tr('graph.chiffree')}</h2>
        <p style={{ color: t.textSecondary, fontSize: 13, marginBottom: 20 }}>
          {tr('graph.chiffreeDescription')}
        </p>
        <input
          type="password" value={password}
          onChange={e => setPassword(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && go()}
          placeholder={tr('graph.motDePasse')}
          style={{ width: '100%', padding: '10px 14px', background: t.surfaceAlt, border: `1px solid ${t.border}`, borderRadius: 8, color: t.text, fontSize: 14, marginBottom: 12, outline: 'none', boxSizing: 'border-box' }}
          autoFocus
        />
        {error && <p style={{ color: '#ef4444', fontSize: 12, marginBottom: 12 }}>{error}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
          <button onClick={onCancel} style={{ padding: '10px 20px', background: t.surfaceAlt, border: `1px solid ${t.border}`, borderRadius: 8, color: t.textSecondary, cursor: 'pointer', fontSize: 13 }}>
            {tr('graph.retour')}
          </button>
          <button onClick={go} disabled={!password} style={{ padding: '10px 20px', background: password ? t.accent : t.border, color: password ? '#fff' : t.textMuted, border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: password ? 'pointer' : 'not-allowed' }}>
            {tr('graph.deverrouiller')}
          </button>
        </div>
      </div>
    </div>
  );
}
