import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { asambleasApi } from '@civiccore/sdk';
import { RefreshCw, Plus, X } from 'lucide-react';

const CATEGORIES = [
  { id: 'feature', label: '✨ Nueva función' },
  { id: 'improvement', label: '🎨 Mejora' },
  { id: 'bug', label: '🛠️ Reporte' },
];

export function ProductMejorasPanel({ isOffline }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [subFilter, setSubFilter] = useState('open');
  const [votingKey, setVotingKey] = useState(null);
  const [feedback, setFeedback] = useState('');

  // Modal rechazo
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  // Modal nueva propuesta
  const [showSuggestModal, setShowSuggestModal] = useState(false);
  const [sugTitle, setSugTitle] = useState('');
  const [sugDesc, setSugDesc] = useState('');
  const [sugCategory, setSugCategory] = useState('feature');
  const [submittingSug, setSubmittingSug] = useState(false);
  const [modalError, setModalError] = useState('');

  const extractErr = (err) =>
    err?.response?.data?.detail || err?.message || 'Ocurrió un error.';

  const loadMejoras = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    try {
      const res = await asambleasApi.getMejoras(forceRefresh);
      setData(res);
    } catch (err) {
      if (forceRefresh) setFeedback(extractErr(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadMejoras(false);
  }, [loadMejoras]);

  const handleVote = async (item, voteType, reason = null) => {
    if (isOffline) return;
    const nextVote = item.my_vote === voteType && voteType !== 'reject' ? 'none' : voteType;
    setVotingKey(item.key);
    setFeedback('');
    try {
      await asambleasApi.votarMejora({
        source: item.source,
        target_id: item.id,
        vote: nextVote,
        reason,
      });
      await loadMejoras(false);
    } catch (err) {
      setFeedback(extractErr(err));
    } finally {
      setVotingKey(null);
    }
  };

  const handlePressReject = (item) => {
    if (item.my_vote === 'reject') {
      handleVote(item, 'none');
      return;
    }
    setRejectTarget(item);
    setRejectReason(item.my_reason || '');
  };

  const confirmReject = async (e) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const item = rejectTarget;
    const reason = rejectReason.trim();
    setRejectTarget(null);
    setRejectReason('');
    await handleVote(item, 'reject', reason || null);
  };

  const handleSubmitSuggestion = async (e) => {
    e.preventDefault();
    setModalError('');
    if (sugTitle.trim().length < 5) {
      setModalError('El título debe tener al menos 5 caracteres.');
      return;
    }
    if (sugDesc.trim().length < 10) {
      setModalError('Describe tu idea con al menos 10 caracteres.');
      return;
    }
    setSubmittingSug(true);
    try {
      await asambleasApi.proponerMejora({
        title: sugTitle.trim(),
        description: sugDesc.trim(),
        category: sugCategory,
      });
      setShowSuggestModal(false);
      setSugTitle('');
      setSugDesc('');
      setSugCategory('feature');
      await loadMejoras(false);
    } catch (err) {
      setModalError(extractErr(err));
    } finally {
      setSubmittingSug(false);
    }
  };

  const openItems = data?.items || [];
  const implItems = data?.implemented || [];
  const displayed = subFilter === 'open' ? openItems : implItems;

  const similarItems = (() => {
    const q = sugTitle.trim().toLowerCase();
    if (q.length < 4) return [];
    const words = q.split(/\s+/).filter((w) => w.length >= 3);
    if (!words.length) return [];
    return openItems
      .filter((it) => {
        const hay = `${it.title} ${it.summary}`.toLowerCase();
        return words.some((w) => hay.includes(w));
      })
      .slice(0, 3);
  })();

  if (loading) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
        Cargando mejoras de la app...
      </div>
    );
  }

  return (
    <div>
      {/* Barra superior */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '0.85rem', flexWrap: 'wrap' }}>
        <div
          style={{
            backgroundColor: 'rgba(251, 191, 36, 0.12)',
            border: '1px solid rgba(251, 191, 36, 0.35)',
            borderRadius: '10px',
            padding: '0.4rem 0.75rem',
            color: '#fde68a',
            fontSize: '0.8rem',
            fontWeight: 700,
          }}
        >
          🔥 Prioritarios: {data?.my_priority_used || 0} / {data?.max_priority_votes || 3}
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={() => loadMejoras(true)}
            disabled={refreshing || isOffline}
            style={{
              padding: '0.45rem 0.65rem',
              borderRadius: '9px',
              backgroundColor: 'rgba(56, 189, 248, 0.10)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              color: '#38bdf8',
              cursor: isOffline ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            disabled={isOffline}
            onClick={() => {
              setModalError('');
              setShowSuggestModal(true);
            }}
            className="btn btn-primary"
            style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            <Plus size={15} />
            <span>Proponer</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          style={{
            backgroundColor: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: '#fca5a5',
            padding: '0.6rem 0.85rem',
            borderRadius: '10px',
            fontSize: '0.82rem',
            marginBottom: '0.85rem',
          }}
        >
          {feedback}
        </div>
      )}

      {/* Sub-pestañas */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '1rem' }}>
        <button
          type="button"
          onClick={() => setSubFilter('open')}
          style={{
            padding: '0.5rem',
            borderRadius: '9px',
            cursor: 'pointer',
            fontSize: '0.8rem',
            fontWeight: 700,
            backgroundColor: subFilter === 'open' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(15, 23, 42, 0.65)',
            border: subFilter === 'open' ? '1px solid rgba(56, 189, 248, 0.45)' : '1px solid rgba(255,255,255,0.07)',
            color: subFilter === 'open' ? '#38bdf8' : '#94a3b8',
          }}
        >
          En votación ({openItems.length})
        </button>
        <button
          type="button"
          onClick={() => setSubFilter('implemented')}
          style={{
            padding: '0.5rem',
            borderRadius: '9px',
            cursor: 'pointer',
            fontSize: '0.8rem',
            fontWeight: 700,
            backgroundColor: subFilter === 'implemented' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(15, 23, 42, 0.65)',
            border: subFilter === 'implemented' ? '1px solid rgba(56, 189, 248, 0.45)' : '1px solid rgba(255,255,255,0.07)',
            color: subFilter === 'implemented' ? '#38bdf8' : '#94a3b8',
          }}
        >
          ✅ Implementadas ({implItems.length})
        </button>
      </div>

      {/* Lista */}
      {displayed.length === 0 ? (
        <div className="glass-card" style={{ padding: '1.75rem', textAlign: 'center' }}>
          <div style={{ color: '#f8fafc', fontWeight: 700, marginBottom: '0.35rem' }}>
            {subFilter === 'open' ? 'Aún no hay mejoras en votación' : 'Aún no hay mejoras cerradas aquí'}
          </div>
          <div style={{ color: '#94a3b8', fontSize: '0.84rem' }}>
            {subFilter === 'open'
              ? '¡Sé el primero en proponer una idea con el botón «+ Proponer»!'
              : 'Cuando se complete una mejora votada, aparecerá aquí.'}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {displayed.map((item) => {
            const isVoting = votingKey === item.key;
            const catLabel =
              item.category === 'bug' ? '🛠️ Reporte' : item.category === 'improvement' ? '🎨 Mejora' : '✨ Función';

            return (
              <div
                key={item.key}
                className="glass-card"
                style={{ padding: '1rem', borderRadius: '14px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '0.5rem' }}>
                  <span style={{ backgroundColor: 'rgba(148, 163, 184, 0.12)', color: '#cbd5e1', fontSize: '0.72rem', fontWeight: 600, padding: '2px 8px', borderRadius: '7px' }}>
                    {item.source === 'github'
                      ? `🐙 GitHub #${item.id}`
                      : `💡 Propuesta de ${item.author_first_name || 'Socio'}`}
                  </span>
                  <span style={{ backgroundColor: 'rgba(99, 102, 241, 0.14)', color: '#a5b4fc', fontSize: '0.72rem', fontWeight: 600, padding: '2px 8px', borderRadius: '7px' }}>
                    {catLabel}
                  </span>
                  <span
                    style={{
                      marginLeft: 'auto',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '7px',
                      color: item.score > 0 ? '#34d399' : item.score < 0 ? '#f87171' : '#94a3b8',
                      backgroundColor: item.score > 0 ? 'rgba(16,185,129,0.12)' : item.score < 0 ? 'rgba(239,68,68,0.12)' : 'rgba(148,163,184,0.08)',
                      border: `1px solid ${item.score > 0 ? 'rgba(16,185,129,0.35)' : item.score < 0 ? 'rgba(239,68,68,0.35)' : 'rgba(148,163,184,0.25)'}`,
                    }}
                  >
                    {item.score > 0 ? `+${item.score}` : item.score} pts
                  </span>
                </div>

                <h3 style={{ margin: '0 0 0.35rem 0', fontSize: '0.98rem', fontWeight: 700, color: '#f8fafc' }}>
                  {item.title}
                </h3>
                <p style={{ margin: '0 0 0.8rem 0', fontSize: '0.84rem', color: '#94a3b8', lineHeight: 1.5 }}>
                  {item.summary}
                </p>

                {subFilter === 'open' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                    <button
                      type="button"
                      disabled={isVoting || isOffline}
                      onClick={() => handleVote(item, 'priority')}
                      style={{
                        padding: '0.5rem 0.35rem',
                        borderRadius: '9px',
                        cursor: isOffline ? 'not-allowed' : 'pointer',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        backgroundColor: item.my_vote === 'priority' ? 'rgba(251, 191, 36, 0.16)' : 'rgba(15, 23, 42, 0.65)',
                        border: item.my_vote === 'priority' ? '1px solid rgba(251, 191, 36, 0.5)' : '1px solid rgba(255,255,255,0.09)',
                        color: item.my_vote === 'priority' ? '#fbbf24' : '#cbd5e1',
                      }}
                    >
                      🔥 Prioritario ({item.counts.priority})
                    </button>
                    <button
                      type="button"
                      disabled={isVoting || isOffline}
                      onClick={() => handleVote(item, 'support')}
                      style={{
                        padding: '0.5rem 0.35rem',
                        borderRadius: '9px',
                        cursor: isOffline ? 'not-allowed' : 'pointer',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        backgroundColor: item.my_vote === 'support' ? 'rgba(16, 185, 129, 0.16)' : 'rgba(15, 23, 42, 0.65)',
                        border: item.my_vote === 'support' ? '1px solid rgba(16, 185, 129, 0.5)' : '1px solid rgba(255,255,255,0.09)',
                        color: item.my_vote === 'support' ? '#34d399' : '#cbd5e1',
                      }}
                    >
                      👍 A favor ({item.counts.support})
                    </button>
                    <button
                      type="button"
                      disabled={isVoting || isOffline}
                      onClick={() => handlePressReject(item)}
                      style={{
                        padding: '0.5rem 0.35rem',
                        borderRadius: '9px',
                        cursor: isOffline ? 'not-allowed' : 'pointer',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        backgroundColor: item.my_vote === 'reject' ? 'rgba(239, 68, 68, 0.16)' : 'rgba(15, 23, 42, 0.65)',
                        border: item.my_vote === 'reject' ? '1px solid rgba(239, 68, 68, 0.5)' : '1px solid rgba(255,255,255,0.09)',
                        color: item.my_vote === 'reject' ? '#f87171' : '#cbd5e1',
                      }}
                    >
                      👎 No ({item.counts.reject})
                    </button>
                  </div>
                )}

                {item.my_vote === 'reject' && item.my_reason && (
                  <div style={{ color: '#fca5a5', fontSize: '0.76rem', fontStyle: 'italic', marginTop: '0.55rem' }}>
                    Tu motivo: «{item.my_reason}»
                  </div>
                )}

                {data?.is_dev_team && item.reject_reasons && item.reject_reasons.length > 0 && (
                  <div style={{ marginTop: '0.65rem', backgroundColor: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: '8px', padding: '0.5rem 0.65rem' }}>
                    <div style={{ color: '#fca5a5', fontSize: '0.72rem', fontWeight: 700, marginBottom: '3px' }}>
                      Motivos de rechazo (solo equipo):
                    </div>
                    {item.reject_reasons.map((r, i) => (
                      <div key={i} style={{ color: '#fecaca', fontSize: '0.74rem' }}>• {r.reason}</div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal motivo rechazo */}
      {rejectTarget &&
        createPortal(
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(2,6,23,0.78)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
            onClick={(e) => { if (e.target === e.currentTarget) setRejectTarget(null); }}
          >
            <form
              onSubmit={confirmReject}
              className="glass-card animate-slide-up"
              style={{ width: '100%', maxWidth: '420px', padding: '1.35rem', borderRadius: '16px', backgroundColor: 'var(--bg-secondary)', border: '1px solid rgba(148,163,184,0.2)' }}
            >
              <h3 style={{ margin: '0 0 0.35rem 0', fontSize: '1.02rem', color: '#f8fafc' }}>
                👎 ¿Por qué consideras que no conviene?
              </h3>
              <p style={{ margin: '0 0 0.85rem 0', fontSize: '0.82rem', color: '#94a3b8' }}>
                {rejectTarget.title}
              </p>
              <textarea
                className="form-input"
                rows={3}
                maxLength={400}
                placeholder="Ej. Complicaría la pantalla principal o no lo necesitamos (opcional)..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                style={{ width: '100%', marginBottom: '0.9rem' }}
              />
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" onClick={() => setRejectTarget(null)} className="btn btn-secondary" style={{ flex: 1 }}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1, backgroundColor: '#ef4444' }}>
                  Confirmar voto
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Modal proponer mejora */}
      {showSuggestModal &&
        createPortal(
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(2,6,23,0.78)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
            onClick={(e) => { if (e.target === e.currentTarget) setShowSuggestModal(false); }}
          >
            <form
              onSubmit={handleSubmitSuggestion}
              className="glass-card animate-slide-up"
              style={{ width: '100%', maxWidth: '440px', maxHeight: '88vh', overflowY: 'auto', padding: '1.35rem', borderRadius: '16px', backgroundColor: 'var(--bg-secondary)', border: '1px solid rgba(148,163,184,0.2)' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#f8fafc' }}>💡 Proponer una Mejora</h3>
                <button type="button" onClick={() => setShowSuggestModal(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                  <X size={20} />
                </button>
              </div>

              {modalError && (
                <div style={{ backgroundColor: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', padding: '0.55rem 0.75rem', borderRadius: '8px', fontSize: '0.8rem', marginBottom: '0.8rem' }}>
                  {modalError}
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Tipo</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                  {CATEGORIES.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSugCategory(c.id)}
                      style={{
                        padding: '0.45rem',
                        borderRadius: '8px',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        backgroundColor: sugCategory === c.id ? 'var(--accent-primary, #3b82f6)' : 'rgba(15,23,42,0.65)',
                        border: '1px solid rgba(255,255,255,0.1)',
                        color: sugCategory === c.id ? '#fff' : '#94a3b8',
                      }}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Título breve *</label>
                <input
                  type="text"
                  className="form-input"
                  maxLength={200}
                  placeholder="Ej. Recordatorio de fecha de pago por WhatsApp"
                  value={sugTitle}
                  onChange={(e) => setSugTitle(e.target.value)}
                  required
                />
              </div>

              {similarItems.length > 0 && (
                <div style={{ backgroundColor: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.35)', borderRadius: '10px', padding: '0.6rem 0.75rem', marginBottom: '0.85rem' }}>
                  <div style={{ color: '#fde68a', fontSize: '0.76rem', fontWeight: 700, marginBottom: '3px' }}>
                    ¿Quizás ya existe esta idea?
                  </div>
                  {similarItems.map((s) => (
                    <div key={s.key} style={{ color: '#cbd5e1', fontSize: '0.76rem' }}>• {s.title}</div>
                  ))}
                </div>
              )}

              <div className="form-group">
                <label className="form-label">¿Cómo ayudaría a la mutual? *</label>
                <textarea
                  className="form-input"
                  rows={4}
                  maxLength={1500}
                  placeholder="Describe brevemente qué problema resuelve o cómo te gustaría que funcione..."
                  value={sugDesc}
                  onChange={(e) => setSugDesc(e.target.value)}
                  required
                  style={{ width: '100%' }}
                />
              </div>

              <button type="submit" className="btn btn-primary w-full" style={{ padding: '0.7rem' }} disabled={submittingSug}>
                {submittingSug ? 'Publicando...' : 'Publicar para votación'}
              </button>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}

export default ProductMejorasPanel;

