import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { authApi } from '@civiccore/sdk';
import { KeyRound, X, Mail, CheckCircle2, AlertTriangle, Eye, EyeOff } from 'lucide-react';

export function AccountRecoveryModal({ isOpen, onClose, initialEmail = '', onRecovered }) {
  const [activeTab, setActiveTab] = useState('password'); // 'password' | 'email'
  const [step, setStep] = useState(1); // 1: pedir correo, 2: OTP + nueva clave
  const [email, setEmail] = useState(initialEmail || '');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [infoMessage, setInfoMessage] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Tab 2: Recordar correo
  const [cedulaPrefix, setCedulaPrefix] = useState('V');
  const [cedulaDigits, setCedulaDigits] = useState('');
  const [lookupResult, setLookupResult] = useState(null);

  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setEmail(initialEmail || '');
      setStep(1);
      setCode('');
      setNewPassword('');
      setConfirmPassword('');
      setInfoMessage('');
      setError('');
      setSuccessMsg('');
      setLookupResult(null);
    }
  }, [isOpen, initialEmail]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (!isOpen) return null;

  const extractErr = (err) =>
    err?.response?.data?.detail || err?.message || 'Ocurrió un error. Intenta nuevamente.';

  const handleRequestOtp = async (e) => {
    if (e) e.preventDefault();
    setError('');
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Por favor ingresa un correo electrónico válido.');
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
      setError(extractErr(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = code.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setError('Ingresa el código de 6 dígitos que recibiste en tu correo.');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      await authApi.resetPassword(cleanEmail, cleanCode, newPassword);
      setSuccessMsg('¡Contraseña actualizada! Ya puedes iniciar sesión con tu nueva clave.');
      setTimeout(() => {
        if (onRecovered) onRecovered(cleanEmail);
        onClose();
      }, 1600);
    } catch (err) {
      setError(extractErr(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLookupEmail = async (e) => {
    e.preventDefault();
    setError('');
    setLookupResult(null);
    const digits = cedulaDigits.replace(/\D/g, '');
    if (digits.length < 5) {
      setError('Ingresa al menos 5 dígitos de tu cédula.');
      return;
    }
    setLoading(true);
    try {
      const res = await authApi.lookupEmailHint(`${cedulaPrefix}-${digits}`);
      setLookupResult(res);
    } catch (err) {
      setError(extractErr(err));
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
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
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="glass-card animate-slide-up"
        style={{
          width: '100%',
          maxWidth: '430px',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: '1.5rem',
          borderRadius: '16px',
          backgroundColor: 'var(--bg-secondary)',
          border: '1px solid rgba(148, 163, 184, 0.2)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <KeyRound size={20} color="#38bdf8" />
            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: '#f8fafc' }}>
              Recuperar Acceso
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Pestañas */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '4px',
            backgroundColor: 'rgba(15, 23, 42, 0.7)',
            padding: '4px',
            borderRadius: '10px',
            marginBottom: '1.1rem',
          }}
        >
          {[
            { id: 'password', label: 'Recuperar clave' },
            { id: 'email', label: 'Recordar correo' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setError('');
                setSuccessMsg('');
              }}
              style={{
                padding: '0.55rem',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.85rem',
                fontWeight: 600,
                backgroundColor: activeTab === tab.id ? 'var(--accent-primary, #3b82f6)' : 'transparent',
                color: activeTab === tab.id ? '#fff' : '#94a3b8',
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {error && (
          <div
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.14)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#fca5a5',
              padding: '0.65rem 0.85rem',
              borderRadius: '10px',
              fontSize: '0.84rem',
              marginBottom: '0.9rem',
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
              padding: '0.75rem 0.85rem',
              borderRadius: '10px',
              fontSize: '0.85rem',
              marginBottom: '0.9rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <CheckCircle2 size={18} />
            <span>{successMsg}</span>
          </div>
        )}

        {activeTab === 'password' ? (
          step === 1 ? (
            <form onSubmit={handleRequestOtp}>
              <p style={{ color: '#94a3b8', fontSize: '0.85rem', lineHeight: 1.5, marginBottom: '1rem' }}>
                Ingresa el correo electrónico de tu cuenta. Te enviaremos un código de 6 dígitos para crear una nueva contraseña.
              </p>
              <div className="form-group">
                <label className="form-label">Correo electrónico</label>
                <div style={{ position: 'relative' }}>
                  <Mail size={16} className="text-muted" style={{ position: 'absolute', top: '13px', left: '12px' }} />
                  <input
                    type="email"
                    className="form-input"
                    style={{ paddingLeft: '2.3rem' }}
                    placeholder="ejemplo@gmail.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
              </div>
              <button type="submit" className="btn btn-primary w-full" style={{ marginTop: '0.5rem', padding: '0.7rem' }} disabled={loading}>
                {loading ? 'Enviando código...' : 'Enviar código de 6 dígitos'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleResetPassword}>
              {infoMessage && (
                <div
                  style={{
                    backgroundColor: 'rgba(56, 189, 248, 0.1)',
                    border: '1px solid rgba(56, 189, 248, 0.3)',
                    color: '#bae6fd',
                    borderRadius: '10px',
                    padding: '0.65rem 0.85rem',
                    fontSize: '0.82rem',
                    lineHeight: 1.45,
                    marginBottom: '0.9rem',
                  }}
                >
                  {infoMessage}
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Código de 6 dígitos</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  className="form-input"
                  style={{ textAlign: 'center', fontSize: '1.35rem', letterSpacing: '0.4rem', fontWeight: 700 }}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Nueva contraseña</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="form-input"
                    style={{ paddingRight: '2.5rem' }}
                    placeholder="Mínimo 6 caracteres"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    style={{
                      position: 'absolute',
                      right: '10px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: '#94a3b8',
                      cursor: 'pointer',
                    }}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Confirmar nueva contraseña</label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="form-input"
                  placeholder="Repite la nueva contraseña"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>

              <button type="submit" className="btn btn-primary w-full" style={{ marginTop: '0.4rem', padding: '0.7rem' }} disabled={loading}>
                {loading ? 'Actualizando...' : 'Guardar nueva contraseña'}
              </button>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.85rem', fontSize: '0.82rem' }}>
                <button
                  type="button"
                  disabled={cooldown > 0 || loading}
                  onClick={handleRequestOtp}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: cooldown > 0 ? '#64748b' : '#38bdf8',
                    cursor: cooldown > 0 ? 'default' : 'pointer',
                    fontWeight: 600,
                    padding: 0,
                  }}
                >
                  {cooldown > 0 ? `Reenviar código (${cooldown}s)` : 'Reenviar código'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep(1);
                    setError('');
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#38bdf8',
                    cursor: 'pointer',
                    fontWeight: 600,
                    padding: 0,
                  }}
                >
                  Cambiar correo
                </button>
              </div>
            </form>
          )
        ) : (
          <form onSubmit={handleLookupEmail}>
            <p style={{ color: '#94a3b8', fontSize: '0.85rem', lineHeight: 1.5, marginBottom: '1rem' }}>
              Ingresa tu número de cédula para mostrarte una pista protegida del correo asociado a tu cuenta.
            </p>
            <div className="form-group">
              <label className="form-label">Cédula de identidad</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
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
            </div>

            <button type="submit" className="btn btn-primary w-full" style={{ padding: '0.7rem' }} disabled={loading}>
              {loading ? 'Buscando...' : 'Buscar mi correo'}
            </button>

            {lookupResult && (
              <div
                style={{
                  marginTop: '1rem',
                  padding: '0.9rem',
                  borderRadius: '12px',
                  backgroundColor: lookupResult.found ? 'rgba(16, 185, 129, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                  border: lookupResult.found
                    ? '1px solid rgba(16, 185, 129, 0.35)'
                    : '1px solid rgba(245, 158, 11, 0.35)',
                }}
              >
                {lookupResult.found ? (
                  <>
                    <div style={{ color: '#34d399', fontSize: '0.8rem', fontWeight: 700 }}>Correo encontrado:</div>
                    <div style={{ color: '#f8fafc', fontSize: '1.05rem', fontWeight: 700, margin: '0.25rem 0 0.45rem' }}>
                      {lookupResult.email_hint}
                    </div>
                    <p style={{ color: '#cbd5e1', fontSize: '0.8rem', margin: '0 0 0.65rem' }}>
                      Si reconoces este correo, úsalo para iniciar sesión o restablecer tu clave.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('password');
                        setStep(1);
                      }}
                      style={{
                        width: '100%',
                        padding: '0.55rem',
                        borderRadius: '8px',
                        border: '1px solid rgba(16, 185, 129, 0.45)',
                        backgroundColor: 'rgba(16, 185, 129, 0.18)',
                        color: '#34d399',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                      }}
                    >
                      Ir a recuperar contraseña
                    </button>
                  </>
                ) : (
                  <div style={{ display: 'flex', gap: '0.5rem', color: '#fde68a', fontSize: '0.82rem', lineHeight: 1.45 }}>
                    <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>
                      {lookupResult.message ||
                        'No encontramos una cuenta con esa cédula. Contacta a soporte o al fundador de tu mutual.'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}

export default AccountRecoveryModal;

