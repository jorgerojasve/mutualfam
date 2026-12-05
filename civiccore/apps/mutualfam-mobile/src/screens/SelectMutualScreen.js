import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, FlatList, Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient, { authApi } from '../api/client';
import { extractInviteCode, getInviteFromClipboard } from '../utils/invite';
import { OrgContext } from '../context/OrgContext';
import { isNetworkError, handleLimitError } from '../utils/errors';
import { getMobileEnvironmentConfig } from '../utils/env';
import theme from '../utils/theme';
import { OfflineEmptyState } from '../components/OfflineNotice';

export default function SelectMutualScreen({ navigation }) {
  const [loading, setLoading] = useState(true);
  const [organizations, setOrganizations] = useState([]);
  const [expelledOrganizations, setExpelledOrganizations] = useState([]);
  const [connectionError, setConnectionError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [detectedInvite, setDetectedInvite] = useState(null); // { token, organization_name }
  const { selectOrg, loadActiveOrg, clearOrg } = React.useContext(OrgContext);
  const envConfig = getMobileEnvironmentConfig();

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    setConnectionError(false);
    try {
      const data = await authApi.me();
      const orgs = (data.organizations || []).filter(o => !o.status || o.status.toLowerCase() === 'active');
      const expelled = data.expelled_organizations || [];
      setExpelledOrganizations(expelled);
      setOrganizations(orgs);
      await AsyncStorage.setItem('cached_organizations', JSON.stringify(orgs));
      if (orgs.length === 0) detectInvite();
    } catch (e) {
      if (isNetworkError(e)) {
        setConnectionError(true);
        try {
          const cached = await AsyncStorage.getItem('cached_organizations');
          if (cached) {
            setOrganizations(JSON.parse(cached));
          }
        } catch (_) {}
      } else {
        Alert.alert('Error', 'No se pudo cargar la información del usuario');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await fetchData();
    } finally {
      setRetrying(false);
    }
  };

  const detectInvite = async () => {
    let code = extractInviteCode(await AsyncStorage.getItem('pending_join_token'));
    if (!code) code = await getInviteFromClipboard();
    if (!code) return;
    try {
      const { data } = await apiClient.get(`/membership/invites/${encodeURIComponent(code)}`);
      setDetectedInvite({ token: data.token || code, organization_name: data.organization_name });
    } catch (e) {
      // Invitación inválida: no mostramos nada
    }
  };

  const handleSelectOrg = async (org) => {
    await selectOrg(org);
    navigation.replace('MainTabs');
  };

  const handleLogout = async () => {
    if (clearOrg) await clearOrg();
    await AsyncStorage.multiRemove(['jwt_token', 'refresh_token', 'active_org_id', 'org_id', 'cached_user_payment_methods']);
    navigation.replace('Login');
  };

  const handleOpenCreateMutual = async () => {
    try {
      const { data } = await apiClient.get('/membership/organizations/can-create');
      if (data && data.can_create === false) {
        handleLimitError({ response: { status: 403, data: { detail: data } } }, 'Límite de Creación');
        return;
      }
    } catch (_) {
      // Si falla la consulta preventiva, la pantalla CreateMutual reintenta / valida al enviar
    }
    navigation.navigate('CreateMutual');
  };

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#3b82f6" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Mis Mutuales</Text>
        {!envConfig.isProd && envConfig.badgeText ? (
          <View style={[styles.envBadge, { backgroundColor: envConfig.bgColor, borderColor: envConfig.borderColor }]}>
            <View style={[styles.envDot, { backgroundColor: envConfig.color }]} />
            <Text style={[styles.envBadgeText, { color: envConfig.color }]}>
              {envConfig.badgeText}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Aviso de Membresías Revocadas por la Asamblea */}
      {expelledOrganizations.length > 0 && (
        <View style={styles.revokedCard}>
          {expelledOrganizations.map((exp) => (
            <View key={exp.id} style={styles.revokedItem}>
              <Text style={styles.revokedIcon}>⚠️</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.revokedTitle}>Membresía Revocada: {exp.name}</Text>
                <Text style={styles.revokedText}>
                  La asamblea familiar ha aprobado la revocación de tu membresía en esta mutual. Tu acceso a sus datos y operaciones ha sido inhabilitado de forma definitiva.
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {organizations.length > 0 ? (
        <FlatList
          data={organizations}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={{ paddingBottom: 20 }}
          renderItem={({ item }) => (
            <TouchableOpacity 
              style={styles.orgCard}
              onPress={() => handleSelectOrg(item)}
            >
              <Text style={styles.orgName}>{item.name}</Text>
              <Text style={styles.orgRole}>Rol: {item.role === 'founder' ? 'Fundador' : 'Miembro'}</Text>
            </TouchableOpacity>
          )}
        />
      ) : connectionError ? (
        <OfflineEmptyState
          title="Sin conexión de red"
          message="No se pudieron cargar tus mutuales. Tus datos están seguros y no se han eliminado. Por favor, intenta de nuevo cuando tengas conexión."
          onRetry={handleRetry}
          loading={retrying}
          style={{ marginHorizontal: 0 }}
        />
      ) : (
        <View style={styles.emptyState}>
          {detectedInvite ? (
            <View style={styles.inviteCard}>
              <Text style={styles.inviteCardLabel}>✨ Tienes una invitación</Text>
              <Text style={styles.inviteCardOrg}>{detectedInvite.organization_name}</Text>
              <TouchableOpacity
                style={[styles.primaryButton, { alignSelf: 'stretch', marginTop: 16, marginBottom: 0 }]}
                onPress={() => navigation.navigate('JoinMutual', { token: detectedInvite.token })}
              >
                <Text style={styles.primaryButtonText}>Ver invitación y unirme</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <Text style={styles.emptyText}>Aún no perteneces a ninguna familia/mutual.</Text>
              <Text style={styles.emptyHint}>
                Si alguien te invitó, toca "Tengo un código de invitación" y escribe el código que aparece en tu mensaje.
              </Text>
            </>
          )}
        </View>
      )}

      <View style={styles.actionsContainer}>
        <TouchableOpacity 
          style={styles.primaryButton}
          onPress={() => navigation.navigate('JoinMutual')}
        >
          <Text style={styles.primaryButtonText}>Tengo un código de invitación</Text>
        </TouchableOpacity>

        <TouchableOpacity 
          style={styles.secondaryButton}
          onPress={handleOpenCreateMutual}
        >
          <Text style={styles.secondaryButtonText}>Crear una nueva mutual</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
          <Text style={styles.logoutText}>Cerrar Sesión</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.screenBg,
    padding: 20,
    paddingTop: 60,
  },
  centerContainer: {
    flex: 1,
    backgroundColor: theme.screenBg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#f8fafc',
  },
  envBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  envDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  envBadgeText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  orgCard: {
    backgroundColor: theme.cardBg,
    padding: 20,
    borderRadius: 12,
    marginBottom: 15,
    borderLeftWidth: 4,
    borderLeftColor: theme.accent,
  },
  orgName: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#f8fafc',
    marginBottom: 5,
  },
  orgRole: {
    fontSize: 14,
    color: '#94a3b8',
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    color: '#94a3b8',
    fontSize: 16,
    textAlign: 'center',
  },
  emptyHint: {
    color: '#64748b',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 20,
    paddingHorizontal: 10,
  },
  inviteCard: {
    alignSelf: 'stretch',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    borderColor: 'rgba(16, 185, 129, 0.4)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
  },
  inviteCardLabel: {
    color: '#34d399',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 6,
  },
  inviteCardOrg: {
    color: '#f8fafc',
    fontSize: 22,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  actionsContainer: {
    marginTop: 20,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
    paddingTop: 20,
  },
  primaryButton: {
    backgroundColor: theme.accent,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 12,
  },
  primaryButtonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 16,
  },
  secondaryButton: {
    backgroundColor: 'transparent',
    borderColor: theme.accent,
    borderWidth: 1,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 20,
  },
  secondaryButtonText: {
    color: theme.accent,
    fontWeight: 'bold',
    fontSize: 16,
  },
  logoutButton: {
    padding: 15,
    alignItems: 'center',
  },
  logoutText: {
    color: '#ef4444',
    fontSize: 16,
    fontWeight: 'bold',
  },
  revokedCard: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  revokedItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  revokedIcon: {
    fontSize: 20,
    marginTop: 2,
  },
  revokedTitle: {
    color: '#f87171',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  revokedText: {
    color: '#cbd5e1',
    fontSize: 12,
    lineHeight: 17,
  }
});
