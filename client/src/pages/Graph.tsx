import { useT } from '../i18n';
import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import useAuthStore from '../stores/authStore';
import { api } from '../lib/api';
import { themes } from '../lib/theme';
import OSINTMapper from '../legacy/OSINTMapper';
import UnlockPrompt from '../components/UnlockPrompt';import { errMessage } from '../lib/errors.ts';


export default function Graph() {
  const tr = useT();
  const { id: caseId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const t = themes.dark;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<any>(null);
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const [caseData, setCaseData] = useState<any>(null);

  useEffect(() => {
    api(`/api/cases/${caseId}`)
      .then(data => {
        if (data.needsUnlock) {
          setNeedsUnlock(true);
          setLoading(false);
        } else {
          setCaseData(data);
          setLoading(false);
        }
      })
      .catch(e => { setError(e.message); setLoading(false); });
  }, [caseId]);

  const handleUnlock = async (password: any) => {
    setUnlockError('');
    try {
      const data = await api(`/api/cases/${caseId}/unlock`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      // Reload full case data now that we have a session key
      const fullData = await api(`/api/cases/${caseId}`);
      setCaseData(fullData);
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
          <div style={{ fontSize: 14, color: t.textSecondary }}>{tr('graph.chargement')}</div>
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
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>{tr('graph.erreur')}</h2>
          <p style={{ color: t.textSecondary, fontSize: 13, marginBottom: 20 }}>{error}</p>
          <button onClick={() => navigate('/dashboard')} style={{ padding: '10px 24px', background: t.accent, color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            {tr('graph.retourTableauBord')}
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
      // Session SOLO, explicitement. La prop était simplement absente, ce qui
      // donnait le même résultat par accident - mais illisible : rien ne
      // distinguait « pas de collaboration ici » d'un oubli. Or c'est ce
      // chemin que le tableau de bord empruntait, donc ouvrir une enquête
      // n'ouvrait AUCUNE socket : ni curseurs, ni présence, ni synchronisation.
      collabMode={false}
    />
  );
}
