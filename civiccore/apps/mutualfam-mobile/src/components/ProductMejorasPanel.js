import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { governanceApi } from '../api/client';
import { getErrorMessage } from '../utils/errors';
import theme from '../utils/theme';

const CATEGORIES = [
  { id: 'feature', label: '✨ Nueva función' },
  { id: 'improvement', label: '🎨 Mejora' },
  { id: 'bug', label: '🛠️ Reporte' },
];

export default function ProductMejorasPanel({ isOffline }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [subFilter, setSubFilter] = useState('open'); // 'open' | 'implemented'
  const [votingKey, setVotingKey] = useState(null);

  // Modal rechazo (motivo opcional)
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  // Modal nueva propuesta
  const [showSuggestModal, setShowSuggestModal] = useState(false);
  const [sugTitle, setSugTitle] = useState('');
  const [sugDesc, setSugDesc] = useState('');
  const [sugCategory, setSugCategory] = useState('feature');
  const [submittingSug, setSubmittingSug] = useState(false);

  const loadMejoras = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    try {
      const res = await governanceApi.getMejoras(forceRefresh);
      setData(res);
    } catch (err) {
      if (forceRefresh) {
        Alert.alert('Error', getErrorMessage(err, 'No se pudieron cargar las mejoras.'));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadMejoras(false);
  }, [loadMejoras]);

  const handleVote = async (item, voteType, reason = null) => {
    if (isOffline) {
      Alert.alert('Sin conexión', 'Necesitas conexión a internet para registrar tu voto.');
      return;
    }
    const nextVote = item.my_vote === voteType && voteType !== 'reject' ? 'none' : voteType;
    setVotingKey(item.key);
    try {
      await governanceApi.votarMejora({
        source: item.source,
        target_id: item.id,
        vote: nextVote,
        reason,
      });
      await loadMejoras(false);
    } catch (err) {
      Alert.alert('No se pudo votar', getErrorMessage(err));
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

  const confirmReject = async () => {
    if (!rejectTarget) return;
    const item = rejectTarget;
    const reason = rejectReason.trim();
    setRejectTarget(null);
    setRejectReason('');
    await handleVote(item, 'reject', reason || null);
  };

  const handleSubmitSuggestion = async () => {
    if (sugTitle.trim().length < 5) {
      Alert.alert('Título muy corto', 'Escribe un título claro de al menos 5 caracteres.');
      return;
    }
    if (sugDesc.trim().length < 10) {
      Alert.alert('Descripción muy corta', 'Cuéntanos un poco más sobre tu idea (mínimo 10 caracteres).');
      return;
    }
    setSubmittingSug(true);
    try {
      await governanceApi.proponerMejora({
        title: sugTitle.trim(),
        description: sugDesc.trim(),
        category: sugCategory,
      });
      setShowSuggestModal(false);
      setSugTitle('');
      setSugDesc('');
      setSugCategory('feature');
      await loadMejoras(false);
      Alert.alert('¡Propuesta publicada!', 'Tu idea ya está visible para que los demás socios puedan votarla.');
    } catch (err) {
      Alert.alert('No se pudo publicar', getErrorMessage(err));
    } finally {
      setSubmittingSug(false);
    }
  };

  const openItems = data?.items || [];
  const implItems = data?.implemented || [];
  const displayed = subFilter === 'open' ? openItems : implItems;

  // Búsqueda en vivo de títulos similares mientras el usuario escribe una nueva propuesta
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
      <View style={styles.centerBox}>
        <ActivityIndicator size="large" color={theme.accent} />
        <Text style={styles.loadingText}>Cargando mejoras de la app...</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {/* Barra superior: fichas prioritarias + acciones */}
      <View style={styles.topBar}>
        <View style={styles.priorityCounter}>
          <Text style={styles.priorityCounterText}>
            🔥 Prioritarios: {data?.my_priority_used || 0} / {data?.max_priority_votes || 3}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => loadMejoras(true)}
            disabled={refreshing || isOffline}
          >
            {refreshing ? (
              <ActivityIndicator size="small" color="#38bdf8" />
            ) : (
              <Ionicons name="sync-outline" size={16} color="#38bdf8" />
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.proposeBtn}
            onPress={() => {
              if (isOffline) {
                Alert.alert('Sin conexión', 'Necesitas internet para proponer una mejora.');
                return;
              }
              setShowSuggestModal(true);
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="add" size={16} color="#fff" style={{ marginRight: 3 }} />
            <Text style={styles.proposeBtnText}>Proponer</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Sub-filtro Activas / Implementadas */}
      <View style={styles.subTabs}>
        <TouchableOpacity
          style={[styles.subTab, subFilter === 'open' && styles.subTabActive]}
          onPress={() => setSubFilter('open')}
        >
          <Text style={[styles.subTabText, subFilter === 'open' && styles.subTabTextActive]}>
            En votación ({openItems.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.subTab, subFilter === 'implemented' && styles.subTabActive]}
          onPress={() => setSubFilter('implemented')}
        >
          <Text style={[styles.subTabText, subFilter === 'implemented' && styles.subTabTextActive]}>
            ✅ Implementadas ({implItems.length})
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        {displayed.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>
              {subFilter === 'open' ? 'Aún no hay mejoras en votación' : 'Aún no hay mejoras cerradas aquí'}
            </Text>
            <Text style={styles.emptySub}>
              {subFilter === 'open'
                ? '¡Sé el primero en proponer una idea con el botón «+ Proponer»!'
                : 'Cuando se complete una mejora votada, aparecerá aquí.'}
            </Text>
          </View>
        ) : (
          displayed.map((item) => {
            const isVoting = votingKey === item.key;
            const catLabel =
              item.category === 'bug' ? '🛠️ Reporte' : item.category === 'improvement' ? '🎨 Mejora' : '✨ Función';

            return (
              <View key={item.key} style={styles.card}>
                <View style={styles.cardTopMeta}>
                  <View style={styles.originBadge}>
                    <Text style={styles.originBadgeText}>
                      {item.source === 'github'
                        ? `🐙 GitHub #${item.id}`
                        : `💡 Propuesta de ${item.author_first_name || 'Socio'}`}
                    </Text>
                  </View>
                  <View style={styles.catBadge}>
                    <Text style={styles.catBadgeText}>{catLabel}</Text>
                  </View>
                  <View
                    style={[
                      styles.scorePill,
                      item.score > 0
                        ? styles.scorePos
                        : item.score < 0
                        ? styles.scoreNeg
                        : styles.scoreZero,
                    ]}
                  >
                    <Text
                      style={[
                        styles.scoreText,
                        { color: item.score > 0 ? '#34d399' : item.score < 0 ? '#f87171' : '#94a3b8' },
                      ]}
                    >
                      {item.score > 0 ? `+${item.score}` : item.score} pts
                    </Text>
                  </View>
                </View>

                <Text style={styles.cardTitle}>{item.title}</Text>
                <Text style={styles.cardDesc}>{item.summary}</Text>

                {subFilter === 'open' && (
                  <View style={styles.voteRow}>
                    <TouchableOpacity
                      style={[
                        styles.voteBtn,
                        item.my_vote === 'priority' && styles.voteBtnPriorityActive,
                      ]}
                      onPress={() => handleVote(item, 'priority')}
                      disabled={isVoting}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.voteBtnText,
                          item.my_vote === 'priority' && { color: '#fbbf24' },
                        ]}
                      >
                        🔥 Prioritario ({item.counts.priority})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.voteBtn,
                        item.my_vote === 'support' && styles.voteBtnSupportActive,
                      ]}
                      onPress={() => handleVote(item, 'support')}
                      disabled={isVoting}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.voteBtnText,
                          item.my_vote === 'support' && { color: '#34d399' },
                        ]}
                      >
                        👍 A favor ({item.counts.support})
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        styles.voteBtn,
                        item.my_vote === 'reject' && styles.voteBtnRejectActive,
                      ]}
                      onPress={() => handlePressReject(item)}
                      disabled={isVoting}
                      activeOpacity={0.75}
                    >
                      <Text
                        style={[
                          styles.voteBtnText,
                          item.my_vote === 'reject' && { color: '#f87171' },
                        ]}
                      >
                        👎 No ({item.counts.reject})
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {item.my_vote === 'reject' && item.my_reason ? (
                  <Text style={styles.myReasonText}>Tu motivo: «{item.my_reason}»</Text>
                ) : null}

                {data?.is_dev_team && item.reject_reasons && item.reject_reasons.length > 0 && (
                  <View style={styles.devReasonsBox}>
                    <Text style={styles.devReasonsTitle}>Motivos de rechazo (solo equipo):</Text>
                    {item.reject_reasons.map((r, i) => (
                      <Text key={i} style={styles.devReasonItem}>• {r.reason}</Text>
                    ))}
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Modal: Motivo de rechazo (opcional) */}
      <Modal visible={Boolean(rejectTarget)} transparent animationType="fade" onRequestClose={() => setRejectTarget(null)}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>👎 ¿Por qué consideras que no conviene?</Text>
            <Text style={styles.modalSub} numberOfLines={2}>
              {rejectTarget?.title}
            </Text>
            <TextInput
              style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
              placeholder="Ej. Complicaría la pantalla principal o no lo necesitamos (opcional)..."
              placeholderTextColor="#64748b"
              multiline
              maxLength={400}
              value={rejectReason}
              onChangeText={setRejectReason}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setRejectTarget(null)}>
                <Text style={styles.cancelBtnText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.submitBtn, { backgroundColor: '#ef4444' }]} onPress={confirmReject}>
                <Text style={styles.submitBtnText}>Confirmar voto</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal: Proponer nueva mejora */}
      <Modal visible={showSuggestModal} transparent animationType="fade" onRequestClose={() => setShowSuggestModal(false)}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.modalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <Text style={styles.modalTitle}>💡 Proponer una Mejora</Text>
              <TouchableOpacity onPress={() => setShowSuggestModal(false)}>
                <Ionicons name="close" size={22} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.fieldLabel}>Tipo</Text>
              <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
                {CATEGORIES.map((c) => (
                  <TouchableOpacity
                    key={c.id}
                    style={[styles.catChip, sugCategory === c.id && styles.catChipActive]}
                    onPress={() => setSugCategory(c.id)}
                  >
                    <Text style={[styles.catChipText, sugCategory === c.id && { color: '#fff' }]}>{c.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Título breve *</Text>
              <TextInput
                style={styles.input}
                placeholder="Ej. Recordatorio de fecha de pago por WhatsApp"
                placeholderTextColor="#64748b"
                maxLength={200}
                value={sugTitle}
                onChangeText={setSugTitle}
              />

              {similarItems.length > 0 && (
                <View style={styles.similarBox}>
                  <Text style={styles.similarTitle}>¿Quizás ya existe esta idea?</Text>
                  {similarItems.map((s) => (
                    <Text key={s.key} style={styles.similarItem} numberOfLines={1}>
                      • {s.title}
                    </Text>
                  ))}
                </View>
              )}

              <Text style={styles.fieldLabel}>¿Cómo ayudaría a la mutual? *</Text>
              <TextInput
                style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]}
                placeholder="Describe brevemente qué problema resuelve o cómo te gustaría que funcione..."
                placeholderTextColor="#64748b"
                multiline
                maxLength={1500}
                value={sugDesc}
                onChangeText={setSugDesc}
              />

              <TouchableOpacity
                style={[styles.submitBtn, submittingSug && { opacity: 0.7 }]}
                onPress={handleSubmitSuggestion}
                disabled={submittingSug}
              >
                {submittingSug ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.submitBtnText}>Publicar para votación</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 40 },
  loadingText: { color: '#94a3b8', fontSize: 13, marginTop: 10 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  priorityCounter: {
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.35)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  priorityCounterText: { color: '#fde68a', fontSize: 12, fontWeight: '700' },
  iconBtn: {
    padding: 7,
    borderRadius: 9,
    backgroundColor: 'rgba(56, 189, 248, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  proposeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.accent,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
  },
  proposeBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  subTabs: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  subTab: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
  },
  subTabActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderColor: 'rgba(56, 189, 248, 0.45)',
  },
  subTabText: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  subTabTextActive: { color: '#38bdf8', fontWeight: '700' },
  emptyCard: {
    backgroundColor: theme.cardBg,
    borderRadius: 14,
    padding: 24,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    alignItems: 'center',
  },
  emptyTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '700', marginBottom: 6 },
  emptySub: { color: '#94a3b8', fontSize: 13, textAlign: 'center', lineHeight: 19 },
  card: {
    backgroundColor: theme.cardBg,
    borderRadius: 14,
    padding: 15,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  cardTopMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  originBadge: {
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
  },
  originBadgeText: { color: '#cbd5e1', fontSize: 11, fontWeight: '600' },
  catBadge: {
    backgroundColor: 'rgba(99, 102, 241, 0.14)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
  },
  catBadgeText: { color: '#a5b4fc', fontSize: 11, fontWeight: '600' },
  scorePill: {
    marginLeft: 'auto',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: 1,
  },
  scorePos: { backgroundColor: 'rgba(16, 185, 129, 0.12)', borderColor: 'rgba(16, 185, 129, 0.35)' },
  scoreNeg: { backgroundColor: 'rgba(239, 68, 68, 0.12)', borderColor: 'rgba(239, 68, 68, 0.35)' },
  scoreZero: { backgroundColor: 'rgba(148, 163, 184, 0.08)', borderColor: 'rgba(148, 163, 184, 0.25)' },
  scoreText: { fontSize: 11, fontWeight: '700' },
  cardTitle: { color: '#f8fafc', fontSize: 15, fontWeight: 'bold', marginBottom: 5 },
  cardDesc: { color: '#94a3b8', fontSize: 13, lineHeight: 19, marginBottom: 12 },
  voteRow: { flexDirection: 'row', gap: 6 },
  voteBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 9,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
  },
  voteBtnPriorityActive: { backgroundColor: 'rgba(251, 191, 36, 0.16)', borderColor: 'rgba(251, 191, 36, 0.5)' },
  voteBtnSupportActive: { backgroundColor: 'rgba(16, 185, 129, 0.16)', borderColor: 'rgba(16, 185, 129, 0.5)' },
  voteBtnRejectActive: { backgroundColor: 'rgba(239, 68, 68, 0.16)', borderColor: 'rgba(239, 68, 68, 0.5)' },
  voteBtnText: { color: '#cbd5e1', fontSize: 11, fontWeight: '700' },
  myReasonText: { color: '#fca5a5', fontSize: 12, fontStyle: 'italic', marginTop: 8 },
  devReasonsBox: {
    marginTop: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
  },
  devReasonsTitle: { color: '#fca5a5', fontSize: 11, fontWeight: '700', marginBottom: 3 },
  devReasonItem: { color: '#fecaca', fontSize: 11, lineHeight: 16 },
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
  modalTitle: { color: '#f8fafc', fontSize: 17, fontWeight: 'bold', marginBottom: 4 },
  modalSub: { color: '#94a3b8', fontSize: 13, marginBottom: 12 },
  fieldLabel: { color: '#cbd5e1', fontSize: 13, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: 'rgba(0,0,0,0.25)',
    borderColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    color: '#f8fafc',
    fontSize: 14,
    marginBottom: 12,
  },
  catChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
  },
  catChipActive: { backgroundColor: theme.accent, borderColor: theme.accent },
  catChipText: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },
  similarBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  similarTitle: { color: '#fde68a', fontSize: 12, fontWeight: '700', marginBottom: 4 },
  similarItem: { color: '#cbd5e1', fontSize: 12, lineHeight: 17 },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(148, 163, 184, 0.14)',
    alignItems: 'center',
  },
  cancelBtnText: { color: '#cbd5e1', fontWeight: '700', fontSize: 14 },
  submitBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: theme.accent,
    alignItems: 'center',
  },
  submitBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
});

