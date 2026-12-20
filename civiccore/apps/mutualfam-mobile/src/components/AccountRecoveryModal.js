import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { authApi } from '../api/client';
import { getErrorMessage } from '../utils/errors';
import theme from '../utils/theme';

export default function AccountRecoveryModal({ visible, onClose, initialEmail = '', onRecovered }) {
  const [activeTab, setActiveTab] = useState('password'); // 'password' | 'email'

  // Tab 1: Recuperar contraseña
  const [step, setStep] = useState(1); // 1: pedir correo, 2: ingresar OTP + nueva clave
  const [email, setEmail] = useState(initialEmail || '');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [infoMessage, setInfoMessage] = useState('');

  // Tab 2: Recordar correo por cédula
  const [cedulaPrefix, setCedulaPrefix] = useState('V');
  const [cedulaDigits, setCedulaDigits] = useState('');
  const [lookupResult, setLookupResult] = useState(null);

  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (visible) {
      setEmail(initialEmail || '');
      setStep(1);
      setCode('');
      setNewPassword('');
      setConfirmPassword('');
      setInfoMessage('');
      setLookupResult(null);
    }
  }, [visible, initialEmail]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleRequestOtp = async () => {
    const cleanEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      Alert.alert('Correo inválido', 'Por favor ingresa un correo electrónico válido.');
      return;
    }

    setLoading(true);
    try {
      const res = await authApi.forgotPassword(cleanEmail);
      setInfoMessage(
        res?.message ||
          'Si el correo está registrado, enviamos un código de 6 dígitos válido por 15 minutos.'
      );
      setStep(2);
      setCooldown(60);
    } catch (err) {
      Alert.alert('No se pudo enviar el código', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = code.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      Alert.alert('Código incompleto', 'Ingresa el código de 6 dígitos que recibiste en tu correo.');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      Alert.alert('Contraseña muy corta', 'La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('No coinciden', 'La nueva contraseña y su confirmación no coinciden.');
      return;
    }

    setLoading(true);
    try {
      await authApi.resetPassword(cleanEmail, cleanCode, newPassword);
      Alert.alert(
        '¡Contraseña actualizada!',
        'Ya puedes iniciar sesión con tu nueva contraseña.',
        [
          {
            text: 'Ir a iniciar sesión',
            onPress: () => {
              if (onRecovered) onRecovered(cleanEmail);
              onClose();
            },
          },
        ]
      );
    } catch (err) {
      Alert.alert('Error al restablecer', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLookupEmail = async () => {
    const digits = cedulaDigits.replace(/\D/g, '');
    if (digits.length < 5) {
      Alert.alert('Cédula inválida', 'Ingresa al menos 5 dígitos de tu cédula.');
      return;
    }
    setLoading(true);
    setLookupResult(null);
    try {
      const res = await authApi.lookupEmailHint(`${cedulaPrefix}-${digits}`);
      setLookupResult(res);
    } catch (err) {
      Alert.alert('Error en la búsqueda', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.modalCard}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <Ionicons name="key-outline" size={20} color="#38bdf8" />
              <Text style={styles.title}>Recuperar Acceso</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={22} color="#94a3b8" />
            </TouchableOpacity>
          </View>

          {/* Selector de Pestañas */}
          <View style={styles.tabsRow}>
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'password' && styles.tabBtnActive]}
              onPress={() => setActiveTab('password')}
            >
              <Text style={[styles.tabText, activeTab === 'password' && styles.tabTextActive]}>
                Recuperar clave
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'email' && styles.tabBtnActive]}
              onPress={() => setActiveTab('email')}
            >
              <Text style={[styles.tabText, activeTab === 'email' && styles.tabTextActive]}>
                Recordar correo
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 12 }}
          >
            {activeTab === 'password' ? (
              step === 1 ? (
                <View>
                  <Text style={styles.desc}>
                    Ingresa el correo electrónico de tu cuenta. Te enviaremos un código de 6 dígitos para crear una nueva contraseña.
                  </Text>
                  <Text style={styles.label}>Correo electrónico</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="ejemplo@gmail.com"
                    placeholderTextColor="#64748b"
                    autoCapitalize="none"
                    keyboardType="email-address"
                    value={email}
                    onChangeText={setEmail}
                  />
                  <TouchableOpacity
                    style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                    onPress={handleRequestOtp}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#fff" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Enviar código de 6 dígitos</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ) : (
                <View>
                  {infoMessage ? (
                    <View style={styles.infoBox}>
                      <Ionicons name="mail-open-outline" size={18} color="#38bdf8" style={{ marginRight: 8, marginTop: 2 }} />
                      <Text style={styles.infoBoxText}>{infoMessage}</Text>
                    </View>
                  ) : null}

                  <Text style={styles.label}>Código de 6 dígitos</Text>
                  <TextInput
                    style={[styles.input, styles.otpInput]}
                    placeholder="000000"
                    placeholderTextColor="#64748b"
                    keyboardType="number-pad"
                    maxLength={6}
                    value={code}
                    onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
                  />

                  <Text style={styles.label}>Nueva contraseña</Text>
                  <View style={styles.passwordRow}>
                    <TextInput
                      style={styles.passwordInput}
                      placeholder="Mínimo 6 caracteres"
                      placeholderTextColor="#64748b"
                      secureTextEntry={!showPassword}
                      value={newPassword}
                      onChangeText={setNewPassword}
                    />
                    <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeBtn}>
                      <Text style={{ color: '#94a3b8', fontSize: 13 }}>{showPassword ? 'Ocultar' : 'Ver'}</Text>
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.label}>Confirmar nueva contraseña</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Repite la nueva contraseña"
                    placeholderTextColor="#64748b"
                    secureTextEntry={!showPassword}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                  />

                  <TouchableOpacity
                    style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                    onPress={handleResetPassword}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#fff" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Guardar nueva contraseña</Text>
                    )}
                  </TouchableOpacity>

                  <View style={styles.footerLinks}>
                    <TouchableOpacity
                      disabled={cooldown > 0 || loading}
                      onPress={handleRequestOtp}
                    >
                      <Text style={[styles.linkText, cooldown > 0 && { color: '#64748b' }]}>
                        {cooldown > 0 ? `Reenviar código (${cooldown}s)` : 'Reenviar código'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setStep(1)} disabled={loading}>
                      <Text style={styles.linkText}>Cambiar correo</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )
            ) : (
              <View>
                <Text style={styles.desc}>
                  Ingresa tu número de cédula para mostrarte una pista protegida del correo electrónico asociado a tu cuenta.
                </Text>
                <Text style={styles.label}>Cédula de identidad</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
                  <View style={styles.prefixGroup}>
                    {['V', 'E'].map((p) => (
                      <TouchableOpacity
                        key={p}
                        onPress={() => setCedulaPrefix(p)}
                        style={[styles.prefixBtn, cedulaPrefix === p && styles.prefixBtnActive]}
                      >
                        <Text style={[styles.prefixText, cedulaPrefix === p && { color: '#fff' }]}>{p}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TextInput
                    style={[styles.input, { flex: 1, marginBottom: 0 }]}
                    placeholder="Solo dígitos"
                    placeholderTextColor="#64748b"
                    keyboardType="number-pad"
                    maxLength={10}
                    value={cedulaDigits}
                    onChangeText={(t) => setCedulaDigits(t.replace(/\D/g, ''))}
                  />
                </View>

                <TouchableOpacity
                  style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                  onPress={handleLookupEmail}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Buscar mi correo</Text>
                  )}
                </TouchableOpacity>

                {lookupResult && (
                  <View
                    style={[
                      styles.resultBox,
                      lookupResult.found ? styles.resultSuccess : styles.resultWarn,
                    ]}
                  >
                    {lookupResult.found ? (
                      <>
                        <Text style={styles.resultTitle}>Correo encontrado:</Text>
                        <Text style={styles.resultHint}>{lookupResult.email_hint}</Text>
                        <Text style={styles.resultSub}>
                          Si reconoces este correo, úsalo para iniciar sesión o restablecer tu contraseña.
                        </Text>
                        <TouchableOpacity
                          style={styles.secondaryBtn}
                          onPress={() => {
                            setActiveTab('password');
                            setStep(1);
                          }}
                        >
                          <Text style={styles.secondaryBtnText}>Ir a recuperar contraseña</Text>
                        </TouchableOpacity>
                      </>
                    ) : (
                      <Text style={styles.resultSub}>
                        {lookupResult.message ||
                          'No encontramos una cuenta con esa cédula. Si te registraste antes sin cédula, contacta a soporte o al fundador de tu mutual.'}
                      </Text>
                    )}
                  </View>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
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
    padding: 20,
    maxHeight: '88%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: 'bold',
  },
  closeBtn: {
    padding: 4,
  },
  tabsRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
    borderRadius: 10,
    padding: 4,
    marginBottom: 16,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: theme.accent,
  },
  tabText: {
    color: '#94a3b8',
    fontSize: 13,
    fontWeight: '600',
  },
  tabTextActive: {
    color: '#ffffff',
  },
  desc: {
    color: '#94a3b8',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  label: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  input: {
    backgroundColor: 'rgba(0,0,0,0.25)',
    borderColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderRadius: 10,
    padding: 13,
    color: '#f8fafc',
    fontSize: 15,
    marginBottom: 14,
  },
  otpInput: {
    fontSize: 22,
    fontWeight: 'bold',
    letterSpacing: 8,
    textAlign: 'center',
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.25)',
    borderColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderRadius: 10,
    marginBottom: 14,
  },
  passwordInput: {
    flex: 1,
    padding: 13,
    color: '#f8fafc',
    fontSize: 15,
  },
  eyeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  primaryBtn: {
    backgroundColor: theme.accent,
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 15,
  },
  infoBox: {
    flexDirection: 'row',
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  infoBoxText: {
    flex: 1,
    color: '#bae6fd',
    fontSize: 13,
    lineHeight: 18,
  },
  footerLinks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingHorizontal: 2,
  },
  linkText: {
    color: '#38bdf8',
    fontSize: 13,
    fontWeight: '600',
  },
  prefixGroup: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.25)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  prefixBtn: {
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  prefixBtnActive: {
    backgroundColor: theme.accent,
  },
  prefixText: {
    color: '#94a3b8',
    fontWeight: '700',
    fontSize: 15,
  },
  resultBox: {
    marginTop: 14,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
  },
  resultSuccess: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.35)',
  },
  resultWarn: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  resultTitle: {
    color: '#34d399',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  resultHint: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  resultSub: {
    color: '#cbd5e1',
    fontSize: 13,
    lineHeight: 18,
  },
  secondaryBtn: {
    marginTop: 10,
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    borderColor: 'rgba(16, 185, 129, 0.45)',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#34d399',
    fontWeight: '700',
    fontSize: 13,
  },
});
