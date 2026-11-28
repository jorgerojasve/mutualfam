import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform, Keyboard } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient from '../api/client';
import {
  extractInviteCode,
  formatInviteCode,
  getInviteFromClipboard,
  pasteInviteFromClipboard,
  dismissClipboardInvite,
} from '../utils/invite';
import { OrgContext } from '../context/OrgContext';
import { getErrorMessage, handleLimitError } from '../utils/errors';
import { getMobileEnvironmentConfig } from '../utils/env';
import theme from '../utils/theme';

export default function JoinMutualScreen({ route, navigation }) {
  const [input, setInput] = useState('');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [mutualInfo, setMutualInfo] = useState(null);
  const [fromClipboard, setFromClipboard] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const envConfig = getMobileEnvironmentConfig();
  const { loadActiveOrg } = React.useContext(OrgContext);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => setKeyboardHeight(e?.endCoordinates?.height || 260)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardHeight(0)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    const init = async () => {
      // 1) Viene desde un deep link (mutualfam://join/TOKEN) o desde Login/SelectMutual
      const paramCode = extractInviteCode(route.params?.token);
      if (paramCode) {
        setInput(formatInviteCode(paramCode));
        checkToken(paramCode);
        return;
      }
      // 2) Invitación pendiente guardada antes de registrarse
      const pending = extractInviteCode(await AsyncStorage.getItem('pending_join_token'));
      if (pending) {
        setInput(formatInviteCode(pending));
        checkToken(pending);
        return;
      }
      // 3) Enlace de invitación copiado en el portapapeles (Landing Page / WhatsApp)
      const clip = await getInviteFromClipboard();
      if (clip) {
        setFromClipboard(true);
        setInput(formatInviteCode(clip));
        checkToken(clip);
      }
    };
    init();
  }, [route.params?.token]);

  const checkToken = async (rawValue) => {
    const code = extractInviteCode(rawValue);
    if (!code) {
      Alert.alert(
        'Código no válido',
        'Escribe el código de 8 caracteres que aparece en tu invitación (ej. K7P3-QX9M) o pega el enlace completo que te enviaron.'
      );
      return;
    }
    setLoading(true);
    try {
      const { data } = await apiClient.get(`/membership/invites/${encodeURIComponent(code)}`);
      setToken(data.token || code);
      setMutualInfo(data);
    } catch (e) {
      if (!handleLimitError(e, 'Capacidad Máxima Alcanzada')) {
        const detail = e.response?.data?.detail || '';
        const title = detail.includes('utilizada') ? 'Invitación ya utilizada' : 'Invitación no válida';
        Alert.alert(title, getErrorMessage(e, 'El código es inválido o ya expiró. Pide una nueva invitación.'));
      }
      setMutualInfo(null);
      setFromClipboard(false);
    } finally {
      setLoading(false);
    }
  };

  const handlePaste = async () => {
    const { text, code } = await pasteInviteFromClipboard();
    if (!text) {
      Alert.alert('Portapapeles vacío', 'Primero copia el enlace o código de invitación que te enviaron.');
      return;
    }
    setInput(code ? formatInviteCode(code) : text);
    if (code) checkToken(code);
  };

  const handleJoin = async () => {
    if (!token) return;

    setLoading(true);
    try {
      const jwtToken = await AsyncStorage.getItem('jwt_token');
      if (!jwtToken) {
        // Aún no tiene cuenta: guardamos la invitación y lo mandamos a registrarse
        await AsyncStorage.setItem('pending_join_token', token);
        Alert.alert('Un paso más', 'Crea tu cuenta (o inicia sesión) y te uniremos automáticamente a la mutual.');
        navigation.replace('Login', { intent: 'register' });
        return;
      }

      const { data } = await apiClient.post('/membership/organizations/join', { token });
      await AsyncStorage.removeItem('pending_join_token');
      await dismissClipboardInvite(token);
      Alert.alert('¡Bienvenido!', data.message || 'Te has unido exitosamente.');

      await AsyncStorage.setItem('active_org_id', data.organization_id.toString());
      await AsyncStorage.setItem('org_id', data.organization_id.toString());
      await loadActiveOrg();
      navigation.replace('MainTabs');
    } catch (e) {
      if (e.response?.status === 401) {
        await AsyncStorage.setItem('pending_join_token', token);
        Alert.alert('Sesión expirada', 'Debes iniciar sesión nuevamente para unirte.');
        navigation.replace('Login');
      } else if (!handleLimitError(e, 'Capacidad Máxima Alcanzada', { mutualName: mutualInfo?.organization_name })) {
        const detail = e.response?.data?.detail || '';
        const title = detail.includes('utilizada') ? 'Invitación ya utilizada' : 'Error';
        Alert.alert(title, getErrorMessage(e, 'No se pudo procesar la invitación'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    await AsyncStorage.removeItem('pending_join_token');
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    // Abierto directamente por deep link: no hay pantalla anterior
    const jwtToken = await AsyncStorage.getItem('jwt_token');
    navigation.replace(jwtToken ? 'SelectMutual' : 'Login');
  };

  const resetCode = () => {
    setMutualInfo(null);
    setToken('');
    setInput('');
    setFromClipboard(false);
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.screenBg }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0}
    >
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.screenBg }}
        contentContainerStyle={[
          styles.container,
          { flexGrow: 1, paddingBottom: keyboardHeight > 0 ? keyboardHeight + 40 : 40 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
      <View style={styles.titleRow}>
        <Text style={styles.title}>Unirse a una Mutual</Text>
        {!envConfig.isProd && envConfig.badgeText ? (
          <View style={[styles.envBadge, { backgroundColor: envConfig.bgColor, borderColor: envConfig.borderColor }]}>
            <View style={[styles.envDot, { backgroundColor: envConfig.color }]} />
            <Text style={[styles.envBadgeText, { color: envConfig.color }]}>
              {envConfig.badgeText}
            </Text>
          </View>
        ) : null}
      </View>

      {!mutualInfo ? (
        <>
          <Text style={styles.subtitle}>
            Escribe el código de invitación que te enviaron (aparece en el mensaje y en la página de invitación).
          </Text>
          <TextInput
            style={styles.input}
            placeholder="Ej. K7P3-QX9M"
            placeholderTextColor="#64748b"
            value={input}
            onChangeText={setInput}
            autoCapitalize="characters"
            autoCorrect={false}
            onSubmitEditing={() => checkToken(input)}
            returnKeyType="go"
          />
          <TouchableOpacity style={styles.pasteButton} onPress={handlePaste} disabled={loading}>
            <Text style={styles.pasteText}>📋 Pegar enlace o código copiado</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.button, (!input || loading) && styles.buttonMuted]}
            onPress={() => checkToken(input)}
            disabled={loading}
          >
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Verificar Código</Text>}
          </TouchableOpacity>
        </>
      ) : (
        <View style={styles.infoCard}>
          {fromClipboard && (
            <Text style={styles.detectedBadge}>✨ Detectamos tu invitación automáticamente</Text>
          )}
          <Text style={styles.infoTitle}>Has sido invitado a:</Text>
          <Text style={styles.orgName}>{mutualInfo.organization_name}</Text>
          {!!mutualInfo.code && <Text style={styles.codeText}>Código {mutualInfo.code}</Text>}
          {mutualInfo.max_members ? (
            <Text style={styles.capacityBadge}>
              👥 Capacidad: {mutualInfo.member_count ?? '0'} de {mutualInfo.max_members} miembros
            </Text>
          ) : null}

          <TouchableOpacity
            style={[styles.button, styles.fullWidth, { marginTop: 20 }]}
            onPress={handleJoin}
            disabled={loading}
          >
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Confirmar y Unirme</Text>}
          </TouchableOpacity>

          <TouchableOpacity style={styles.linkButton} onPress={resetCode} disabled={loading}>
            <Text style={styles.linkText}>Usar otro código</Text>
          </TouchableOpacity>
        </View>
      )}

      <TouchableOpacity style={styles.cancelButton} onPress={handleCancel}>
        <Text style={styles.cancelText}>Cancelar</Text>
      </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: theme.screenBg,
    padding: 20,
    paddingTop: 60,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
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
  subtitle: {
    fontSize: 16,
    color: '#94a3b8',
    marginBottom: 30,
    lineHeight: 22,
  },
  input: {
    backgroundColor: theme.cardBg,
    color: '#f8fafc',
    padding: 15,
    borderRadius: 8,
    fontSize: 22,
    letterSpacing: 3,
    textAlign: 'center',
    fontWeight: 'bold',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  pasteButton: {
    alignItems: 'center',
    paddingVertical: 10,
    marginBottom: 16,
  },
  pasteText: {
    color: theme.accent,
    fontSize: 15,
    fontWeight: '600',
  },
  button: {
    backgroundColor: theme.accent,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
  },
  buttonMuted: {
    opacity: 0.6,
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 16,
  },
  cancelButton: {
    marginTop: 20,
    padding: 15,
    alignItems: 'center',
  },
  cancelText: {
    color: '#94a3b8',
    fontSize: 16,
  },
  infoCard: {
    backgroundColor: theme.cardBg,
    padding: 20,
    borderRadius: 12,
    alignItems: 'center',
  },
  detectedBadge: {
    color: '#34d399',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 14,
  },
  infoTitle: {
    color: '#94a3b8',
    fontSize: 16,
    marginBottom: 10,
  },
  orgName: {
    color: '#f8fafc',
    fontSize: 24,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  codeText: {
    color: '#64748b',
    fontSize: 13,
    marginTop: 6,
    letterSpacing: 1,
  },
  capacityBadge: {
    color: '#60a5fa',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 10,
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  linkButton: {
    marginTop: 14,
    padding: 6,
  },
  linkText: {
    color: '#94a3b8',
    fontSize: 14,
    textDecorationLine: 'underline',
  },
});
