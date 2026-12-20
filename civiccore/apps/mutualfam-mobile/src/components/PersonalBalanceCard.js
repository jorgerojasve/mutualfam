import React, { useState, useEffect, useCallback, useContext } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { authApi } from '../api/client';
import { OrgContext } from '../context/OrgContext';
import theme from '../utils/theme';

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
    icon: 'arrow-down-circle-outline',
    color: '#34d399',
    bg: 'rgba(16, 185, 129, 0.10)',
    border: 'rgba(16, 185, 129, 0.30)',
    emptyText: 'Nadie mantiene deudas pendientes contigo en este momento.',
  },
  {
    key: 'debo',
    label: 'Debo',
    subtitle: 'Por devolver',
    icon: 'arrow-up-circle-outline',
    color: '#fb923c',
    bg: 'rgba(251, 146, 60, 0.10)',
    border: 'rgba(251, 146, 60, 0.30)',
    emptyText: '¡Estás solvente! No tienes préstamos ni reembolsos pendientes por pagar.',
  },
  {
    key: 'prometi_pagar',
    label: 'Prometí pagar',
    subtitle: 'Mis compromisos',
    icon: 'hand-right-outline',
    color: '#fbbf24',
    bg: 'rgba(251, 191, 36, 0.10)',
    border: 'rgba(251, 191, 36, 0.30)',
    emptyText: 'No tienes promesas de aporte pendientes de transferir.',
  },
  {
    key: 'por_recibir',
    label: 'Por recibir',
    subtitle: 'Me prometieron',
    icon: 'sparkles-outline',
    color: '#38bdf8',
    bg: 'rgba(56, 189, 248, 0.10)',
    border: 'rgba(56, 189, 248, 0.30)',
    emptyText: 'No tienes promesas entrantes pendientes de recibir o validar.',
  },
];

