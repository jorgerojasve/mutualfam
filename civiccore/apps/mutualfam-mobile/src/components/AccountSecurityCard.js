import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { authApi } from '../api/client';
import { getErrorMessage } from '../utils/errors';
import theme from '../utils/theme';

export default function AccountSecurityCard({ user, isOffline, onUserUpdated }) {
  // Modals: null | 'verify_email' | 'change_email' | 'change_password' | 'edit_cedula'
  const [activeModal, setActiveModal] = useState(null);
  const [loading, setLoading] = useState(false);

  // Verify / Change email state
  const [emailStep, setEmailStep] = useState(1); // 1: input new email (change_email), 2: enter OTP
  const [newEmail, setNewEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [targetEmailLabel, setTargetEmailLabel] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);
  const [resendNotice, setResendNotice] = useState('');
  const [deliveryWarning, setDeliveryWarning] = useState('');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  // Cedula state
  const [cedulaPrefix, setCedulaPrefix] = useState('V');
  const [cedulaDigits, setCedulaDigits] = useState('');

  const closeModal = () => {
    setActiveModal(null);
    setOtpCode('');
    setNewEmail('');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setEmailStep(1);
    setResendCooldown(0);
    setResendNotice('');
    setDeliveryWarning('');
  };

  const openVerifyEmail = async () => {
    if (isOffline) {
      Alert.alert('Sin conexión', 'Necesitas conexión a internet para verificar tu correo.');
      return;
    }
    setLoading(true);
    setResendNotice('');
    setDeliveryWarning('');
    try {
      const res = await authApi.sendEmailVerification(null);
      setTargetEmailLabel(user?.email || '');
      setEmailStep(2);
      setResendCooldown(Number(res?.cooldown_seconds || 60));
      if (res?.email_sent === false) {
        setDeliveryWarning(res?.message || 'El servicio de envío de correos aún no está configurado en el servidor.');
      }
      setActiveModal('verify_email');
    } catch (err) {
      Alert.alert('No se pudo enviar el código', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const openChangeEmail = () => {
    if (isOffline) {
      Alert.alert('Sin conexión', 'Necesitas conexión a internet para cambiar tu correo.');
      return;
    }
    setNewEmail('');
    setOtpCode('');
    setEmailStep(1);
    setResendCooldown(0);
    setResendNotice('');
    setDeliveryWarning('');
    setActiveModal('change_email');
  };

  const handleSendChangeEmailOtp = async () => {
    const clean = newEmail.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(clean)) {
      Alert.alert('Correo inválido', 'Por favor ingresa un correo electrónico válido.');
      return;
    }
    setLoading(true);
    setResendNotice('');
    setDeliveryWarning('');
    try {
      const res = await authApi.sendEmailVerification(clean);
      setTargetEmailLabel(clean);
      setEmailStep(2);
      setResendCooldown(Number(res?.cooldown_seconds || 60));
      if (res?.email_sent === false) {
        setDeliveryWarning(res?.message || 'El servicio de envío de correos aún no está configurado en el servidor.');
      }
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendEmailOtp = async () => {
    if (resendCooldown > 0 || resending || loading) return;
    setResending(true);
    setResendNotice('');
    setDeliveryWarning('');
    try {
      const res = await authApi.sendEmailVerification(
        activeModal === 'change_email' ? targetEmailLabel : null
      );
      setResendCooldown(Number(res?.cooldown_seconds || 60));
      if (res?.email_sent === false) {
        setDeliveryWarning(res?.message || 'El servicio de envío de correos aún no está configurado en el servidor.');
      } else {
        setResendNotice('Se reenvió un nuevo código a tu correo.');
      }
    } catch (err) {
      Alert.alert('No se pudo reenviar', getErrorMessage(err));
    } finally {
      setResending(false);
    }
  };

  const handleConfirmEmailOtp = async () => {
    const cleanCode = otpCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      Alert.alert('Código incompleto', 'Ingresa el código de 6 dígitos enviado a tu correo.');
      return;
    }
    setLoading(true);
    try {
      await authApi.confirmEmail(
        cleanCode,
        activeModal === 'change_email' ? targetEmailLabel : null
      );
      if (onUserUpdated) await onUserUpdated();
      Alert.alert(
        '¡Listo!',
        activeModal === 'change_email'
          ? 'Tu correo electrónico fue actualizado y verificado.'
          : 'Tu correo electrónico fue verificado correctamente.'
      );
      closeModal();
    } catch (err) {
      Alert.alert('Error de verificación', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword) {
      Alert.alert('Campos requeridos', 'Ingresa tu contraseña actual y la nueva.');
      return;
    }
    if (newPassword.length < 6) {
      Alert.alert('Contraseña muy corta', 'La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('No coinciden', 'La nueva contraseña y su confirmación no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const data = await authApi.changePassword(currentPassword, newPassword);
      if (data?.access_token && data?.refresh_token) {
        await AsyncStorage.multiSet([
          ['jwt_token', data.access_token],
          ['refresh_token', data.refresh_token],
        ]);
      }
      Alert.alert('¡Contraseña actualizada!', 'Tu contraseña se cambió correctamente.');
      closeModal();
    } catch (err) {
      Alert.alert('Error al cambiar contraseña', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const openEditCedula = () => {
    if (isOffline) {
      Alert.alert('Sin conexión', 'Necesitas conexión a internet para actualizar tu cédula.');
      return;
    }
    const existing = String(user?.identifier || '');
    const match = existing.match(/^([VE])-?(\d+)$/i);
    if (match) {
      setCedulaPrefix(match[1].toUpperCase());
      setCedulaDigits(match[2]);
    } else {
      setCedulaPrefix('V');
      setCedulaDigits(existing.replace(/\D/g, ''));
    }
    setActiveModal('edit_cedula');
  };

  const handleSaveCedula = async () => {
    const digits = cedulaDigits.replace(/\D/g, '');
    if (digits.length < 5) {
      Alert.alert('Cédula inválida', 'Ingresa al menos 5 dígitos de tu cédula.');
      return;
    }
    setLoading(true);
    try {
      await authApi.updateIdentifier(`${cedulaPrefix}-${digits}`);
      if (onUserUpdated) await onUserUpdated();
      Alert.alert('¡Actualizado!', 'Tu cédula fue guardada para recuperación de cuenta.');
      closeModal();
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const isVerified = Boolean(user?.email_verified);
  const cedulaValue = user?.identifier || user?.cedula || '';

  return (
    <View style={styles.card}>
      <View style={styles.cardHeaderRow}>
        <Ionicons name="shield-checkmark-outline" size={20} color="#a78bfa" style={{ marginRight: 8 }} />
        <Text style={styles.cardTitle}>Seguridad de la Cuenta</Text>
      </View>

      {/* Estado del correo */}
      <View style={styles.infoRow}>
        <View style={{ flex: 1, marginRight: 8 }}>
          <Text style={styles.rowLabel}>Correo de acceso</Text>
          <Text style={styles.rowValue} numberOfLines={1}>
            {user?.email || '—'}
          </Text>
        </View>
        <View style={[styles.statusBadge, isVerified ? styles.badgeVerified : styles.badgePending]}>
          <Ionicons
            name={isVerified ? 'checkmark-circle' : 'alert-circle'}
            size={14}
            color={isVerified ? '#34d399' : '#fbbf24'}
          />
          <Text style={[styles.statusText, { color: isVerified ? '#34d399' : '#fbbf24' }]}>
            {isVerified ? 'Verificado' : 'Sin verificar'}
          </Text>
        </View>
      </View>

      {!isVerified && (
        <TouchableOpacity
          style={styles.verifyBannerBtn}
          onPress={openVerifyEmail}
          disabled={loading}
          activeOpacity={0.8}
        >
          <Ionicons name="mail-unread-outline" size={16} color="#fbbf24" style={{ marginRight: 8 }} />
          <Text style={styles.verifyBannerText}>
            Verificar correo para recuperación segura
          </Text>
          <Ionicons name="chevron-forward" size={16} color="#fbbf24" />
        </TouchableOpacity>
      )}

      {/* Cédula */}
      <View style={[styles.infoRow, { marginTop: 8 }]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowLabel}>Cédula (para recordar tu correo)</Text>
          <Text style={styles.rowValue}>{cedulaValue || 'No registrada'}</Text>
        </View>
        <TouchableOpacity style={styles.inlineEditBtn} onPress={openEditCedula}>
          <Text style={styles.inlineEditText}>{cedulaValue ? 'Editar' : 'Registrar'}</Text>
        </TouchableOpacity>
      </View>

      {/* Acciones principales */}
      <View style={styles.actionsRow}>
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={openChangeEmail}
          activeOpacity={0.8}
        >
          <Ionicons name="at-outline" size={16} color="#38bdf8" style={{ marginRight: 6 }} />
          <Text style={styles.actionBtnText}>Cambiar correo</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.actionBtn}
          onPress={() => {
            if (isOffline) {
              Alert.alert('Sin conexión', 'Necesitas conexión a internet para cambiar tu contraseña.');
              return;
            }
            setActiveModal('change_password');
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="key-outline" size={16} color="#a78bfa" style={{ marginRight: 6 }} />
          <Text style={styles.actionBtnText}>Cambiar clave</Text>
        </TouchableOpacity>
      </View>

      {/* Modal unificado para acciones de seguridad */}
      <Modal visible={Boolean(activeModal)} transparent animationType="fade" onRequestClose={closeModal}>
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {activeModal === 'verify_email'
                  ? 'Verificar correo'
                  : activeModal === 'change_email'
                  ? 'Cambiar correo electrónico'
                  : activeModal === 'change_password'
                  ? 'Cambiar contraseña'
                  : 'Cédula de identidad'}
              </Text>
              <TouchableOpacity onPress={closeModal}>
                <Ionicons name="close" size={22} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {(activeModal === 'verify_email' || activeModal === 'change_email') && (
                emailStep === 1 ? (
                  <View>
                    <Text style={styles.modalDesc}>
                      Ingresa tu nuevo correo electrónico. Te enviaremos un código de 6 dígitos para confirmarlo.
                    </Text>
                    <TextInput
                      style={styles.input}
                      placeholder="nuevo@correo.com"
                      placeholderTextColor="#64748b"
                      autoCapitalize="none"
                      keyboardType="email-address"
                      value={newEmail}
                      onChangeText={setNewEmail}
                    />
                    <TouchableOpacity
                      style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                      onPress={handleSendChangeEmailOtp}
                      disabled={loading}
                    >
                      {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>Enviar código</Text>}
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View>
                    <Text style={styles.modalDesc}>
                      Enviamos un código de 6 dígitos a <Text style={{ color: '#f8fafc', fontWeight: '700' }}>{targetEmailLabel}</Text>. Ingrésalo aquí (revisa también Spam o Promociones):
                    </Text>
                    {deliveryWarning ? (
                      <View style={styles.warnBox}>
                        <Ionicons name="warning-outline" size={16} color="#fbbf24" style={{ marginRight: 6, marginTop: 1 }} />
                        <Text style={styles.warnBoxText}>{deliveryWarning}</Text>
                      </View>
                    ) : null}
                    {resendNotice ? (
                      <Text style={styles.resendNoticeText}>✓ {resendNotice}</Text>
                    ) : null}
                    <TextInput
                      style={[styles.input, styles.otpInput]}
                      placeholder="000000"
                      placeholderTextColor="#64748b"
                      keyboardType="number-pad"
                      maxLength={6}
                      value={otpCode}
                      onChangeText={(t) => setOtpCode(t.replace(/\D/g, ''))}
                    />
                    <TouchableOpacity
                      style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                      onPress={handleConfirmEmailOtp}
                      disabled={loading}
                    >
                      {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>Confirmar código</Text>}
                    </TouchableOpacity>

                    <View style={styles.resendRow}>
                      <TouchableOpacity
                        onPress={handleResendEmailOtp}
                        disabled={resendCooldown > 0 || resending || loading}
                        style={[
                          styles.resendBtn,
                          (resendCooldown > 0 || resending) && styles.resendBtnDisabled,
                        ]}
                        activeOpacity={0.75}
                      >
                        {resending ? (
                          <ActivityIndicator size="small" color="#38bdf8" style={{ marginRight: 6 }} />
                        ) : (
                          <Ionicons
                            name="refresh-outline"
                            size={15}
                            color={resendCooldown > 0 ? '#64748b' : '#38bdf8'}
                            style={{ marginRight: 6 }}
                          />
                        )}
                        <Text
                          style={[
                            styles.resendBtnText,
                            resendCooldown > 0 && { color: '#64748b' },
                          ]}
                        >
                          {resendCooldown > 0
                            ? `Reenviar código en ${resendCooldown}s`
                            : 'Reenviar código'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )
              )}

              {activeModal === 'change_password' && (
                <View>
                  <Text style={styles.inputLabel}>Contraseña actual</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Tu contraseña actual"
                    placeholderTextColor="#64748b"
                    secureTextEntry={!showPasswords}
                    value={currentPassword}
                    onChangeText={setCurrentPassword}
                  />
                  <Text style={styles.inputLabel}>Nueva contraseña</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Mínimo 6 caracteres"
                    placeholderTextColor="#64748b"
                    secureTextEntry={!showPasswords}
                    value={newPassword}
                    onChangeText={setNewPassword}
                  />
                  <Text style={styles.inputLabel}>Confirmar nueva contraseña</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Repite la nueva contraseña"
                    placeholderTextColor="#64748b"
                    secureTextEntry={!showPasswords}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                  />
                  <TouchableOpacity
                    style={{ alignSelf: 'flex-end', marginBottom: 12 }}
                    onPress={() => setShowPasswords(!showPasswords)}
                  >
                    <Text style={{ color: '#38bdf8', fontSize: 13 }}>
                      {showPasswords ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
                    onPress={handleChangePassword}
                    disabled={loading}
                  >
                    {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>Actualizar contraseña</Text>}
                  </TouchableOpacity>
                </View>
              )}

              {activeModal === 'edit_cedula' && (
                <View>
                  <Text style={styles.modalDesc}>
                    Tu cédula te permitirá recordar el correo con el que te registraste si alguna vez lo olvidas.
                  </Text>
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
                    onPress={handleSaveCedula}
                    disabled={loading}
                  >
                    {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>Guardar cédula</Text>}
                  </TouchableOpacity>
                </View>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.cardBg,
    padding: 20,
    borderRadius: 14,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  cardTitle: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: 'bold',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  rowLabel: {
    color: '#94a3b8',
    fontSize: 12,
    marginBottom: 2,
  },
  rowValue: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '600',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  badgeVerified: {
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderColor: 'rgba(16, 185, 129, 0.35)',
  },
  badgePending: {
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  verifyBannerBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  verifyBannerText: {
    flex: 1,
    color: '#fde68a',
    fontSize: 13,
    fontWeight: '600',
  },
  inlineEditBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  inlineEditText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingVertical: 11,
    borderRadius: 10,
  },
  actionBtnText: {
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: '600',
  },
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
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: 'bold',
  },
  modalDesc: {
    color: '#94a3b8',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  inputLabel: {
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
    marginBottom: 12,
  },
  otpInput: {
    fontSize: 22,
    fontWeight: 'bold',
    letterSpacing: 8,
    textAlign: 'center',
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
  warnBox: {
    flexDirection: 'row',
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  warnBoxText: {
    flex: 1,
    color: '#fde68a',
    fontSize: 12,
    lineHeight: 17,
  },
  resendNoticeText: {
    color: '#34d399',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 10,
    textAlign: 'center',
  },
  resendRow: {
    marginTop: 12,
    alignItems: 'center',
  },
  resendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: 'rgba(56, 189, 248, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.30)',
  },
  resendBtnDisabled: {
    backgroundColor: 'rgba(148, 163, 184, 0.08)',
    borderColor: 'rgba(148, 163, 184, 0.18)',
  },
  resendBtnText: {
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
});

