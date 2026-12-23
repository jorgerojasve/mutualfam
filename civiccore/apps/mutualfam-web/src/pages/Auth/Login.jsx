import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuthStore, useManifest, membershipApi, authApi } from '@civiccore/sdk';
import { KeyRound, HelpCircle, Fingerprint } from 'lucide-react';
import { EnvBadge } from '../../components/Common/EnvBadge';
import { AccountRecoveryModal } from '../../components/Common/AccountRecoveryModal';
import { getEnvironmentConfig } from '../../utils/env';
import {
  isBiometricAvailable,
  getEnrolledBiometricEmail,
  authenticateWithBiometric,
  registerBiometricPasskey,
} from '../../utils/biometrics';
import { isIOSDevice } from '../../utils/webPush';

const SUPPORT_EMAIL = 'mutualfam@gmail.com';

const Login = () => {
  const { login, loginWithTokens, isAuthenticated } = useAuthStore();
  const manifest = useManifest();
  const envConfig = getEnvironmentConfig();
  const navigate = useNavigate();
  const [email, setEmail] = useState(() => getEnrolledBiometricEmail());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [bioLoading, setBioLoading] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [showBioOffer, setShowBioOffer] = useState(false);
  const [bioOfferError, setBioOfferError] = useState('');
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const isIOS = isIOSDevice();
  const bioLabel = isIOS ? 'Face ID / Touch ID' : 'huella dactilar';

  useEffect(() => {
    isBiometricAvailable().then(setBioAvailable).catch(() => {});
  }, []);

  useEffect(() => {
    if (isAuthenticated && !isLoading && !showBioOffer) {
      const authState = useAuthStore.getState();
      const orgs = authState.organizations || [];
      if (orgs.length === 0) {
        navigate('/select-mutual', { replace: true });
      } else {
        navigate('/loans', { replace: true });
      }
    }
  }, [isAuthenticated, isLoading, showBioOffer, navigate]);

  const completePostLoginNavigation = async () => {
    const pendingToken = (() => {
      try { return localStorage.getItem('pending_join_token'); } catch (_) { return null; }
    })();
    if (pendingToken) {
      try {
        const joinRes = await membershipApi.joinOrganization(pendingToken);
        localStorage.removeItem('pending_join_token');
        if (joinRes?.organization_id) {
          localStorage.setItem('organizationId', String(joinRes.organization_id));
          localStorage.setItem('active_org_id', String(joinRes.organization_id));
        }
        navigate('/loans', { replace: true });
        return;
      } catch (joinErr) {
        console.warn('Auto-join post-login error:', joinErr);
      }
    }

    const authState = useAuthStore.getState();
    const orgs = authState.organizations || [];
    if (orgs.length === 0) {
      navigate('/select-mutual', { replace: true });
    } else if (orgs.length === 1) {
      navigate('/loans', { replace: true });
    } else {
      const stored = localStorage.getItem('active_org_id');
      navigate(stored ? '/loans' : '/select-mutual', { replace: true });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      await login(cleanEmail, password);

      // Sugerir activación biométrica automáticamente en el primer login si el dispositivo es compatible
      const dismissKey = `mutualfam_bio_prompt_dismissed_${cleanEmail}`;
      const alreadyDismissed = (() => {
        try { return localStorage.getItem(dismissKey) === '1'; } catch (_) { return false; }
      })();
      const enrolledHere = getEnrolledBiometricEmail() === cleanEmail;

      if (bioAvailable && !alreadyDismissed && !enrolledHere) {
        try {
          const credsRes = await authApi.listWebAuthnCredentials();
          const hasCreds = (credsRes?.credentials || []).length > 0;
          if (!hasCreds) {
            setShowBioOffer(true);
            setIsLoading(false);
            return;
          }
        } catch (_) {}
      }

      await completePostLoginNavigation();
    } catch (err) {
      setError(err?.message || 'Error al iniciar sesión');
    } finally {
      setIsLoading(false);
    }
  };

  const handleAcceptBioOffer = async () => {
    setBioOfferError('');
    setBioLoading(true);
    try {
      await registerBiometricPasskey(email.trim().toLowerCase());
      setShowBioOffer(false);
      await completePostLoginNavigation();
    } catch (err) {
      setBioOfferError(err?.message || 'No se pudo registrar la huella. Puedes intentarlo nuevamente o continuar.');
    } finally {
      setBioLoading(false);
    }
  };

  const handleDismissBioOffer = async () => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (cleanEmail) localStorage.setItem(`mutualfam_bio_prompt_dismissed_${cleanEmail}`, '1');
    } catch (_) {}
    setShowBioOffer(false);
    await completePostLoginNavigation();
  };

  const handleBiometricLogin = async () => {
    setError(null);
    setBioLoading(true);
    try {
      const tokenData = await authenticateWithBiometric(email.trim());
      await loginWithTokens(tokenData.access_token, tokenData.refresh_token);
      await completePostLoginNavigation();
    } catch (err) {
      setError(err?.message || 'No se pudo ingresar con huella dactilar');
    } finally {
      setBioLoading(false);
    }
  };

  const handleSupportEmail = () => {
    const subject = encodeURIComponent('[MutualFam] Problema para ingresar');
    const body = encodeURIComponent(
      `Hola equipo Mutual Familiar,\n\nTengo problemas para ingresar a mi cuenta (${email || 'sin correo ingresado'}).\n\nDetalle:\n`
    );
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
  };

  const inputStyle = {
    width: '100%',
    padding: '0.85rem 1rem',
    backgroundColor: 'var(--bg-primary)',
    border: '1px solid var(--card-border)',
    borderRadius: '12px',
    color: '#f8fafc',
    fontSize: '16px',
    outline: 'none',
    boxSizing: 'border-box',
  };

  return (
    <div className="auth-container">
      <div
        className="glass-card auth-card animate-slide-up"
        style={manifest.coverImage ? { backgroundImage: `url(${manifest.coverImage})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}}
      >
        <div className="auth-logo">
          <img
            src={envConfig.isQA ? '/logo-qa.png' : '/logo.png'}
            alt="Mutual Familiar"
            style={{ width: '74px', height: '74px', borderRadius: '18px', marginBottom: '10px', objectFit: 'contain' }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', justifyContent: 'center', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: '1.55rem', margin: 0, fontWeight: 700, color: '#f8fafc', letterSpacing: '-0.02em' }}>
              Mutual Familiar
            </h2>
            <span className="badge-beta" style={{ padding: '3px 9px', fontSize: '11px' }}>
              • BETA
            </span>
            <EnvBadge size="small" />
          </div>
        </div>

        {error && (
          <div style={{ marginBottom: '1rem' }}>
            <div
              role="alert"
              style={{
                width: '100%',
                padding: '0.75rem 0.9rem',
                borderRadius: '12px',
                backgroundColor: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                color: '#fca5a5',
                fontSize: '0.85rem',
                fontWeight: 500,
                lineHeight: 1.4,
                textAlign: 'center',
                whiteSpace: 'normal',
                wordBreak: 'break-word',
                overflowWrap: 'anywhere',
              }}
            >
              {error}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '0.85rem' }}>
            <input
              type="email"
              style={inputStyle}
              placeholder="Correo electrónico"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </div>

          <div style={{ marginBottom: '1.25rem', position: 'relative' }}>
            <input
              type={showPassword ? 'text' : 'password'}
              style={{ ...inputStyle, paddingRight: '5.2rem' }}
              placeholder="Contraseña"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'none',
                border: 'none',
                color: '#94a3b8',
                fontSize: '0.88rem',
                fontWeight: 500,
                cursor: 'pointer',
                padding: '4px 6px',
              }}
            >
              {showPassword ? 'Ocultar' : 'Mostrar'}
            </button>
          </div>

          <button
            type="submit"
            className="btn btn-primary w-full"
            style={{
              padding: '0.9rem 1rem',
              borderRadius: '12px',
              fontSize: '1rem',
              fontWeight: 700,
            }}
            disabled={isLoading || bioLoading}
          >
            {isLoading ? 'Autenticando...' : 'Iniciar Sesión'}
          </button>

          {bioAvailable && (
            <button
              type="button"
              onClick={handleBiometricLogin}
              disabled={isLoading || bioLoading}
              style={{
                width: '100%',
                marginTop: '0.7rem',
                padding: '0.82rem 1rem',
                borderRadius: '12px',
                border: '1px solid var(--card-border)',
                backgroundColor: 'var(--bg-primary)',
                color: '#e2e8f0',
                fontSize: '0.94rem',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                cursor: 'pointer',
              }}
            >
              <Fingerprint size={19} color="var(--accent-primary)" />
              <span>{bioLoading ? 'Verificando...' : `Ingresar con ${bioLabel}`}</span>
            </button>
          )}
        </form>

        <div className="text-center" style={{ marginTop: '1.25rem' }}>
          <button
            type="button"
            onClick={() => setRecoveryOpen(true)}
            style={{
              background: 'none',
              border: 'none',
              color: '#38bdf8',
              fontSize: '0.9rem',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.4rem',
            }}
          >
            <KeyRound size={15} />
            <span>¿Olvidaste tu contraseña o tu correo?</span>
          </button>
        </div>

        <div className="text-center" style={{ marginTop: '1.15rem' }}>
          <Link
            to="/register"
            style={{
              color: '#94a3b8',
              fontSize: '0.92rem',
              textDecoration: 'underline',
              textUnderlineOffset: '3px',
            }}
          >
            ¿No tienes cuenta? Regístrate
          </Link>
        </div>

        <div className="text-center" style={{ marginTop: '1.4rem' }}>
          <button
            type="button"
            onClick={handleSupportEmail}
            style={{
              background: 'none',
              border: 'none',
              color: '#64748b',
              fontSize: '0.82rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.35rem',
            }}
          >
            <HelpCircle size={14} />
            <span>¿Problemas para ingresar? Contactar a soporte</span>
          </button>
        </div>
      </div>

      <AccountRecoveryModal
        isOpen={recoveryOpen}
        onClose={() => setRecoveryOpen(false)}
        initialEmail={email}
      />

      {/* Modal sugerencia automática de ingreso biométrico tras primer login */}
      {showBioOffer && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.25rem',
            zIndex: 99999,
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '380px',
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--card-border)',
              borderRadius: '20px',
              padding: '1.6rem 1.35rem',
              textAlign: 'center',
              boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45)',
            }}
          >
            <div
              style={{
                width: '60px',
                height: '60px',
                borderRadius: '50%',
                backgroundColor: 'rgba(16, 185, 129, 0.16)',
                border: '1px solid rgba(16, 185, 129, 0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 1rem',
              }}
            >
              <Fingerprint size={30} color="var(--accent-primary)" />
            </div>

            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.2rem', fontWeight: 700, color: '#f8fafc' }}>
              {isIOS ? '¿Activar ingreso con Face ID?' : '¿Activar ingreso con huella?'}
            </h3>
            <p style={{ margin: '0 0 1.2rem', fontSize: '0.86rem', color: '#94a3b8', lineHeight: 1.45 }}>
              {isIOS
                ? 'La próxima vez podrás entrar a Mutual Familiar con Face ID o Touch ID en 1 segundo, sin escribir tu contraseña.'
                : 'La próxima vez podrás entrar a Mutual Familiar con tu huella dactilar en 1 segundo, sin escribir tu contraseña.'}
            </p>

            {bioOfferError && (
              <div
                style={{
                  marginBottom: '0.9rem',
                  padding: '0.6rem 0.8rem',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.4)',
                  color: '#fca5a5',
                  fontSize: '0.8rem',
                  lineHeight: 1.35,
                }}
              >
                {bioOfferError}
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary w-full"
              onClick={handleAcceptBioOffer}
              disabled={bioLoading}
              style={{
                padding: '0.88rem 1rem',
                borderRadius: '12px',
                fontSize: '0.96rem',
                fontWeight: 700,
                marginBottom: '0.65rem',
              }}
            >
              <Fingerprint size={18} />
              <span>{bioLoading ? 'Verificando huella...' : 'Sí, activar con mi huella'}</span>
            </button>

            <button
              type="button"
              onClick={handleDismissBioOffer}
              disabled={bioLoading}
              style={{
                width: '100%',
                padding: '0.7rem',
                borderRadius: '10px',
                background: 'transparent',
                border: 'none',
                color: '#94a3b8',
                fontSize: '0.88rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Ahora no
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Login;
