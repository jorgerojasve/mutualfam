import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuthStore, membershipApi } from '@civiccore/sdk';
import { CheckCircle2, HelpCircle } from 'lucide-react';
import { EnvBadge } from '../../components/Common/EnvBadge';
import { getEnvironmentConfig } from '../../utils/env';

const SUPPORT_EMAIL = 'mutualfam@gmail.com';

const Register = () => {
  const { register, isAuthenticated } = useAuthStore();
  const envConfig = getEnvironmentConfig();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const tokenParam = searchParams.get('token');
  const inviteToken = tokenParam || (() => {
    try { return localStorage.getItem('pending_join_token'); } catch (_) { return null; }
  })();

  const [formData, setFormData] = useState({
    nombre: '',
    apellido: '',
    cedulaPrefix: 'V',
    cedula: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [successInfo, setSuccessInfo] = useState(null);

  useEffect(() => {
    if (isAuthenticated && !isLoading && !successInfo) {
      navigate('/', { replace: true });
    }
  }, [isAuthenticated, isLoading, successInfo, navigate]);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    if (formData.password !== formData.confirmPassword) {
      setError('Las contraseñas no coinciden');
      return;
    }

    if (formData.password.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres');
      return;
    }

    const cleanDigits = formData.cedula.replace(/\D/g, '');
    if (!cleanDigits || cleanDigits.length < 5) {
      setError('Ingresa solo los dígitos de tu cédula (mínimo 5 dígitos).');
      return;
    }

    setIsLoading(true);
    try {
      const fullName = `${formData.nombre.trim()} ${formData.apellido.trim()}`.trim();
      await register({
        full_name: fullName,
        first_name: formData.nombre.trim(),
        last_name: formData.apellido.trim(),
        identifier: `${formData.cedulaPrefix || 'V'}-${cleanDigits}`,
        email: formData.email.trim(),
        password: formData.password,
      });

      if (inviteToken) {
        try {
          const joinRes = await membershipApi.joinOrganization(inviteToken);
          try {
            localStorage.removeItem('pending_join_token');
            if (joinRes?.organization_id) {
              localStorage.setItem('organizationId', String(joinRes.organization_id));
              localStorage.setItem('active_org_id', String(joinRes.organization_id));
            }
          } catch (_) {}
          setSuccessInfo('¡Cuenta creada y unido a tu mutual exitosamente!');
          setTimeout(() => {
            navigate('/loans', { replace: true });
          }, 1000);
        } catch (joinErr) {
          console.warn('Auto-join error:', joinErr);
          const detail = joinErr?.response?.data?.detail || joinErr?.message || '';
          if (detail && detail.includes('utilizada')) {
            alert(detail);
          }
          setSuccessInfo('¡Cuenta creada exitosamente!');
          setTimeout(() => {
            navigate('/select-mutual', { replace: true });
          }, 1000);
        }
      } else {
        setSuccessInfo('¡Cuenta creada exitosamente!');
        setTimeout(() => {
          navigate('/select-mutual', { replace: true });
        }, 1000);
      }
    } catch (err) {
      const errorMsg = typeof err === 'string' ? err : (err?.message || 'Error al crear la cuenta');
      setError(errorMsg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSupportEmail = () => {
    const subject = encodeURIComponent('[MutualFam] Problema al registrarme');
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}`;
  };

  const inputStyle = {
    width: '100%',
    padding: '0.8rem 0.95rem',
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
      <div className="glass-card auth-card animate-slide-up">
        <div className="auth-logo" style={{ marginBottom: '1.15rem' }}>
          <img
            src={envConfig.isQA ? '/logo-qa.png' : '/logo.png'}
            alt="Mutual Familiar"
            style={{ width: '64px', height: '64px', borderRadius: '16px', marginBottom: '8px', objectFit: 'contain' }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', justifyContent: 'center', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: '1.45rem', margin: 0, fontWeight: 700, color: '#f8fafc', letterSpacing: '-0.02em' }}>
              Mutual Familiar
            </h2>
            <span className="badge-beta" style={{ padding: '3px 9px', fontSize: '11px' }}>
              • BETA
            </span>
            <EnvBadge size="small" />
          </div>
        </div>

        {inviteToken && (
          <div
            style={{
              backgroundColor: 'rgba(56, 189, 248, 0.1)',
              border: '1px solid rgba(56, 189, 248, 0.3)',
              color: '#38bdf8',
              borderRadius: '10px',
              padding: '0.5rem 0.75rem',
              fontSize: '0.78rem',
              marginBottom: '0.85rem',
              textAlign: 'center',
              fontWeight: 500,
              lineHeight: 1.35,
            }}
          >
            ✨ Invitación activa: al registrarte entrarás directo a tu mutual.
          </div>
        )}

        {successInfo && (
          <div style={{ marginBottom: '0.85rem' }}>
            <div
              role="status"
              style={{
                width: '100%',
                padding: '0.65rem 0.85rem',
                borderRadius: '12px',
                backgroundColor: 'rgba(16, 185, 129, 0.16)',
                border: '1px solid rgba(16, 185, 129, 0.4)',
                color: '#6ee7b7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                fontSize: '0.82rem',
                fontWeight: 600,
                lineHeight: 1.35,
                textAlign: 'center',
                whiteSpace: 'normal',
                wordBreak: 'break-word',
              }}
            >
              <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              <span>{successInfo}</span>
            </div>
          </div>
        )}

        {error && (
          <div style={{ marginBottom: '0.85rem' }}>
            <div
              role="alert"
              style={{
                width: '100%',
                padding: '0.65rem 0.85rem',
                borderRadius: '12px',
                backgroundColor: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                color: '#fca5a5',
                fontSize: '0.82rem',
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
          <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '0.75rem' }}>
            <input
              type="text"
              name="nombre"
              style={{ ...inputStyle, flex: 1 }}
              value={formData.nombre}
              onChange={handleChange}
              placeholder="Nombre"
              autoCapitalize="words"
              required
            />
            <input
              type="text"
              name="apellido"
              style={{ ...inputStyle, flex: 1 }}
              value={formData.apellido}
              onChange={handleChange}
              placeholder="Apellido"
              autoCapitalize="words"
              required
            />
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <select
              value={formData.cedulaPrefix || 'V'}
              onChange={(e) => setFormData((prev) => ({ ...prev, cedulaPrefix: e.target.value }))}
              style={{
                ...inputStyle,
                width: '72px',
                padding: '0.8rem 0.4rem',
                textAlign: 'center',
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              <option value="V">V</option>
              <option value="E">E</option>
            </select>
            <input
              type="text"
              inputMode="numeric"
              name="cedula"
              style={{ ...inputStyle, flex: 1 }}
              value={formData.cedula}
              onChange={(e) => setFormData((prev) => ({ ...prev, cedula: e.target.value.replace(/\D/g, '') }))}
              placeholder="Cédula (solo dígitos)"
              maxLength={10}
              required
            />
          </div>

          <div style={{ marginBottom: '0.75rem' }}>
            <input
              type="email"
              name="email"
              style={inputStyle}
              value={formData.email}
              onChange={handleChange}
              placeholder="Correo electrónico"
              autoComplete="email"
              required
            />
          </div>

          <div style={{ marginBottom: '0.75rem', position: 'relative' }}>
            <input
              type={showPassword ? 'text' : 'password'}
              name="password"
              style={{ ...inputStyle, paddingRight: '5.2rem' }}
              value={formData.password}
              onChange={handleChange}
              placeholder="Contraseña (mín. 6 caracteres)"
              autoComplete="new-password"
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
                fontSize: '0.86rem',
                fontWeight: 500,
                cursor: 'pointer',
                padding: '4px 6px',
              }}
            >
              {showPassword ? 'Ocultar' : 'Mostrar'}
            </button>
          </div>

          <div style={{ marginBottom: '1.15rem' }}>
            <input
              type={showPassword ? 'text' : 'password'}
              name="confirmPassword"
              style={inputStyle}
              value={formData.confirmPassword}
              onChange={handleChange}
              placeholder="Confirmar contraseña"
              autoComplete="new-password"
              required
            />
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
            disabled={isLoading}
          >
            {isLoading ? 'Creando cuenta...' : 'Registrarse'}
          </button>
        </form>

        <div className="text-center" style={{ marginTop: '1.1rem' }}>
          <Link
            to="/login"
            style={{
              color: '#94a3b8',
              fontSize: '0.9rem',
              textDecoration: 'underline',
              textUnderlineOffset: '3px',
            }}
          >
            ¿Ya tienes cuenta? Inicia sesión
          </Link>
        </div>

        <div className="text-center" style={{ marginTop: '1.15rem' }}>
          <button
            type="button"
            onClick={handleSupportEmail}
            style={{
              background: 'none',
              border: 'none',
              color: '#64748b',
              fontSize: '0.8rem',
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
    </div>
  );
};

export default Register;
