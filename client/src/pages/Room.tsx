import { useT } from '../i18n';
import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import useAuthStore from '../stores/authStore';
import { api } from '../lib/api';
import { themes } from '../lib/theme';
import OSINTMapper from '../legacy/OSINTMapper';
import UnlockPrompt from '../components/UnlockPrompt';import { errMessage } from '../lib/errors.ts';


export default function Room() {
  const tr = useT();
  const { id: caseId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuthStore();
  // Lien d'invitation : /room/<id>?invite=<token signé par le serveur>
  const invite = searchParams.get('invite');
  const t = themes.dark;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<any>(null);
  const [status, setStatus] = useState('room.connexion');
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  useEffect(() => {
    if (!user) return;

    const joinAndLoad = async () => {
      try {
        // Step 1: Always call /join first (idempotent - safe to call multiple times)
        // Le token d'invitation n'est utile qu'au premier accès ; ensuite le
        // CaseAccess existe et /join répond alreadyMember.
        setStatus('room.rejoindre');
        await api(`/api/cases/${caseId}/join`, {
          method: 'POST',
          body: JSON.stringify(invite ? { invite } : {}),
        });

        // Step 2: Verify we can load the case
        setStatus('room.chargementGraphe');
        // Enquête chiffrée dont le serveur ne détient pas (ou plus) la clé :
        // la salle serait refusée (4412). On demande le mot de passe d'abord.
        const data = await api(`/api/cases/${caseId}`);
        if (data?.needsUnlock) setNeedsUnlock(true);

        setLoading(false);
      } catch (e) {
        console.error('Room join error:', errMessage(e));
        setError(errMessage(e) || tr('room.echecDefaut'));
        setLoading(false);
      }
    };
    joinAndLoad();
  }, [caseId, user?.id, invite]);

  const handleUnlock = async (password: any) => {
    setUnlockError('');
    try {
      await api(`/api/cases/${caseId}/unlock`, { method: 'POST', body: JSON.stringify({ password }) });
      setNeedsUnlock(false);
    } catch (e) {
      setUnlockError(errMessage(e) || tr('graph.motDePasseIncorrect'));
    }
  };

  if (loading) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: t.bg, color: t.text, fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: 32, height: 32, border: `3px solid ${t.border}`, borderTopColor: t.accent, borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 16px' }} />
          <div style={{ fontSize: 14, color: t.textSecondary }}>{status ? tr(status) : null}</div>
        </div>
      </div>
    );
  }

  if (needsUnlock) {
    return <UnlockPrompt onUnlock={handleUnlock} onCancel={() => navigate('/dashboard')} error={unlockError} />;
  }

  if (error) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: t.bg, color: t.text, fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" }}>
        <div style={{ textAlign: 'center', background: t.surface, border: `1px solid ${t.border}`, borderRadius: 16, padding: 40, maxWidth: 400 }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>🚫</div>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>{tr('room.echecTitre')}</h2>
          <p style={{ color: t.textSecondary, fontSize: 13, marginBottom: 20 }}>{error}</p>
          <button onClick={() => navigate('/dashboard')} style={{ padding: '10px 24px', background: t.accent, color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            Aller au dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <OSINTMapper
      caseId={caseId}
      userName={user?.displayName || user?.username || 'User'}
      userRole={user?.role || 'ANALYST'}
      onQuit={() => navigate('/dashboard')}
      collabMode={true}
    />
  );
}
