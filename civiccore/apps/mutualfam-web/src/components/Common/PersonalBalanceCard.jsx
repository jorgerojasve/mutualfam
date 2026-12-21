import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { membershipApi, useAuthStore } from '@civiccore/sdk';
import {
  Wallet,
  RefreshCw,
  ArrowDownCircle,
  ArrowUpCircle,
  HandCoins,
  Sparkles,
  X,
} from 'lucide-react';

function formatVE(num) {
  const n = Number(num || 0);
  if (!Number.isFinite(n)) return '0,00';
  const [intPart, decPart] = Math.abs(n).toFixed(2).split('.');
  const withDots = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '-' : ''}${withDots},${decPart}`;
}

const BUCKET_META = [
  {
    key: 'me_deben',
    label: 'Me deben',
    subtitle: 'Por cobrar',
    Icon: ArrowDownCircle,
    color: '#34d399',
    bg: 'rgba(16, 185, 129, 0.10)',
    border: 'rgba(16, 185, 129, 0.30)',
    emptyText: 'Nadie mantiene deudas pendientes contigo en este momento.',
  },
  {
    key: 'debo',
    label: 'Debo',
    subtitle: 'Por devolver',
    Icon: ArrowUpCircle,
    color: '#fb923c',
    bg: 'rgba(251, 146, 60, 0.10)',
    border: 'rgba(251, 146, 60, 0.30)',
    emptyText: '¡Estás solvente! No tienes préstamos ni reembolsos pendientes por pagar.',
  },
  {
    key: 'prometi_pagar',
    label: 'Prometí pagar',
    subtitle: 'Mis compromisos',
    Icon: HandCoins,
    color: '#fbbf24',
    bg: 'rgba(251, 191, 36, 0.10)',
    border: 'rgba(251, 191, 36, 0.30)',
    emptyText: 'No tienes promesas de aporte pendientes de transferir.',
  },
  {
    key: 'por_recibir',
    label: 'Por recibir',
    subtitle: 'Me prometieron',
    Icon: Sparkles,
    color: '#38bdf8',
    bg: 'rgba(56, 189, 248, 0.10)',
    border: 'rgba(56, 189, 248, 0.30)',
    emptyText: 'No tienes promesas entrantes pendientes de recibir o validar.',
  },
];

export function PersonalBalanceCard() {
  const navigate = useNavigate();
  const { activeOrg, organizations, selectOrg, isOffline } = useAuthStore();
  const [scope, setScope] = useState('active_org');
  const [balance, setBalance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedBucketKey, setSelectedBucketKey] = useState(null);

  const cacheKey = `cached_personal_balance_${scope === 'active_org' ? (activeOrg?.id || 'none') : 'all'}`;

  const loadBalance = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        if (!isManual) {
          try {
            const raw = localStorage.getItem(cacheKey);
            if (raw) {
              setBalance(JSON.parse(raw));
              setLoading(false);
            }
          } catch (_) {}
        }
        const live = await membershipApi.getPersonalBalance(scope);
        if (live) {
          setBalance(live);
          try {
            localStorage.setItem(cacheKey, JSON.stringify(live));
          } catch (_) {}
        }
      } catch (_) {
        // En desconexión mantenemos caché local
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [cacheKey, scope]
  );

  useEffect(() => {
    loadBalance(false);
  }, [loadBalance, activeOrg?.id]);

  const orgsCount = Math.max(organizations?.length || 0, balance?.organizations_count || 0);
  const bcvRate = Number(balance?.bcv_rate || 36.8);
  const netUsd = Number(balance?.net_debt_position_usd || 0);

  const handleOpenItem = async (item) => {
    setSelectedBucketKey(null);
    if (!item) return;
    try {
      if (
        item.organization_id &&
        String(activeOrg?.id || '') !== String(item.organization_id) &&
        Array.isArray(organizations)
      ) {
        const targetOrg = organizations.find((o) => String(o.id) === String(item.organization_id));
        if (targetOrg && typeof selectOrg === 'function') {
          await selectOrg(targetOrg);
        }
      }
    } catch (_) {}
    navigate(item.source === 'colecta' ? '/funds' : '/loans');
  };

  const selectedMeta = BUCKET_META.find((b) => b.key === selectedBucketKey) || null;
  const selectedBucket = selectedBucketKey && balance ? balance[selectedBucketKey] : null;
  const loanItems = (selectedBucket?.items || []).filter((i) => i.source === 'loan');
  const colectaItems = (selectedBucket?.items || []).filter((i) => i.source === 'colecta');

  return (
    <div className="profile-card">
      {/* Cabecera */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
        <div className="profile-card-header" style={{ marginBottom: 0 }}>
          <Wallet size={20} style={{ color: '#34d399' }} />
          <h2 className="profile-card-title">Mi Balance Personal</h2>
        </div>
        <button
          type="button"
          onClick={() => loadBalance(true)}
          disabled={refreshing || isOffline}
          title="Actualizar balance"
          style={{
            padding: '6px',
            borderRadius: '8px',
            backgroundColor: 'rgba(56, 189, 248, 0.10)',
            border: '1px solid rgba(56, 189, 248, 0.25)',
            color: isOffline ? '#64748b' : '#38bdf8',
            cursor: isOffline ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Selector Esta mutual / Todas mis mutuales */}
      {orgsCount > 1 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '4px',
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            borderRadius: '10px',
            padding: '3px',
            marginBottom: '0.85rem',
          }}
        >
          <button
            type="button"
            onClick={() => setScope('active_org')}
            style={{
              padding: '0.45rem 0.5rem',
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '0.78rem',
              fontWeight: scope === 'active_org' ? 700 : 600,
              backgroundColor: scope === 'active_org' ? 'var(--accent-primary, #3b82f6)' : 'transparent',
              color: scope === 'active_org' ? '#fff' : '#94a3b8',
            }}
          >
            Esta mutual
          </button>
          <button
            type="button"
            onClick={() => setScope('all_orgs')}
            style={{
              padding: '0.45rem 0.5rem',
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '0.78rem',
              fontWeight: scope === 'all_orgs' ? 700 : 600,
              backgroundColor: scope === 'all_orgs' ? 'var(--accent-primary, #3b82f6)' : 'transparent',
              color: scope === 'all_orgs' ? '#fff' : '#94a3b8',
            }}
          >
            Todas mis mutuales ({orgsCount})
          </button>
        </div>
      )}

      {loading && !balance ? (
        <div style={{ padding: '1.5rem 0', textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>
          Calculando tu balance...
        </div>
      ) : (
        <>
          {/* Cuadrícula 2x2 */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
            {BUCKET_META.map((meta) => {
              const IconComp = meta.Icon;
              const data = balance?.[meta.key] || { total_usd: 0, in_validation_usd: 0, count: 0 };
              const totalUsd = Number(data.total_usd || 0);
              const totalBs = totalUsd * bcvRate;
              const inVal = Number(data.in_validation_usd || 0);

              return (
                <button
                  key={meta.key}
                  type="button"
                  onClick={() => setSelectedBucketKey(meta.key)}
                  style={{
                    textAlign: 'left',
                    backgroundColor: meta.bg,
                    border: `1px solid ${meta.border}`,
                    borderRadius: '12px',
                    padding: '0.75rem',
                    cursor: 'pointer',
                    transition: 'transform 0.12s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: meta.color, fontSize: '0.76rem', fontWeight: 700 }}>
                      <IconComp size={15} />
                      <span>{meta.label}</span>
                    </span>
                    {data.count > 0 && (
                      <span
                        style={{
                          padding: '1px 6px',
                          borderRadius: '8px',
                          border: `1px solid ${meta.border}`,
                          backgroundColor: 'rgba(15, 23, 42, 0.5)',
                          color: meta.color,
                          fontSize: '0.68rem',
                          fontWeight: 700,
                        }}
                      >
                        {data.count}
                      </span>
                    )}
                  </div>

                  <div style={{ color: '#f8fafc', fontSize: '1.15rem', fontWeight: 800 }}>
                    ${formatVE(totalUsd)}
                  </div>
                  <div style={{ color: '#94a3b8', fontSize: '0.72rem', marginTop: '2px' }}>
                    ≈ Bs. {formatVE(totalBs)}
                  </div>

                  {inVal > 0 ? (
                    <div style={{ color: '#fde68a', fontSize: '0.68rem', fontWeight: 600, marginTop: '6px' }}>
                      ⏳ ${formatVE(inVal)} en validación
                    </div>
                  ) : (
                    <div style={{ color: '#64748b', fontSize: '0.68rem', marginTop: '6px' }}>
                      {data.count > 0 ? 'Ver desglose ›' : meta.subtitle}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Barra inferior: Posición neta */}
          <div
            style={{
              marginTop: '0.85rem',
              paddingTop: '0.75rem',
              borderTop: '1px solid rgba(255,255,255,0.06)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <div style={{ color: '#cbd5e1', fontSize: '0.78rem', fontWeight: 600 }}>
                Posición neta (Me deben − Debo)
              </div>
              <div style={{ color: '#64748b', fontSize: '0.7rem', marginTop: '2px' }}>
                Ref. BCV: Bs. {formatVE(bcvRate)} / USD
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div
                style={{
                  fontSize: '1.02rem',
                  fontWeight: 800,
                  color: netUsd > 0.009 ? '#34d399' : netUsd < -0.009 ? '#fb923c' : '#cbd5e1',
                }}
              >
                {netUsd > 0.009 ? '+' : netUsd < -0.009 ? '-' : ''}${formatVE(Math.abs(netUsd))}
              </div>
              <div style={{ color: '#94a3b8', fontSize: '0.72rem' }}>
                {netUsd < -0.009 ? '-' : ''}Bs. {formatVE(Math.abs(netUsd) * bcvRate)}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Modal Portal de Desglose */}
      {selectedMeta &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              backgroundColor: 'rgba(2, 6, 23, 0.78)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedBucketKey(null);
            }}
          >
            <div
              className="glass-card animate-slide-up"
              style={{
                width: '100%',
                maxWidth: '440px',
                maxHeight: '86vh',
                display: 'flex',
                flexDirection: 'column',
                padding: '1.35rem',
                borderRadius: '16px',
                backgroundColor: 'var(--bg-secondary)',
                border: '1px solid rgba(148, 163, 184, 0.2)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                  <selectedMeta.Icon size={22} color={selectedMeta.color} />
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#f8fafc' }}>
                      {selectedMeta.label}
                    </h3>
                    <div style={{ color: '#94a3b8', fontSize: '0.76rem', marginTop: '2px' }}>
                      Total: ${formatVE(selectedBucket?.total_usd || 0)} USD (≈ Bs. {formatVE((selectedBucket?.total_usd || 0) * bcvRate)})
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBucketKey(null)}
                  style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Resumen Préstamos vs Colectas */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.95rem' }}>
                <div
                  style={{
                    backgroundColor: 'rgba(15, 23, 42, 0.65)',
                    borderRadius: '10px',
                    padding: '0.5rem 0.7rem',
                    border: '1px solid rgba(255,255,255,0.07)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '0.8rem',
                  }}
                >
                  <span style={{ color: '#94a3b8', fontWeight: 600 }}>🤝 Préstamos</span>
                  <strong style={{ color: '#f8fafc' }}>${formatVE(selectedBucket?.loans_usd || 0)}</strong>
                </div>
                <div
                  style={{
                    backgroundColor: 'rgba(15, 23, 42, 0.65)',
                    borderRadius: '10px',
                    padding: '0.5rem 0.7rem',
                    border: '1px solid rgba(255,255,255,0.07)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '0.8rem',
                  }}
                >
                  <span style={{ color: '#94a3b8', fontWeight: 600 }}>🐮 Colectas</span>
                  <strong style={{ color: '#f8fafc' }}>${formatVE(selectedBucket?.colectas_usd || 0)}</strong>
                </div>
              </div>

              <div style={{ overflowY: 'auto', flex: 1 }}>
                {(!selectedBucket?.items || selectedBucket.items.length === 0) ? (
                  <div style={{ padding: '1.5rem 0.75rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.84rem', lineHeight: 1.5 }}>
                    {selectedMeta.emptyText}
                  </div>
                ) : (
                  <>
                    {loanItems.length > 0 && (
                      <div style={{ marginBottom: '0.85rem' }}>
                        <div style={{ color: '#cbd5e1', fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>
                          🤝 Préstamos ({loanItems.length})
                        </div>
                        {loanItems.map((item, idx) => (
                          <button
                            key={`loan-${item.entity_id}-${idx}`}
                            type="button"
                            onClick={() => handleOpenItem(item)}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              backgroundColor: 'rgba(15, 23, 42, 0.55)',
                              border: '1px solid rgba(255,255,255,0.06)',
                              borderRadius: '10px',
                              padding: '0.7rem',
                              marginBottom: '0.45rem',
                              cursor: 'pointer',
                            }}
                          >
                            <div style={{ minWidth: 0, flex: 1, marginRight: '0.7rem' }}>
                              <div style={{ color: '#f8fafc', fontSize: '0.88rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.title}
                              </div>
                              <div style={{ color: '#94a3b8', fontSize: '0.76rem', marginTop: '2px' }}>
                                👤 {item.counterparty}
                                {scope === 'all_orgs' ? ` · ${item.organization_name}` : ''}
                              </div>
                              <div style={{ color: '#38bdf8', fontSize: '0.72rem', marginTop: '2px' }}>
                                {item.status_label}
                              </div>
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <div style={{ color: selectedMeta.color, fontSize: '0.95rem', fontWeight: 800 }}>
                                ${formatVE(item.amount_usd)}
                              </div>
                              <div style={{ color: '#64748b', fontSize: '0.7rem', marginTop: '2px', fontWeight: 600 }}>
                                Ir ›
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}

                    {colectaItems.length > 0 && (
                      <div>
                        <div style={{ color: '#cbd5e1', fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.4rem' }}>
                          🐮 Colectas ({colectaItems.length})
                        </div>
                        {colectaItems.map((item, idx) => (
                          <button
                            key={`col-${item.entity_id}-${idx}`}
                            type="button"
                            onClick={() => handleOpenItem(item)}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              backgroundColor: 'rgba(15, 23, 42, 0.55)',
                              border: '1px solid rgba(255,255,255,0.06)',
                              borderRadius: '10px',
                              padding: '0.7rem',
                              marginBottom: '0.45rem',
                              cursor: 'pointer',
                            }}
                          >
                            <div style={{ minWidth: 0, flex: 1, marginRight: '0.7rem' }}>
                              <div style={{ color: '#f8fafc', fontSize: '0.88rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.title}
                              </div>
                              <div style={{ color: '#94a3b8', fontSize: '0.76rem', marginTop: '2px' }}>
                                👤 {item.counterparty}
                                {scope === 'all_orgs' ? ` · ${item.organization_name}` : ''}
                              </div>
                              <div style={{ color: '#38bdf8', fontSize: '0.72rem', marginTop: '2px' }}>
                                {item.status_label}
                              </div>
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <div style={{ color: selectedMeta.color, fontSize: '0.95rem', fontWeight: 800 }}>
                                ${formatVE(item.amount_usd)}
                              </div>
                              <div style={{ color: '#64748b', fontSize: '0.7rem', marginTop: '2px', fontWeight: 600 }}>
                                Ir ›
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default PersonalBalanceCard;