export default function PersonalBalanceCard({ navigation }) {
  const { activeOrg, organizations, selectOrg, isOffline } = useContext(OrgContext);
  const [scope, setScope] = useState('active_org'); // 'active_org' | 'all_orgs'
  const [balance, setBalance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedBucketKey, setSelectedBucketKey] = useState(null);

  const cacheKey = `cached_personal_balance_${scope === 'active_org' ? (activeOrg?.id || 'none') : 'all'}`;

  const loadBalance = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        const cached = await AsyncStorage.getItem(cacheKey);
        if (cached && !isManual) {
          try {
            setBalance(JSON.parse(cached));
            setLoading(false);
          } catch (_) {}
        }
        const live = await authApi.getPersonalBalance(scope);
        if (live) {
          setBalance(live);
          await AsyncStorage.setItem(cacheKey, JSON.stringify(live)).catch(() => {});
        }
      } catch (_) {
        // En modo offline conservamos el último balance cacheado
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

  // Refrescar automáticamente cada vez que el usuario entra a la pestaña Perfil
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== 'function') return;
    const unsubscribe = navigation.addListener('focus', () => {
      loadBalance(false);
    });
    return unsubscribe;
  }, [navigation, loadBalance]);

  const orgsCount = Math.max(organizations?.length || 0, balance?.organizations_count || 0);
  const bcvRate = Number(balance?.bcv_rate || 36.8);
  const netUsd = Number(balance?.net_debt_position_usd || 0);

  const handleOpenItem = async (item) => {
    setSelectedBucketKey(null);
    if (!item || !navigation) return;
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
      const targetTab = item.source === 'colecta' ? 'Fondos' : 'Préstamos';
      navigation.navigate(targetTab, {
        focusEntityId: item.entity_id,
        focusEntityType: item.source,
        _notifTs: Date.now(),
      });
    } catch (_) {}
  };

  const selectedMeta = BUCKET_META.find((b) => b.key === selectedBucketKey) || null;
  const selectedBucket = selectedBucketKey && balance ? balance[selectedBucketKey] : null;
  const loanItems = (selectedBucket?.items || []).filter((i) => i.source === 'loan');
  const colectaItems = (selectedBucket?.items || []).filter((i) => i.source === 'colecta');

  return (
    <View style={styles.card}>
      {/* Cabecera */}
      <View style={styles.headerRow}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
          <Ionicons name="wallet-outline" size={20} color="#34d399" style={{ marginRight: 8 }} />
          <Text style={styles.cardTitle}>Mi Balance Personal</Text>
        </View>
        <TouchableOpacity
          onPress={() => loadBalance(true)}
          disabled={refreshing || isOffline}
          style={styles.refreshBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          {refreshing ? (
            <ActivityIndicator size="small" color="#38bdf8" />
          ) : (
            <Ionicons name="sync-outline" size={17} color={isOffline ? '#64748b' : '#38bdf8'} />
          )}
        </TouchableOpacity>
      </View>

      {/* Selector Esta mutual / Todas mis mutuales (cuando pertenece a >1 mutual) */}
      {orgsCount > 1 && (
        <View style={styles.scopeSwitch}>
          <TouchableOpacity
            style={[styles.scopeBtn, scope === 'active_org' && styles.scopeBtnActive]}
            onPress={() => setScope('active_org')}
            activeOpacity={0.8}
          >
            <Text style={[styles.scopeText, scope === 'active_org' && styles.scopeTextActive]} numberOfLines={1}>
              Esta mutual
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.scopeBtn, scope === 'all_orgs' && styles.scopeBtnActive]}
            onPress={() => setScope('all_orgs')}
            activeOpacity={0.8}
          >
            <Text style={[styles.scopeText, scope === 'all_orgs' && styles.scopeTextActive]}>
              Todas mis mutuales ({orgsCount})
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {loading && !balance ? (
        <View style={{ paddingVertical: 24, alignItems: 'center' }}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={{ color: '#94a3b8', fontSize: 12, marginTop: 8 }}>Calculando tu balance...</Text>
        </View>
      ) : (
        <>
          {/* Cuadrícula 2x2 */}
          <View style={styles.grid}>
            {[0, 2].map((rowIdx) => (
              <View key={rowIdx} style={styles.gridRow}>
                {BUCKET_META.slice(rowIdx, rowIdx + 2).map((meta) => {
                  const data = balance?.[meta.key] || { total_usd: 0, loans_usd: 0, colectas_usd: 0, in_validation_usd: 0, count: 0 };
                  const totalUsd = Number(data.total_usd || 0);
                  const totalBs = totalUsd * bcvRate;
                  const inVal = Number(data.in_validation_usd || 0);

                  return (
                    <TouchableOpacity
                      key={meta.key}
                      style={[styles.tile, { backgroundColor: meta.bg, borderColor: meta.border }]}
                      onPress={() => setSelectedBucketKey(meta.key)}
                      activeOpacity={0.78}
                    >
                      <View style={styles.tileTopRow}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1 }}>
                          <Ionicons name={meta.icon} size={16} color={meta.color} />
                          <Text style={[styles.tileLabel, { color: meta.color }]} numberOfLines={1}>
                            {meta.label}
                          </Text>
                        </View>
                        {data.count > 0 && (
                          <View style={[styles.countPill, { borderColor: meta.border }]}>
                            <Text style={[styles.countPillText, { color: meta.color }]}>{data.count}</Text>
                          </View>
                        )}
                      </View>

                      <Text style={styles.tileAmountUsd}>${formatVE(totalUsd)}</Text>
                      <Text style={styles.tileAmountBs}>≈ Bs. {formatVE(totalBs)}</Text>

                      {inVal > 0 ? (
                        <Text style={styles.validationTag} numberOfLines={1}>
                          ⏳ ${formatVE(inVal)} en validación
                        </Text>
                      ) : (
                        <Text style={styles.tileHint} numberOfLines={1}>
                          {data.count > 0 ? 'Toca para ver desglose ›' : meta.subtitle}
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>

          {/* Barra inferior: Posición neta de deuda + Tasa BCV */}
          <View style={styles.netBar}>
            <View style={{ flex: 1 }}>
              <Text style={styles.netLabel}>Posición neta (Me deben − Debo)</Text>
              <Text style={styles.rateCaption}>Ref. BCV: Bs. {formatVE(bcvRate)} / USD</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text
                style={[
                  styles.netValue,
                  {
                    color:
                      netUsd > 0.009 ? '#34d399' : netUsd < -0.009 ? '#fb923c' : '#cbd5e1',
                  },
                ]}
              >
                {netUsd > 0.009 ? '+' : netUsd < -0.009 ? '-' : ''}${formatVE(Math.abs(netUsd))}
              </Text>
              <Text style={styles.netBs}>
                {netUsd < -0.009 ? '-' : ''}Bs. {formatVE(Math.abs(netUsd) * bcvRate)}
              </Text>
            </View>
          </View>
        </>
      )}

      {/* Modal de Desglose por Préstamos y Colectas */}
      <Modal
        visible={Boolean(selectedMeta)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedBucketKey(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            {selectedMeta && (
              <>
                <View style={styles.modalHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                    <Ionicons name={selectedMeta.icon} size={22} color={selectedMeta.color} />
                    <View>
                      <Text style={styles.modalTitle}>{selectedMeta.label}</Text>
                      <Text style={styles.modalSub}>
                        Total: ${formatVE(selectedBucket?.total_usd || 0)} USD (≈ Bs. {formatVE((selectedBucket?.total_usd || 0) * bcvRate)})
                      </Text>
                    </View>
                  </View>
                  <TouchableOpacity onPress={() => setSelectedBucketKey(null)} style={{ padding: 4 }}>
                    <Ionicons name="close" size={22} color="#94a3b8" />
                  </TouchableOpacity>
                </View>

                {/* Resumen separado Préstamos vs Colectas */}
                <View style={styles.splitSummaryRow}>
                  <View style={styles.splitPill}>
                    <Text style={styles.splitPillLabel}>🤝 Préstamos</Text>
                    <Text style={styles.splitPillVal}>${formatVE(selectedBucket?.loans_usd || 0)}</Text>
                  </View>
                  <View style={styles.splitPill}>
                    <Text style={styles.splitPillLabel}>🐮 Colectas</Text>
                    <Text style={styles.splitPillVal}>${formatVE(selectedBucket?.colectas_usd || 0)}</Text>
                  </View>
                </View>

                <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
                  {(!selectedBucket?.items || selectedBucket.items.length === 0) ? (
                    <View style={styles.emptyBox}>
                      <Text style={styles.emptyBoxText}>{selectedMeta.emptyText}</Text>
                    </View>
                  ) : (
                    <>
                      {loanItems.length > 0 && (
                        <View style={{ marginBottom: 12 }}>
                          <Text style={styles.sectionHeader}>🤝 Préstamos ({loanItems.length})</Text>
                          {loanItems.map((item, idx) => (
                            <TouchableOpacity
                              key={`loan-${item.entity_id}-${idx}`}
                              style={styles.itemRow}
                              onPress={() => handleOpenItem(item)}
                              activeOpacity={0.75}
                            >
                              <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                                <Text style={styles.itemMeta} numberOfLines={1}>
                                  👤 {item.counterparty}
                                  {scope === 'all_orgs' ? ` · ${item.organization_name}` : ''}
                                </Text>
                                <Text style={styles.itemStatus}>{item.status_label}</Text>
                              </View>
                              <View style={{ alignItems: 'flex-end' }}>
                                <Text style={[styles.itemAmount, { color: selectedMeta.color }]}>
                                  ${formatVE(item.amount_usd)}
                                </Text>
                                <Text style={styles.itemGo}>Ver ›</Text>
                              </View>
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}

                      {colectaItems.length > 0 && (
                        <View style={{ marginBottom: 6 }}>
                          <Text style={styles.sectionHeader}>🐮 Colectas ({colectaItems.length})</Text>
                          {colectaItems.map((item, idx) => (
                            <TouchableOpacity
                              key={`col-${item.entity_id}-${idx}`}
                              style={styles.itemRow}
                              onPress={() => handleOpenItem(item)}
                              activeOpacity={0.75}
                            >
                              <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                                <Text style={styles.itemMeta} numberOfLines={1}>
                                  👤 {item.counterparty}
                                  {scope === 'all_orgs' ? ` · ${item.organization_name}` : ''}
                                </Text>
                                <Text style={styles.itemStatus}>{item.status_label}</Text>
                              </View>
                              <View style={{ alignItems: 'flex-end' }}>
                                <Text style={[styles.itemAmount, { color: selectedMeta.color }]}>
                                  ${formatVE(item.amount_usd)}
                                </Text>
                                <Text style={styles.itemGo}>Ver ›</Text>
                              </View>
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}
                    </>
                  )}
                </ScrollView>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.cardBg,
    padding: 18,
    borderRadius: 14,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cardTitle: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: 'bold',
  },
  refreshBtn: {
    padding: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(56, 189, 248, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
  },
  scopeSwitch: {
    flexDirection: 'row',
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
    gap: 4,
  },
  scopeBtn: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  scopeBtnActive: {
    backgroundColor: theme.accent,
  },
  scopeText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
  },
  scopeTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  grid: {
    gap: 10,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  tile: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  tileLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
  },
  countPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  tileAmountUsd: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: 'bold',
  },
  tileAmountBs: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 2,
  },
  validationTag: {
    color: '#fde68a',
    fontSize: 10,
    fontWeight: '600',
    marginTop: 6,
  },
  tileHint: {
    color: '#64748b',
    fontSize: 10,
    marginTop: 6,
  },
  netBar: {
    marginTop: 12,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  netLabel: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '600',
  },
  rateCaption: {
    color: '#64748b',
    fontSize: 11,
    marginTop: 2,
  },
  netValue: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  netBs: {
    color: '#94a3b8',
    fontSize: 11,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    backgroundColor: theme.cardBg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    padding: 18,
    maxHeight: '86%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: 'bold',
  },
  modalSub: {
    color: '#94a3b8',
    fontSize: 12,
    marginTop: 2,
  },
  splitSummaryRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  splitPill: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  splitPillLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
  },
  splitPillVal: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '700',
  },
  sectionHeader: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderRadius: 10,
    padding: 11,
    marginBottom: 7,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  itemTitle: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '600',
  },
  itemMeta: {
    color: '#94a3b8',
    fontSize: 12,
    marginTop: 2,
  },
  itemStatus: {
    color: '#38bdf8',
    fontSize: 11,
    marginTop: 3,
  },
  itemAmount: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  itemGo: {
    color: '#64748b',
    fontSize: 11,
    marginTop: 3,
    fontWeight: '600',
  },
  emptyBox: {
    paddingVertical: 24,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  emptyBoxText: {
    color: '#94a3b8',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
});
