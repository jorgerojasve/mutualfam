import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@civiccore/sdk';
import {
  Users,
  MessageSquare,
  Mail,
  Copy,
  Check,
  Info,
  Code,
  CheckCircle,
  RefreshCw,
  LogOut,
  ChevronDown,
  ChevronUp,
  Shield,
  AlertTriangle,
  Sparkles
} from 'lucide-react';
import { EnvBadge } from '../../components/Common/EnvBadge';
import { AccountSecurityCard } from '../../components/Common/AccountSecurityCard';
import { PersonalBalanceCard } from '../../components/Common/PersonalBalanceCard';
import { WebPushCard } from '../../components/Common/WebPushCard';
import { disableWebPush } from '../../utils/webPush';
import { getEnvironmentConfig } from '../../utils/env';
import { checkForWebUpdate, applyWebUpdate } from '../../utils/versionCheck';
import packageJson from '../../../package.json';

const SUPPORT_EMAIL = 'mutualfam@gmail.com';
const APP_VERSION = packageJson.version || '1.2.10';

export default function ProfileAndSettings() {
  const { user, activeOrg, logout, isOffline, loadUser } = useAuthStore();
  const navigate = useNavigate();
  const envConfig = getEnvironmentConfig();

  const [copiedEmail, setCopiedEmail] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2500);
    } catch (_) {
      const el = document.createElement('textarea');
      el.value = SUPPORT_EMAIL;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2500);
    }
  };

  const handleSupportEmail = () => {
    const subject = encodeURIComponent(`[MutualFam Beta v${APP_VERSION}] Consulta o Reporte Beta`);
    const bodyLines = [
      'Escribe aquí tu consulta, duda o reporte:',
      '[Describe lo que necesitas o el fallo que experimentaste...]',
      '',
      '--------------------------------------------------',
      'Información técnica de diagnóstico (Beta):',
      `- Aplicación: Mutual Familiar`,
      `- Versión instalada: v${APP_VERSION}`,
      `- Entorno: ${envConfig.label || 'QA'}`,
      `- Dispositivo: Web Safari / Navegador Móvil`,
      `- Usuario: ${user?.email || 'No registrado'}`,
      `- Mutual activa: ${activeOrg?.name || 'Ninguna'}`,
      '--------------------------------------------------',
    ];
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${encodeURIComponent(bodyLines.join('\n'))}`;
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateMsg('Consultando versión en el servidor...');
    try {
      const res = await checkForWebUpdate();
      if (res.hasUpdate) {
        setUpdateMsg(`¡Nueva versión disponible (${res.latestVersion ? `v${res.latestVersion}` : ''})! Actualizando aplicación...`);
        setTimeout(() => {
          applyWebUpdate(res.latestVersion);
        }, 1200);
      } else {
        setCheckingUpdate(false);
        setUpdateMsg(`¡Estás al día! Tienes instalada la versión más reciente (v${APP_VERSION}).`);
        setTimeout(() => {
          setUpdateMsg('');
        }, 4000);
      }
    } catch (_) {
      setCheckingUpdate(false);
      setUpdateMsg('No se pudo verificar la versión. Intenta nuevamente.');
      setTimeout(() => {
        setUpdateMsg('');
      }, 4000);
    }
  };

  return (
    <div className="profile-container animate-fade-in">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
        <h1 className="profile-screen-title" style={{ margin: 0 }}>Perfil y Ajustes</h1>
        {!activeOrg && (
          <button
            type="button"
            onClick={() => navigate('/select-mutual')}
            style={{
              padding: '6px 12px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--card-border)',
              color: 'var(--accent-primary)',
              fontSize: '0.82rem',
              fontWeight: 700,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            ← Mis Mutuales
          </button>
        )}
      </div>

      {/* Tarjeta: Mi Cuenta / Perfil Conectado */}
      <div className="profile-card" style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
        <div style={{
          width: '50px',
          height: '50px',
          borderRadius: '50%',
          backgroundColor: 'var(--accent-primary)',
          color: '#ffffff',
          display: 'grid',
          placeItems: 'center',
          fontSize: '1.3rem',
          fontWeight: '700',
          flexShrink: 0
        }}>
          {((user?.first_name || user?.nombre || user?.email || 'U')[0]).toUpperCase()}
        </div>
        <div style={{ flex: 1 }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: '700', color: '#f8fafc', margin: 0 }}>
            {`${user?.first_name || user?.nombre || ''} ${user?.last_name || user?.apellido || ''}`.trim() || user?.email || 'Usuario'}
          </h2>
          <p style={{ fontSize: '0.85rem', color: '#94a3b8', margin: '0.2rem 0 0 0' }}>
            {user?.email || (isOffline ? 'Modo sin conexión' : 'Cargando datos...')}
          </p>
        </div>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.4rem',
          backgroundColor: isOffline ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
          border: isOffline ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid rgba(16, 185, 129, 0.3)',
          padding: '0.25rem 0.65rem',
          borderRadius: '999px',
          color: isOffline ? '#fbbf24' : '#34d399',
          fontSize: '0.75rem',
          fontWeight: '600'
        }}>
          <span style={{
            width: '7px',
            height: '7px',
            borderRadius: '50%',
            backgroundColor: isOffline ? '#f59e0b' : '#10b981'
          }} />
          <span>{isOffline ? 'Sin conexión' : 'Conectado'}</span>
        </div>
      </div>

      {/* Tarjeta: Mi Balance Personal (Homologada con Android, primera tarjeta visible) */}
      <PersonalBalanceCard />

      {/* Tarjeta 1: Mi Mutual Activa (Homologada con Android) */}
      <div className="profile-card">
        <div className="profile-card-header">
          <Users size={20} className="profile-icon-blue" />
          <h2 className="profile-card-title">Mi Mutual Activa</h2>
        </div>
        <p className="profile-card-text">
          Nombre: <strong className="profile-highlight-text">{activeOrg?.name || 'Ninguna seleccionada'}</strong>
        </p>
        <p className="profile-card-text" style={{ marginBottom: '0.85rem' }}>
          Rol: <strong className="profile-highlight-text">
            {activeOrg?.role === 'founder' ? 'Fundador' : activeOrg ? 'Miembro' : 'Sin mutual'}
          </strong>
        </p>
        <p className="profile-help-text">
          Si no puedes ver tus datos, es probable que tu sesión haya expirado o la base de datos se haya reiniciado.
        </p>
      </div>

      {/* Tarjeta: Seguridad de la Cuenta (Homologada con Android) */}
      <AccountSecurityCard
        user={user}
        isOffline={isOffline}
        onUserUpdated={loadUser}
      />

      {/* Tarjeta: Notificaciones Push (Web / PWA) e Instalación */}
      <WebPushCard isOffline={isOffline} />

      {/* Tarjeta 2: Soporte y Ayuda Beta (Homologada con Android) */}
      <div className="profile-card">
        <div className="profile-card-header">
          <MessageSquare size={20} className="profile-icon-green" />
          <h2 className="profile-card-title">Soporte y Ayuda Beta</h2>
        </div>
        <p className="profile-support-desc">
          ¿Tienes dudas, sugerencias o encontraste algún error en la aplicación? Como usuario beta, tu comunicación directa con el equipo es fundamental para mejorar la plataforma.
        </p>

        <button
          type="button"
          className="profile-support-btn"
          onClick={handleSupportEmail}
        >
          <Mail size={18} />
          <span>Contactar a Soporte por Email</span>
        </button>

        <div className="profile-email-row">
          <span className="profile-email-label">@</span>
          <span className="profile-email-text">{SUPPORT_EMAIL}</span>
          <button
            type="button"
            className="profile-copy-btn"
            onClick={handleCopyEmail}
            title="Copiar email de soporte"
          >
            {copiedEmail ? <Check size={16} className="text-green-400" /> : <Copy size={16} className="text-blue-400" />}
          </button>
          {copiedEmail && <span className="profile-copy-toast">¡Copiado!</span>}
        </div>
      </div>

      {/* Tarjeta 3: Acerca de la App (Homologada con Android) */}
      <div className="profile-card">
        <div className="profile-card-header">
          <Info size={20} className="profile-icon-cyan" />
          <h2 className="profile-card-title">Acerca de la App</h2>
        </div>

        <div className="profile-about-row">
          <span className="profile-about-label">Aplicación</span>
          <span className="profile-about-value">Mutual Familiar</span>
        </div>

        <div className="profile-about-row">
          <span className="profile-about-label">Versión</span>
          <span
            className="profile-pill"
            style={{
              background: 'rgba(56, 189, 248, 0.14)',
              borderColor: 'rgba(56, 189, 248, 0.35)',
              color: '#38bdf8',
            }}
          >
            v{APP_VERSION}
          </span>
        </div>

        <div className="profile-about-row">
          <span className="profile-about-label">Fase</span>
          <span className="profile-pill profile-pill--beta">Beta (Familias)</span>
        </div>

        <div className="profile-about-row">
          <span className="profile-about-label">Entorno</span>
          <EnvBadge size="small" />
        </div>

        <div className="profile-about-row">
          <span className="profile-about-label">Desarrollador</span>
          <div className="profile-badge-author">
            <Code size={15} color="#38bdf8" />
            <span>Jorge Rojas</span>
          </div>
        </div>

        <div className="profile-about-row">
          <span className="profile-about-label">Analista de calidad</span>
          <div className="profile-badge-author">
            <CheckCircle size={15} color="#34d399" />
            <span>Maira Salazar</span>
          </div>
        </div>

        <div className="profile-about-row">
          <span className="profile-about-label">Analista de calidad (iOS)</span>
          <div className="profile-badge-author">
            <CheckCircle size={15} color="#38bdf8" />
            <span>Martín Vieira</span>
          </div>
        </div>

        <div className="profile-about-row" style={{ alignItems: 'flex-start' }}>
          <span className="profile-about-label" style={{ marginTop: '0.2rem' }}>Usuarios beta</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', alignItems: 'flex-end' }}>
            <div className="profile-badge-author">
              <Sparkles size={14} color="#fbbf24" />
              <span>Nora Salazar</span>
            </div>
            <div className="profile-badge-author">
              <Sparkles size={14} color="#fbbf24" />
              <span>Nilso Rafael Salazar</span>
            </div>
          </div>
        </div>

        <div className="profile-divider" />

        <button
          type="button"
          className="profile-update-btn"
          onClick={handleCheckUpdate}
          disabled={checkingUpdate}
        >
          <RefreshCw size={17} className={checkingUpdate ? 'animate-spin' : ''} />
          <span>{checkingUpdate ? 'Buscando actualizaciones...' : 'Buscar actualizaciones'}</span>
        </button>

        {updateMsg && (
          <p className="profile-update-feedback">{updateMsg}</p>
        )}
      </div>

      {/* Tarjeta 4: Opciones avanzadas y cuenta (plegable limpia) */}
      <div className="profile-card profile-card--collapsible">
        <button
          type="button"
          className="profile-collapse-header"
          onClick={() => setShowAdvanced(!showAdvanced)}
        >
          <div className="flex items-center gap-2">
            <Shield size={18} className="text-secondary" />
            <span className="text-sm font-semibold text-secondary">Información Personal y Cuenta</span>
          </div>
          {showAdvanced ? <ChevronUp size={18} className="text-secondary" /> : <ChevronDown size={18} className="text-secondary" />}
        </button>

        {showAdvanced && (
          <div className="profile-advanced-content animate-fade-in">
            <div className="profile-about-row">
              <span className="profile-about-label">Nombre</span>
              <span className="profile-about-value">{user?.nombre} {user?.apellido}</span>
            </div>
            <div className="profile-about-row">
              <span className="profile-about-label">Correo</span>
              <span className="profile-about-value text-xs">{user?.email}</span>
            </div>
            {user?.cedula && (
              <div className="profile-about-row">
                <span className="profile-about-label">Cédula</span>
                <span className="profile-about-value">{user.cedula}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Botón de Cerrar Sesión */}
      <button
        type="button"
        className="profile-logout-btn"
        onClick={async () => {
          await disableWebPush().catch(() => {});
          logout();
        }}
      >
        <LogOut size={18} />
        <span>Cerrar Sesión</span>
      </button>
    </div>
  );
}
