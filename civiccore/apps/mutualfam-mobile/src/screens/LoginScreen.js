import React, { useState, useEffect, useContext } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, ScrollView, Image, KeyboardAvoidingView, Platform, Keyboard } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient, { authApi } from '../api/client';
import { Ionicons } from '@expo/vector-icons';
import { extractInviteCode, getInviteFromClipboard, dismissClipboardInvite } from '../utils/invite';
import { registerForPushNotificationsAsync } from '../services/notifications';
import { getMobileEnvironmentConfig } from '../utils/env';
import { getErrorMessage } from '../utils/errors';
import { OrgContext } from '../context/OrgContext';
import { openSupportEmail } from '../utils/support';
import BetaBadge from '../components/BetaBadge';
import AccountRecoveryModal from '../components/AccountRecoveryModal';
import theme from '../utils/theme';

export default function LoginScreen({ route, navigation }) {
  const { selectOrg, loadActiveOrg } = useContext(OrgContext);
  const envConfig = getMobileEnvironmentConfig();
  const logoSource = envConfig.isQA
    ? require('../../assets/icon-qa.png')
    : require('../../assets/icon.png');
  const [isRegistering, setIsRegistering] = useState(route?.params?.intent === 'register');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [cedulaPrefix, setCedulaPrefix] = useState('V');
  const [cedula, setCedula] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [invite, setInvite] = useState(null); // { token, organization_name }
  const [recoveryVisible, setRecoveryVisible] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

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
    // Capa 2 del flujo de invitación: el usuario acaba de instalar el APK y abrió
    // la app directamente (perdiendo el deep link). Recuperamos la invitación desde
    // AsyncStorage o desde el enlace que el Landing Page copió al portapapeles.
    const detectInvite = async () => {
      let code = extractInviteCode(await AsyncStorage.getItem('pending_join_token'));
      if (!code) code = await getInviteFromClipboard();
      if (!code) return;
      try {
        const { data } = await apiClient.get(`/membership/invites/${encodeURIComponent(code)}`);
        const token = data.token || code;
        await AsyncStorage.setItem('pending_join_token', token);
        setInvite({ token, organization_name: data.organization_name });
        setIsRegistering(true);
      } catch (e) {
        // Invitación inválida o expirada: no molestamos al usuario
        await AsyncStorage.removeItem('pending_join_token');
      }
    };
    detectInvite();
  }, []);

  const discardInvite = async () => {
    if (invite) await dismissClipboardInvite(invite.token);
    await AsyncStorage.removeItem('pending_join_token');
    setInvite(null);
  };

  const handleSubmit = async () => {
    if (!email || !password || (isRegistering && (!firstName.trim() || !lastName.trim() || !cedula.trim()))) {
      Alert.alert('Error', 'Por favor llena todos los campos');
      return;
    }
    
    // Validar formato de correo
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      Alert.alert('Error', 'Por favor ingresa un correo válido');
      return;
    }
    
    // Validar longitud de contraseña
    if (password.length < 6) {
      Alert.alert('Error', 'La contraseña debe tener al menos 6 caracteres');
      return;
    }
    
    if (isRegistering && password !== confirmPassword) {
      Alert.alert('Error', 'Las contraseñas no coinciden');
      return;
    }
    
    setLoading(true);
    try {
      if (isRegistering) {
        const cleanDigits = cedula.replace(/\D/g, '');
        if (!cleanDigits || cleanDigits.length < 5) {
          Alert.alert('Cédula inválida', 'Ingresa solo los dígitos de tu cédula (mínimo 5 dígitos).');
          setLoading(false);
          return;
        }
        const fullCedula = `${cedulaPrefix}-${cleanDigits}`;
        const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();
        await authApi.register(email.trim(), password, fullName, firstName.trim(), lastName.trim(), fullCedula);
        Alert.alert('Éxito', 'Cuenta creada exitosamente. Iniciando sesión...');
        
        // Auto login
        const data = await authApi.login(email.trim(), password);
        await AsyncStorage.removeItem('cached_user_payment_methods');
        await AsyncStorage.multiSet([
          ['jwt_token', data.access_token],
          ['refresh_token', data.refresh_token]
        ]);
        registerForPushNotificationsAsync().catch(() => {});
        
        try {
          await AsyncStorage.setItem('user_cedula', fullCedula);
        } catch (_) {}
        
        // Check for pending join token first
        const pendingToken = await AsyncStorage.getItem('pending_join_token');
        if (pendingToken) {
          navigation.replace('JoinMutual', { token: pendingToken });
          return;
        }

        // El nuevo usuario no tiene mutual, así que vamos a la selección/creación
        if (loadActiveOrg) await loadActiveOrg();
        navigation.replace('SelectMutual');
      } else {
        const data = await authApi.login(email, password);
        await AsyncStorage.removeItem('cached_user_payment_methods');
        await AsyncStorage.multiSet([
          ['jwt_token', data.access_token],
          ['refresh_token', data.refresh_token]
        ]);
        registerForPushNotificationsAsync().catch(() => {});
        
        // Check for pending join token first
        const pendingToken = await AsyncStorage.getItem('pending_join_token');
        if (pendingToken) {
          navigation.replace('JoinMutual', { token: pendingToken });
          return;
        }

        const me = await authApi.me();
        try {
          await AsyncStorage.setItem('cached_user_profile', JSON.stringify({
            id: me.id,
            email: me.email,
            first_name: me.first_name,
            last_name: me.last_name,
            identifier: me.identifier,
          }));
        } catch (_) {}
        const activeOrgs = (me.organizations || []).filter(o => !o.status || o.status.toLowerCase() === 'active');
        if (activeOrgs.length > 0) {
          if (activeOrgs.length === 1) {
             if (selectOrg) {
               await selectOrg(activeOrgs[0]);
             } else {
               const singleOrgId = activeOrgs[0].id.toString();
               await AsyncStorage.setItem('active_org_id', singleOrgId);
               await AsyncStorage.setItem('org_id', singleOrgId);
             }
             navigation.replace('MainTabs');
          } else {
             if (loadActiveOrg) await loadActiveOrg();
             navigation.replace('SelectMutual');
          }
        } else {
          // No tiene organizaciones activas, debe crear o unirse a una
          if (loadActiveOrg) await loadActiveOrg();
          navigation.replace('SelectMutual');
        }
      }
    } catch (error) {
      Alert.alert(isRegistering ? 'Error al registrar' : 'Error de inicio de sesión', getErrorMessage(error));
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
        style={styles.scroll}
        contentContainerStyle={[
          styles.container,
          keyboardHeight > 0 && { justifyContent: 'flex-start', paddingBottom: keyboardHeight + 40 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
      {invite && (
        <View style={styles.inviteBanner}>
          <Text style={styles.inviteBannerTitle}>🎉 Te invitaron a {invite.organization_name}</Text>
          <Text style={styles.inviteBannerText}>
            {isRegistering
              ? 'Crea tu cuenta y te uniremos automáticamente a la mutual.'
              : 'Inicia sesión y te uniremos automáticamente a la mutual.'}
          </Text>
          <TouchableOpacity onPress={discardInvite}>
            <Text style={styles.inviteBannerDismiss}>No es para mí</Text>
          </TouchableOpacity>
        </View>
      )}
      <View style={styles.card}>
        <Image
          source={logoSource}
          style={styles.logoImage}
          resizeMode="contain"
        />
        <View style={styles.titleContainer}>
          <Text style={styles.title}>Mutual Familiar</Text>
          <BetaBadge userEmail={email} />
          {!envConfig.isProd && envConfig.badgeText ? (
            <View style={[styles.envBadge, { backgroundColor: envConfig.bgColor, borderColor: envConfig.borderColor }]}>
              <View style={[styles.envDot, { backgroundColor: envConfig.color }]} />
              <Text style={[styles.envBadgeText, { color: envConfig.color }]}>
                {envConfig.badgeText}
              </Text>
            </View>
          ) : null}
        </View>
        
        {isRegistering && (
          <>
            <View style={styles.nameRow}>
              <TextInput
                style={[styles.input, styles.halfInput]}
                placeholder="Nombre"
                placeholderTextColor="#94a3b8"
                autoCapitalize="words"
                value={firstName}
                onChangeText={setFirstName}
              />
              <TextInput
                style={[styles.input, styles.halfInput]}
                placeholder="Apellido"
                placeholderTextColor="#94a3b8"
                autoCapitalize="words"
                value={lastName}
                onChangeText={setLastName}
              />
            </View>

            <View style={{ flexDirection: 'row', width: '100%', gap: 8, marginBottom: 15 }}>
              <View style={{ flexDirection: 'row', backgroundColor: theme.inputBg || '#0f172a', borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                {['V', 'E'].map((prefix) => (
                  <TouchableOpacity
                    key={prefix}
                    onPress={() => setCedulaPrefix(prefix)}
                    style={{
                      paddingHorizontal: 14,
                      justifyContent: 'center',
                      alignItems: 'center',
                      backgroundColor: cedulaPrefix === prefix ? theme.accent : 'transparent',
                    }}
                  >
                    <Text style={{ color: cedulaPrefix === prefix ? '#fff' : '#94a3b8', fontWeight: '700', fontSize: 15 }}>
                      {prefix}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput
                style={[styles.input, { flex: 1, marginBottom: 0 }]}
                placeholder="Número de cédula (solo dígitos)"
                placeholderTextColor="#94a3b8"
                keyboardType="number-pad"
                maxLength={10}
                value={cedula}
                onChangeText={(text) => setCedula(text.replace(/\D/g, ''))}
              />
            </View>
          </>
        )}
        
        <TextInput
          style={styles.input}
          placeholder="Correo electrónico"
          placeholderTextColor="#94a3b8"
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />
        
        <View style={styles.passwordContainer}>
          <TextInput
            style={styles.passwordInput}
            placeholder="Contraseña"
            placeholderTextColor="#94a3b8"
            secureTextEntry={!showPassword}
            value={password}
            onChangeText={setPassword}
          />
          <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeButton}>
            <Text style={{color: '#94a3b8'}}>{showPassword ? 'Ocultar' : 'Mostrar'}</Text>
          </TouchableOpacity>
        </View>

        {isRegistering && (
          <View style={styles.passwordContainer}>
            <TextInput
              style={styles.passwordInput}
              placeholder="Confirmar contraseña"
              placeholderTextColor="#94a3b8"
              secureTextEntry={!showPassword}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
            />
          </View>
        )}
        
        <TouchableOpacity 
          style={styles.button} 
          onPress={handleSubmit}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>{isRegistering ? 'Crear cuenta' : 'Iniciar Sesión'}</Text>
          )}
        </TouchableOpacity>

        {!isRegistering && (
          <TouchableOpacity
            style={styles.forgotButton}
            onPress={() => setRecoveryVisible(true)}
            disabled={loading}
            activeOpacity={0.75}
          >
            <Ionicons name="key-outline" size={15} color="#38bdf8" style={{ marginRight: 6 }} />
            <Text style={styles.forgotText}>¿Olvidaste tu contraseña o tu correo?</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity 
          style={styles.switchButton} 
          onPress={() => setIsRegistering(!isRegistering)}
          disabled={loading}
        >
          <Text style={styles.switchText}>
            {isRegistering ? '¿Ya tienes cuenta? Inicia sesión' : '¿No tienes cuenta? Regístrate'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity 
          style={styles.helpButton} 
          onPress={() => openSupportEmail({
            subject: isRegistering ? 'Problemas al Registrarme' : 'Problemas para Iniciar Sesión',
            contextNote: isRegistering ? 'Pantalla de Registro' : 'Pantalla de Inicio de Sesión',
            userEmail: email.trim(),
          })}
          disabled={loading}
          activeOpacity={0.7}
        >
          <Ionicons name="help-circle-outline" size={16} color="#64748b" style={{ marginRight: 6 }} />
          <Text style={styles.helpButtonText}>¿Problemas para ingresar? Contactar a soporte</Text>
        </TouchableOpacity>
      </View>
      </ScrollView>
      <AccountRecoveryModal
        visible={recoveryVisible}
        onClose={() => setRecoveryVisible(false)}
        initialEmail={email}
        onRecovered={(recoveredEmail) => {
          if (recoveredEmail) setEmail(recoveredEmail);
          setPassword('');
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: theme.screenBg,
  },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  inviteBanner: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.4)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  inviteBannerTitle: {
    color: '#34d399',
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  inviteBannerText: {
    color: '#cbd5e1',
    fontSize: 14,
    lineHeight: 20,
  },
  inviteBannerDismiss: {
    color: '#94a3b8',
    fontSize: 13,
    marginTop: 8,
    textDecorationLine: 'underline',
  },
  card: {
    backgroundColor: theme.cardBg,
    padding: 30,
    borderRadius: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
    alignItems: 'center',
  },
  logoImage: {
    width: 72,
    height: 72,
    borderRadius: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  titleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 30,
  },
  title: {
    fontSize: 24,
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
    letterSpacing: 0.5,
  },
  input: {
    width: '100%',
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderRadius: 8,
    padding: 15,
    marginBottom: 15,
    color: '#f8fafc',
    fontSize: 16,
  },
  nameRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
  },
  halfInput: {
    flex: 1,
  },
  passwordContainer: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderRadius: 8,
    marginBottom: 15,
  },
  passwordInput: {
    flex: 1,
    padding: 15,
    color: '#f8fafc',
    fontSize: 16,
  },
  eyeButton: {
    padding: 15,
  },
  button: {
    width: '100%',
    backgroundColor: theme.accent,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
  },
  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 16,
  },
  forgotButton: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  forgotText: {
    color: '#38bdf8',
    fontSize: 14,
    fontWeight: '600',
  },
  switchButton: {
    marginTop: 20,
    paddingVertical: 10,
  },
  switchText: {
    color: '#94a3b8',
    fontSize: 14,
    textDecorationLine: 'underline',
  },
  helpButton: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  helpButtonText: {
    color: '#64748b',
    fontSize: 13,
    fontWeight: '500',
  },
});
