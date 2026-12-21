import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuthStore, membershipApi } from '@civiccore/sdk';
import { UserPlus, Mail, Lock, User, FileText, CheckCircle2 } from 'lucide-react';
import { EnvBadge } from '../../components/Common/EnvBadge';
import { getEnvironmentConfig } from '../../utils/env';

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
    cedula: '',
    email: '',
    password: '',
    confirmPassword: ''
  });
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
      setError("Las contraseñas no coinciden");
      return;
    }
    
    if (formData.password.length < 6) {
      setError("La contraseña debe tener al menos 6 caracteres");
      return;
    }

    setIsLoading(true);
    try {
      const fullName = `${formData.nombre.trim()} ${formData.apellido.trim()}`.trim();
      await register({
        full_name: fullName,
        first_name: formData.nombre.trim(),
        last_name: formData.apellido.trim(),
        identifier: `${formData.cedulaPrefix || 'V'}-${formData.cedula.replace(/\D/g, '')}`,
        email: formData.email.trim(),
        password: formData.password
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
          setSuccessInfo("¡Cuenta creada y unido a tu mutual exitosamente!");
          setTimeout(() => {
            navigate('/loans', { replace: true });
          }, 1000);
        } catch (joinErr) {
          console.warn("Auto-join error:", joinErr);
          const detail = joinErr?.response?.data?.detail || joinErr?.message || '';
          if (detail && detail.includes('utilizada')) {
            alert(detail);
          }
          setSuccessInfo("¡Cuenta creada exitosamente!");
          setTimeout(() => {
            navigate('/select-mutual', { replace: true });
          }, 1000);
        }
      } else {
        setSuccessInfo("¡Cuenta creada exitosamente!");
        setTimeout(() => {
          navigate('/select-mutual', { replace: true });
        }, 1000);
      }
    } catch (err) {
      const errorMsg = typeof err === 'string' ? err : (err?.message || "Error al crear la cuenta");
      setError(errorMsg);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="glass-card auth-card animate-slide-up" style={{ maxWidth: '460px', padding: '1.25rem 1.15rem' }}>
        {/* Encabezado homologado con Android */}
        <div style={{ textAlign: 'center', marginBottom: '0.85rem' }}>
          <img
            src={envConfig.isQA ? '/logo-qa.png' : '/logo.png'}
            alt="Mutual Familiar"
            style={{ width: '56px', height: '56px', borderRadius: '14px', marginBottom: '8px', objectFit: 'contain' }}
          />
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'center' }}>
            <h2 className="text-gradient" style={{ fontSize: '1.45rem', margin: 0, fontWeight: 700 }}>Mutual Familiar</h2>
            <EnvBadge size="small" />
          </div>
          <p className="text-muted" style={{ fontSize: '0.8rem', margin: '0.2rem 0 0' }}>
            {envConfig.tagline || 'Crea tu cuenta y únete a la mutual'}
          </p>
        </div>

        {!envConfig.isProd && (
          <div style={{
            backgroundColor: envConfig.bgColor,
            border: `1px solid ${envConfig.borderColor}`,
            color: envConfig.color,
            borderRadius: '6px',
            padding: '0.35rem 0.6rem',
            fontSize: '0.72rem',
            marginBottom: '0.75rem',
            textAlign: 'center',
            fontWeight: 500,
            lineHeight: 1.25,
          }}>
            {envConfig.bannerText}
          </div>
        )}

        {inviteToken && (
          <div style={{
            backgroundColor: 'rgba(56, 189, 248, 0.1)',
            border: '1px solid rgba(56, 189, 248, 0.3)',
            color: '#38bdf8',
            borderRadius: '6px',
            padding: '0.4rem 0.6rem',
            fontSize: '0.75rem',
            marginBottom: '0.75rem',
            textAlign: 'center',
            fontWeight: 500,
            lineHeight: 1.3,
          }}>
            ✨ Invitación activa: al registrarte entrarás directo a tu mutual.
          </div>
        )}

        {successInfo && (
          <div style={{ marginBottom: '0.75rem' }}>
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
          <div style={{ marginBottom: '0.75rem' }}>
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
          <div className="flex gap-2" style={{ marginBottom: '0.65rem' }}>
            <div className="flex-1">
              <label className="form-label" style={{ fontSize: '0.78rem', marginBottom: '0.25rem' }}>Nombre</label>
              <div style={{ position: 'relative' }}>
                <User className="text-muted" size={15} style={{ position: 'absolute', top: '10px', left: '10px' }} />
                <input 
                  type="text" 
                  name="nombre"
                  className="form-input" 
                  style={{ padding: '0.55rem 0.5rem 0.55rem 2rem', fontSize: '16px' }}
                  value={formData.nombre}
                  onChange={handleChange}
                  placeholder="Tu nombre"
                  required
                />
              </div>
            </div>

            <div className="flex-1">
              <label className="form-label" style={{ fontSize: '0.78rem', marginBottom: '0.25rem' }}>Apellido</label>
              <div style={{ position: 'relative' }}>
                <User className="text-muted" size={15} style={{ position: 'absolute', top: '10px', left: '10px' }} />
                <input 
                  type="text" 
                  name="apellido"
                  className="form-input" 
                  style={{ padding: '0.55rem 0.5rem 0.55rem 2rem', fontSize: '16px' }}
                  value={formData.apellido}
                  onChange={handleChange}
                  placeholder="Tu apellido"
                  required
                />
              </div>
            </div>
          </div>

          <div style={{ marginBottom: '0.65rem' }}>
            <label className="form-label" style={{ fontSize: '0.78rem', marginBottom: '0.25rem' }}>Cédula de Identidad</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <select
                value={formData.cedulaPrefix || 'V'}
                onChange={(e) => setFormData((prev) => ({ ...prev, cedulaPrefix: e.target.value }))}
                className="form-input"
                style={{ width: '74px', padding: '0.55rem 0.4rem', fontSize: '15px', fontWeight: '700', textAlign: 'center' }}
              >
                <option value="V">V</option>
                <option value="E">E</option>
              </select>
              <div style={{ position: 'relative', flex: 1 }}>
                <FileText className="text-muted" size={15} style={{ position: 'absolute', top: '10px', left: '10px' }} />
                <input 
                  type="text"
                  inputMode="numeric"
                  name="cedula"
                  className="form-input" 
                  style={{ padding: '0.55rem 0.5rem 0.55rem 2rem', fontSize: '16px' }}
                  value={formData.cedula}
                  onChange={(e) => setFormData((prev) => ({ ...prev, cedula: e.target.value.replace(/\D/g, '') }))}
                  placeholder="Solo dígitos (ej. 12345678)"
                  maxLength={10}
                  required
                />
              </div>
            </div>
          </div>

          <div style={{ marginBottom: '0.65rem' }}>
            <label className="form-label" style={{ fontSize: '0.78rem', marginBottom: '0.25rem' }}>Correo Electrónico</label>
            <div style={{ position: 'relative' }}>
              <Mail className="text-muted" size={15} style={{ position: 'absolute', top: '10px', left: '10px' }} />
              <input 
                type="email" 
                name="email"
                className="form-input" 
                style={{ padding: '0.55rem 0.5rem 0.55rem 2rem', fontSize: '16px' }}
                value={formData.email}
                onChange={handleChange}
                placeholder="correo@ejemplo.com"
                required
              />
            </div>
          </div>

          <div className="flex gap-2" style={{ marginBottom: '0.9rem' }}>
            <div className="flex-1">
              <label className="form-label" style={{ fontSize: '0.78rem', marginBottom: '0.25rem' }}>Contraseña</label>
              <div style={{ position: 'relative' }}>
                <Lock className="text-muted" size={15} style={{ position: 'absolute', top: '10px', left: '10px' }} />
                <input 
                  type="password" 
                  name="password"
                  className="form-input" 
                  style={{ padding: '0.55rem 0.5rem 0.55rem 2rem', fontSize: '16px' }}
                  value={formData.password}
                  onChange={handleChange}
                  placeholder="Mín. 6 car."
                  required
                />
              </div>
            </div>

            <div className="flex-1">
              <label className="form-label" style={{ fontSize: '0.78rem', marginBottom: '0.25rem' }}>Confirmar</label>
              <div style={{ position: 'relative' }}>
                <Lock className="text-muted" size={15} style={{ position: 'absolute', top: '10px', left: '10px' }} />
                <input 
                  type="password" 
                  name="confirmPassword"
                  className="form-input" 
                  style={{ padding: '0.55rem 0.5rem 0.55rem 2rem', fontSize: '16px' }}
                  value={formData.confirmPassword}
                  onChange={handleChange}
                  placeholder="Repite pass"
                  required
                />
              </div>
            </div>
          </div>

          <button 
            type="submit" 
            id="register-submit-btn"
            className="btn btn-primary w-full" 
            style={{ 
              padding: '0.85rem 1rem', 
              fontSize: '1rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              backgroundColor: 'var(--accent-primary)',
              borderColor: 'transparent',
              color: '#ffffff',
              boxShadow: '0 4px 14px 0 var(--shadow-glow, rgba(16, 185, 129, 0.4))',
              cursor: 'pointer'
            }}
            disabled={isLoading || Boolean(successInfo)}
          >
            <UserPlus size={18} />
            {isLoading ? 'Registrando...' : 'Crear Cuenta'}
          </button>
        </form>

        <div className="text-center" style={{ marginTop: '0.85rem' }}>
          <p className="text-secondary" style={{ fontSize: '0.82rem', margin: 0 }}>
            ¿Ya tienes cuenta?{' '}
            <Link to="/login" style={{ color: 'var(--accent-primary)', textDecoration: 'none', fontWeight: 500 }}>
              Inicia sesión aquí
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Register;
