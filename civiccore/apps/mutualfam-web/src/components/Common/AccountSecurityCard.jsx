import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { authApi } from '@civiccore/sdk';
import {
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Mail,
  KeyRound,
  AtSign,
  X,
  ChevronRight,
  Fingerprint,
  Trash2,
} from 'lucide-react';
import {
  isBiometricAvailable,
  registerBiometricPasskey,
  clearEnrolledBiometricEmail,
  setEnrolledBiometricEmail,
} from '../../utils/biometrics';
import { isIOSDevice } from '../../utils/webPush';

export function AccountSecurityCard({ user, isOffline, onUserUpdated }) {
  const [activeModal, setActiveModal] = useState(null); // 'verify_email' | 'change_email' | 'change_password' | 'edit_cedula'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Email verify/change
  const [emailStep, setEmailStep] = useState(1);
  const [newEmail, setNewEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [targetEmailLabel, setTargetEmailLabel] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);
  const [deliveryWarning, setDeliveryWarning] = useState('');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  // Change password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Cedula
  const [cedulaPrefix, setCedulaPrefix] = useState('V');
  const [cedulaDigits, setCedulaDigits] = useState('');

  // Biometría (WebAuthn / Passkeys)
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioCreds, setBioCreds] = useState([]);
  const [bioLoading, setBioLoading] = useState(false);
  const [bioMsg, setBioMsg] = useState({ type: '', text: '' });

  const loadBiometricState = async () => {
    const avail = await isBiometricAvailable();
    setBioAvailable(avail);
    if (isOffline) return;
    try {
      const res = await authApi.listWebAuthnCredentials();
      const creds = res?.credentials || [];
      setBioCreds(creds);
      if (creds.length > 0 && user?.email) {
        setEnrolledBiometricEmail(user.email);
      }
    } catch (_) {}
  };

  useEffect(() => {
    loadBiometricState();
  }, [user?.id, isOffline]);

  const handleRegisterBiometric = async () => {
    if (isOffline || bioLoading) return;
    setBioLoading(true);
    setBioMsg({ type: '', text: '' });
    try {
      await registerBiometricPasskey(user?.email || '');
      await loadBiometricState();
      setBioMsg({
        type: 'success',
        text: '¡Huella registrada! La próxima vez podrás ingresar con un solo toque sin escribir tu clave.',
      });
    } catch (err) {
      setBioMsg({
        type: 'error',
        text: err?.message || 'No se pudo activar el ingreso biométrico.',
      });
    } finally {
      setBioLoading(false);
    }
  };

  const handleDeleteBiometric = async (credId) => {
    if (isOffline || bioLoading) return;
    setBioLoading(true);
    setBioMsg({ type: '', text: '' });
    try {
      await authApi.deleteWebAuthnCredential(credId);
      const remaining = bioCreds.filter((c) => c.id !== credId);
      setBioCreds(remaining);
      if (remaining.length === 0) {
        clearEnrolledBiometricEmail();
      }
      setBioMsg({ type: 'info', text: 'Dispositivo biométrico eliminado.' });
    } catch (err) {
      setBioMsg({ type: 'error', text: extractErr(err) });
    } finally {
      setBioLoading(false);
    }
  };

  const extractErr = (err) =>
    err?.response?.data?.detail || err?.message || 'Ocurrió un error. Intenta nuevamente.';

  const closeModal = () => {
    setActiveModal(null);
    setError('');
    setSuccessMsg('');
    setDeliveryWarning('');
    setOtpCode('');
    setNewEmail('');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setEmailStep(1);
    setResendCooldown(0);
  };

  const openVerifyEmail = async () => {
    if (isOffline) return;
    setError('');
    setSuccessMsg('');
    setDeliveryWarning('');
    setLoading(true);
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
      setError(extractErr(err));
      setActiveModal('verify_email');
    } finally {
      setLoading(false);
    }
  };

  const handleSendChangeEmailOtp = async (e) => {
    e.preventDefault();
    setError('');
    setDeliveryWarning('');
    const clean = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    setLoading(true);
    try {
      const res = await authApi.sendEmailVerification(clean);
      setTargetEmailLabel(clean);
      setEmailStep(2);
      setResendCooldown(Number(res?.cooldown_seconds || 60));
      if (res?.email_sent === false) {
        setDeliveryWarning(res?.message || 'El servicio de envío de correos aún no está configurado en el servidor.');
      }
    } catch (err) {
      setError(extractErr(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendEmailOtp = async () => {
    if (resendCooldown > 0 || resending || loading) return;
    setResending(true);
    setError('');
    setSuccessMsg('');
    setDeliveryWarning('');
    try {
      const res = await authApi.sendEmailVerification(
        activeModal === 'change_email' ? targetEmailLabel : null
      );
      setResendCooldown(Number(res?.cooldown_seconds || 60));
      if (res?.email_sent === false) {
        setDeliveryWarning(res?.message || 'El servicio de envío de correos aún no está configurado en el servidor.');
      } else {
        setSuccessMsg('Se reenvió un nuevo código de 6 dígitos a tu correo.');
      }
    } catch (err) {
      setError(extractErr(err));
    } finally {
      setResending(false);
    }
  };

  const handleConfirmEmailOtp = async (e) => {
    e.preventDefault();
    setError('');
    const cleanCode = otpCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setError('Ingresa el código de 6 dígitos enviado a tu correo.');
      return;
    }
    setLoading(true);
    try {
      await authApi.confirmEmail(
        cleanCode,
        activeModal === 'change_email' ? targetEmailLabel : null
      );
      if (onUserUpdated) await onUserUpdated();
      setSuccessMsg(
        activeModal === 'change_email'
          ? '¡Correo actualizado y verificado!'
          : '¡Correo verificado correctamente!'
      );
      setTimeout(closeModal, 1300);
    } catch (err) {
      setError(extractErr(err));
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setError('');
    if (!currentPassword || !newPassword) {
      setError('Completa tu contraseña actual y la nueva.');
      return;
    }
    if (newPassword.length < 6) {
      setError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const data = await authApi.changePassword(currentPassword, newPassword);
      if (data?.access_token) {
        try {
          localStorage.setItem('jwt_token', data.access_token);
          if (data.refresh_token) localStorage.setItem('refresh_token', data.refresh_token);
        } catch (_) {}
      }
      setSuccessMsg('¡Contraseña actualizada correctamente!');
      setTimeout(closeModal, 1300);
    } catch (err) {
      setError(extractErr(err));
    } finally {
      setLoading(false);
    }
  };

  const openEditCedula = () => {
    if (isOffline) return;
    const existing = String(user?.identifier || user?.cedula || '');
    const match = existing.match(/^([VE])-?(\d+)$/i);
    if (match) {
      setCedulaPrefix(match[1].toUpperCase());
      setCedulaDigits(match[2]);
    } else {
      setCedulaPrefix('V');
      setCedulaDigits(existing.replace(/\D/g, ''));
    }
    setError('');
    setSuccessMsg('');
    setActiveModal('edit_cedula');
  };

  const handleSaveCedula = async (e) => {
    e.preventDefault();
    setError('');
    const digits = cedulaDigits.replace(/\D/g, '');
    if (digits.length < 5) {
      setError('Ingresa al menos 5 dígitos de tu cédula.');
      return;
    }
    setLoading(true);
    try {
      await authApi.updateIdentifier(`${cedulaPrefix}-${digits}`);
      if (onUserUpdated) await onUserUpdated();
      setSuccessMsg('¡Cédula guardada correctamente!');
      setTimeout(closeModal, 1100);
    } catch (err) {
      setError(extractErr(err));
    } finally {
      setLoading(false);
    }
  };

  const isVerified = Boolean(user?.email_verified);
  const cedulaValue = user?.identifier || user?.cedula || '';

  return (
    <div className="profile-card">
      <div className="profile-card-header">
        <ShieldCheck size={20} style={{ color: '#a78bfa' }} />
        <h2 className="profile-card-title">Seguridad de la Cuenta</h2>
      </div>

      {/* Correo + Badge */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          padding: '0.5rem 0',
          borderBottom: '1px solid rgba(255,255,255,0.05)',
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Correo de acceso</div>
          <div
            style={{
              fontSize: '0.9rem',
              fontWeight: 600,
              color: '#f8fafc',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {user?.email || '—'}
          </div>
        </div>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '0.2rem 0.6rem',
            borderRadius: '999px',
            fontSize: '0.72rem',
            fontWeight: 700,
            flexShrink: 0,
            backgroundColor: isVerified ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.14)',
            border: isVerified ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(245, 158, 11, 0.35)',
            color: isVerified ? '#34d399' : '#fbbf24',
          }}
        >
          {isVerified ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
          {isVerified ? 'Verificado' : 'Sin verificar'}
        </span>
      </div>

      {!isVerified && (
        <button
          type="button"
          onClick={openVerifyEmail}
          disabled={loading || isOffline}
          style={{
            width: '100%',
            marginTop: '0.65rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            padding: '0.65rem 0.85rem',
            borderRadius: '10px',
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
            color: '#fde68a',
            fontSize: '0.82rem',
            fontWeight: 600,
            cursor: isOffline ? 'not-allowed' : 'pointer',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Mail size={15} color="#fbbf24" />
            <span>{loading ? 'Enviando código...' : 'Verificar correo para recuperación segura'}</span>
          </span>
          <ChevronRight size={15} color="#fbbf24" />
        </button>
      )}

      {/* Cédula */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.65rem 0',
          marginTop: '0.25rem',
          borderBottom: '1px solid rgba(255,255,255,0.05)',
        }}
      >
        <div>
          <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Cédula (para recordar tu correo)</div>
          <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#f8fafc' }}>
            {cedulaValue || 'No registrada'}
          </div>
        </div>
        <button
          type="button"
          onClick={openEditCedula}
          disabled={isOffline}
          style={{
            padding: '0.3rem 0.7rem',
            borderRadius: '8px',
            backgroundColor: 'rgba(56, 189, 248, 0.12)',
            border: '1px solid rgba(56, 189, 248, 0.3)',
            color: '#38bdf8',
            fontSize: '0.78rem',
            fontWeight: 700,
            cursor: isOffline ? 'not-allowed' : 'pointer',
          }}
        >
          {cedulaValue ? 'Editar' : 'Registrar'}
        </button>
      </div>

      {/* Acciones */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem', marginTop: '0.85rem' }}>
        <button
          type="button"
          disabled={isOffline}
          onClick={() => {
            setEmailStep(1);
            setError('');
            setSuccessMsg('');
            setActiveModal('change_email');
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.4rem',
            padding: '0.65rem',
            borderRadius: '10px',
            backgroundColor: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.1)',
            color: '#e2e8f0',
            fontSize: '0.82rem',
            fontWeight: 600,
            cursor: isOffline ? 'not-allowed' : 'pointer',
          }}
        >
          <AtSign size={15} color="#38bdf8" />
          <span>Cambiar correo</span>
        </button>

        <button
          type="button"
          disabled={isOffline}
          onClick={() => {
            setError('');
            setSuccessMsg('');
            setActiveModal('change_password');
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.4rem',
            padding: '0.65rem',
            borderRadius: '10px',
            backgroundColor: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.1)',
            color: '#e2e8f0',
            fontSize: '0.82rem',
            fontWeight: 600,
            cursor: isOffline ? 'not-allowed' : 'pointer',
          }}
        >
          <KeyRound size={15} color="#a78bfa" />
          <span>Cambiar clave</span>
        </button>
      </div>

      {/* Ingreso Biométrico (Huella dactilar / Face ID vía WebAuthn) */}
      {(bioAvailable || bioCreds.length > 0) && (
        <div
          style={{
            marginTop: '0.9rem',
            paddingTop: '0.85rem',
            borderTop: '1px solid rgba(255,255,255,0.06)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Fingerprint size={17} color="#34d399" />
              <span style={{ fontSize: '0.88rem', fontWeight: 700, color: '#f8fafc' }}>
                Ingreso con Huella / Biometría
              </span>
            </div>
            {bioCreds.length > 0 && (
              <span
                style={{
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  color: '#34d399',
                  backgroundColor: 'rgba(16, 185, 129, 0.14)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                Activo ({bioCreds.length})
              </span>
            )}
          </div>

          <p style={{ fontSize: '0.78rem', color: '#94a3b8', margin: '0 0 0.65rem', lineHeight: 1.4 }}>
            {isIOSDevice()
              ? 'Ingresa a tu cuenta usando Face ID o Touch ID de tu iPhone, sin guardar tu contraseña.'
              : 'Ingresa a tu cuenta usando la huella dactilar de tu teléfono, sin guardar tu contraseña.'}
          </p>

          {bioCreds.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.65rem' }}>
              {bioCreds.map((c) => (
                <div
                  key={c.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    padding: '0.5rem 0.7rem',
                    borderRadius: '10px',
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid var(--card-border)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#f1f5f9', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {c.device_name || 'Dispositivo biométrico'}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                      {c.last_used_at
                        ? `Último uso: ${new Date(c.last_used_at).toLocaleDateString()}`
                        : c.created_at
                          ? `Registrado: ${new Date(c.created_at).toLocaleDateString()}`
                          : 'Vinculado'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteBiometric(c.id)}
                    disabled={bioLoading || isOffline}
                    title="Eliminar huella de este dispositivo"
                    style={{
                      background: 'rgba(239, 68, 68, 0.12)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      borderRadius: '8px',
                      color: '#fca5a5',
                      padding: '5px 7px',
                      cursor: isOffline ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {bioAvailable && (
            <button
              type="button"
              onClick={handleRegisterBiometric}
              disabled={bioLoading || isOffline}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                padding: '0.68rem 0.9rem',
                borderRadius: '10px',
                backgroundColor: bioCreds.length > 0 ? 'rgba(16, 185, 129, 0.12)' : 'rgba(16, 185, 129, 0.2)',
                border: '1px solid rgba(16, 185, 129, 0.45)',
                color: '#6ee7b7',
                fontSize: '0.84rem',
                fontWeight: 700,
                cursor: isOffline ? 'not-allowed' : 'pointer',
              }}
            >
              <Fingerprint size={16} />
              <span>
                {bioLoading
                  ? 'Verificando huella...'
                  : bioCreds.length > 0
                    ? 'Registrar huella en este dispositivo'
                    : 'Activar ingreso con huella'}
              </span>
            </button>
          )}

          {bioMsg.text && (
            <p
              style={{
                margin: '0.55rem 0 0',
                fontSize: '0.78rem',
                color:
                  bioMsg.type === 'error'
                    ? '#fca5a5'
                    : bioMsg.type === 'success'
                      ? '#6ee7b7'
                      : '#93c5fd',
              }}
            >
              {bioMsg.text}
            </p>
          )}
        </div>
      )}

      {/* Modal Portal */}
      {activeModal &&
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
              if (e.target === e.currentTarget) closeModal();
            }}
          >
            <div
              className="glass-card animate-slide-up"
              style={{
                width: '100%',
                maxWidth: '410px',
                padding: '1.4rem',
                borderRadius: '16px',
                backgroundColor: 'var(--bg-secondary)',
                border: '1px solid rgba(148, 163, 184, 0.2)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#f8fafc' }}>
                  {activeModal === 'verify_email'
                    ? 'Verificar correo'
                    : activeModal === 'change_email'
                    ? 'Cambiar correo electrónico'
                    : activeModal === 'change_password'
                    ? 'Cambiar contraseña'
                    : 'Cédula de identidad'}
                </h3>
                <button
                  type="button"
                  onClick={closeModal}
                  style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                >
                  <X size={20} />
                </button>
              </div>

              {error && (
                <div
                  style={{
                    backgroundColor: 'rgba(239, 68, 68, 0.14)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    color: '#fca5a5',
                    padding: '0.6rem 0.8rem',
                    borderRadius: '10px',
                    fontSize: '0.83rem',
                    marginBottom: '0.85rem',
                  }}
                >
                  {error}
                </div>
              )}

              {successMsg && (
                <div
                  style={{
                    backgroundColor: 'rgba(16, 185, 129, 0.14)',
                    border: '1px solid rgba(16, 185, 129, 0.35)',
                    color: '#6ee7b7',
                    padding: '0.65rem 0.8rem',
                    borderRadius: '10px',
                    fontSize: '0.84rem',
                    marginBottom: '0.85rem',
                  }}
                >
                  {successMsg}
                </div>
              )}

              {(activeModal === 'verify_email' || activeModal === 'change_email') &&
                (emailStep === 1 ? (
                  <form onSubmit={handleSendChangeEmailOtp}>
                    <p style={{ color: '#94a3b8', fontSize: '0.84rem', marginBottom: '0.9rem' }}>
                      Ingresa tu nuevo correo electrónico. Te enviaremos un código de 6 dígitos para confirmarlo.
                    </p>
                    <div className="form-group">
                      <input
                        type="email"
                        className="form-input"
                        placeholder="nuevo@correo.com"
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        required
                      />
                    </div>
                    <button type="submit" className="btn btn-primary w-full" style={{ padding: '0.7rem' }} disabled={loading}>
                      {loading ? 'Enviando...' : 'Enviar código'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleConfirmEmailOtp}>
                    <p style={{ color: '#94a3b8', fontSize: '0.84rem', marginBottom: '0.85rem' }}>
                      Ingresa el código de 6 dígitos enviado a <strong style={{ color: '#f8fafc' }}>{targetEmailLabel}</strong> (revisa también Spam o Promociones):
                    </p>
                    {deliveryWarning && (
                      <div
                        style={{
                          backgroundColor: 'rgba(245, 158, 11, 0.14)',
                          border: '1px solid rgba(245, 158, 11, 0.4)',
                          color: '#fde68a',
                          padding: '0.6rem 0.75rem',
                          borderRadius: '10px',
                          fontSize: '0.8rem',
                          marginBottom: '0.85rem',
                          lineHeight: 1.4,
                        }}
                      >
                        ⚠️ {deliveryWarning}
                      </div>
                    )}
                    <div className="form-group">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        className="form-input"
                        style={{ textAlign: 'center', fontSize: '1.35rem', letterSpacing: '0.4rem', fontWeight: 700 }}
                        placeholder="000000"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                        required
                      />
                    </div>
                    <button type="submit" className="btn btn-primary w-full" style={{ padding: '0.7rem' }} disabled={loading}>
                      {loading ? 'Verificando...' : 'Confirmar código'}
                    </button>

                    <div style={{ marginTop: '0.85rem', textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={handleResendEmailOtp}
                        disabled={resendCooldown > 0 || resending || loading}
                        style={{
                          padding: '0.45rem 0.9rem',
                          borderRadius: '8px',
                          fontSize: '0.82rem',
                          fontWeight: 600,
                          cursor: resendCooldown > 0 || resending ? 'not-allowed' : 'pointer',
                          backgroundColor: resendCooldown > 0 ? 'rgba(148, 163, 184, 0.08)' : 'rgba(56, 189, 248, 0.10)',
                          border: resendCooldown > 0 ? '1px solid rgba(148, 163, 184, 0.18)' : '1px solid rgba(56, 189, 248, 0.30)',
                          color: resendCooldown > 0 ? '#64748b' : '#38bdf8',
                        }}
                      >
                        {resending
                          ? 'Reenviando...'
                          : resendCooldown > 0
                          ? `Reenviar código en ${resendCooldown}s`
                          : 'Reenviar código'}
                      </button>
                    </div>
                  </form>
                ))}

              {activeModal === 'change_password' && (
                <form onSubmit={handleChangePassword}>
                  <div className="form-group">
                    <label className="form-label">Contraseña actual</label>
                    <input
                      type="password"
                      className="form-input"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Nueva contraseña</label>
                    <input
                      type="password"
                      className="form-input"
                      placeholder="Mínimo 6 caracteres"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Confirmar nueva contraseña</label>
                    <input
                      type="password"
                      className="form-input"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-primary w-full" style={{ padding: '0.7rem' }} disabled={loading}>
                    {loading ? 'Actualizando...' : 'Actualizar contraseña'}
                  </button>
                </form>
              )}

              {activeModal === 'edit_cedula' && (
                <form onSubmit={handleSaveCedula}>
                  <p style={{ color: '#94a3b8', fontSize: '0.84rem', marginBottom: '0.9rem' }}>
                    Tu cédula te permitirá recordar el correo asociado a tu cuenta si alguna vez lo olvidas.
                  </p>
                  <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
                    <div
                      style={{
                        display: 'flex',
                        borderRadius: '8px',
                        overflow: 'hidden',
                        border: '1px solid rgba(255,255,255,0.12)',
                        backgroundColor: 'rgba(15, 23, 42, 0.7)',
                      }}
                    >
                      {['V', 'E'].map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setCedulaPrefix(p)}
                          style={{
                            padding: '0 0.9rem',
                            border: 'none',
                            cursor: 'pointer',
                            fontWeight: 700,
                            backgroundColor: cedulaPrefix === p ? 'var(--accent-primary, #3b82f6)' : 'transparent',
                            color: cedulaPrefix === p ? '#fff' : '#94a3b8',
                          }}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      className="form-input"
                      style={{ flex: 1 }}
                      placeholder="Solo dígitos"
                      value={cedulaDigits}
                      onChange={(e) => setCedulaDigits(e.target.value.replace(/\D/g, ''))}
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-primary w-full" style={{ padding: '0.7rem' }} disabled={loading}>
                    {loading ? 'Guardando...' : 'Guardar cédula'}
                  </button>
                </form>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default AccountSecurityCard;

