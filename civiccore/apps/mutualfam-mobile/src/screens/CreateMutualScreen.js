import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform, Keyboard } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient from '../api/client';
import { OrgContext } from '../context/OrgContext';
import { getErrorMessage, handleLimitError } from '../utils/errors';
import { getMobileEnvironmentConfig } from '../utils/env';
import theme from '../utils/theme';

export default function CreateMutualScreen({ navigation }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingLimit, setCheckingLimit] = useState(true);
  const [limitBlocked, setLimitBlocked] = useState(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const { loadActiveOrg } = React.useContext(OrgContext);
  const envConfig = getMobileEnvironmentConfig();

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
    let mounted = true;
    const verifyCanCreate = async () => {
      try {
        const { data } = await apiClient.get('/membership/organizations/can-create');
        if (mounted && data && data.can_create === false) {
          setLimitBlocked(data);
        }
      } catch (_) {
        // Si falla la consulta preventiva, el backend igualmente validará al enviar
      } finally {
        if (mounted) setCheckingLimit(false);
      }
    };
    verifyCanCreate();
    return () => { mounted = false; };
  }, []);

  const handleCreate = async () => {
    if (!name.trim()) {
      Alert.alert('Error', 'Por favor ingresa un nombre para la mutual');
      return;
    }
    
    setLoading(true);
    try {
      const { data } = await apiClient.post('/membership/organizations/create', { 
        name: name.trim(), 
        description: description.trim() 
      });
      
      // Auto-select the newly created org and navigate directly to Familia
      if (data.organization_id) {
        await AsyncStorage.setItem('active_org_id', data.organization_id.toString());
        await AsyncStorage.setItem('org_id', data.organization_id.toString());
        await loadActiveOrg(); // This will fetch organizations and set activeOrg
        navigation.reset({
          index: 0,
          routes: [
            {
              name: 'MainTabs',
              params: {
                screen: 'Familia',
                params: { justCreated: true }
              }
            }
          ]
        });
      } else {
        navigation.replace('SelectMutual');
      }
    } catch (e) {
      if (!handleLimitError(e, 'Límite de Creación')) {
        Alert.alert('Error', getErrorMessage(e, 'No se pudo crear la mutual'));
      }
    } finally {
      setLoading(false);
    }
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
          <Text style={styles.title}>Crear mi Mutual</Text>
          {!envConfig.isProd && envConfig.badgeText ? (
            <View style={[styles.envBadge, { backgroundColor: envConfig.bgColor, borderColor: envConfig.borderColor }]}>
              <View style={[styles.envDot, { backgroundColor: envConfig.color }]} />
              <Text style={[styles.envBadgeText, { color: envConfig.color }]}>
                {envConfig.badgeText}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.subtitle}>Inicia tu propia familia y administra sus préstamos y fondos.</Text>

        {checkingLimit ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={{ color: '#94a3b8', marginTop: 12 }}>Verificando disponibilidad...</Text>
          </View>
        ) : limitBlocked ? (
          <View style={[styles.policyNotice, { backgroundColor: 'rgba(239, 68, 68, 0.12)', borderColor: 'rgba(239, 68, 68, 0.4)' }]}>
            <Text style={{ color: '#fca5a5', fontSize: 16, fontWeight: '700', marginBottom: 8 }}>
              ⚠️ Límite de Creación Alcanzado
            </Text>
            <Text style={{ color: '#e2e8f0', fontSize: 14, lineHeight: 20, marginBottom: 16 }}>
              {limitBlocked.message}
            </Text>
            <TouchableOpacity
              style={styles.button}
              onPress={() => {
                handleLimitError({ response: { status: 403, data: { detail: limitBlocked } } }, 'Límite de Creación');
              }}
            >
              <Text style={styles.buttonText}>Contactar Soporte</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={styles.policyNotice}>
              <Text style={styles.policyNoticeText}>
                📌 Cada miembro de la mutual inicial puede crear hasta 1 mutual adicional. Si deseas desplegar tu propia instancia o bot, contáctanos por soporte.
              </Text>
            </View>
            <TextInput
              style={styles.input}
              placeholder="Nombre de la familia (ej. Familia Pérez)"
              placeholderTextColor="#94a3b8"
              value={name}
              onChangeText={setName}
            />

            <TextInput
              style={[styles.input, { height: 100, textAlignVertical: 'top' }]}
              placeholder="Descripción (Opcional)"
              placeholderTextColor="#94a3b8"
              multiline
              value={description}
              onChangeText={setDescription}
            />

            <TouchableOpacity 
              style={styles.button} 
              onPress={handleCreate}
              disabled={loading}
            >
              {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Crear Mutual</Text>}
            </TouchableOpacity>
          </>
        )}

        <TouchableOpacity 
          style={styles.cancelButton} 
          onPress={() => navigation.goBack()}
        >
          <Text style={styles.cancelText}>{limitBlocked ? 'Volver' : 'Cancelar'}</Text>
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
    marginBottom: 16,
  },
  policyNotice: {
    backgroundColor: theme.badgeBg,
    borderColor: theme.badgeBorder,
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    marginBottom: 20,
  },
  policyNoticeText: {
    color: theme.accent,
    fontSize: 13,
    lineHeight: 18,
  },
  input: {
    backgroundColor: theme.cardBg,
    color: '#f8fafc',
    padding: 15,
    borderRadius: 8,
    fontSize: 16,
    marginBottom: 20,
  },
  button: {
    backgroundColor: theme.accent,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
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
  }
});
