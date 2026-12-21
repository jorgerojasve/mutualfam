import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  CheckCircle2,
  Download,
  Globe,
  RefreshCw,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import './InviteLanding.css';
import { EnvBadge } from '../../components/Common/EnvBadge';
import { getEnvironmentConfig } from '../../utils/env';
import { isIOSDevice, isStandalonePwa } from '../../utils/webPush';
import {
  getDeferredInstallPrompt,
  subscribeInstallPrompt,
  triggerPwaInstall,
} from '../../utils/pwaInstall';

export default function InstallPwa() {
  const envConfig = getEnvironmentConfig();
  const [installPrompt, setInstallPrompt] = useState(() => getDeferredInstallPrompt());
  const [installed, setInstalled] = useState(() => isStandalonePwa());
  const [justInstalled, setJustInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const isIOS = isIOSDevice();

  useEffect(() => {
    document.title = envConfig.isQA
      ? 'Actualizar a MutualFam QA (App Instalable)'
      : 'Actualizar a MutualFam (App Instalable)';

    const unsub = subscribeInstallPrompt((ev) => {
      setInstallPrompt(ev);
      if (!ev && isStandalonePwa()) {
        setInstalled(true);
      }
    });
    return unsub;
  }, [envConfig.isQA]);

  const handleInstall = async () => {
    setInstalling(true);
    try {
      const res = await triggerPwaInstall();
      if (res?.outcome === 'accepted') {
        setJustInstalled(true);
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <main className="il-page">
      <div className="il-bg" aria-hidden="true" />

      <section className="il-card" style={{ maxWidth: '480px' }}>
        {!envConfig.isProd && (
          <div
            style={{
              backgroundColor: envConfig.bgColor,
              border: `1px solid ${envConfig.borderColor}`,
              color: envConfig.color,
              borderRadius: '12px',
              padding: '0.6rem 0.9rem',
              fontSize: '0.82rem',
              marginBottom: '1.15rem',
              textAlign: 'center',
              fontWeight: 600,
            }}
          >
            {envConfig.bannerText}
          </div>
        )}

        <header className="il-header" style={{ marginBottom: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <img
              src={envConfig.isQA ? '/logo-qa.png' : '/logo.png'}
              alt="MutualFam"
              style={{
                width: '56px',
                height: '56px',
                borderRadius: '16px',
                boxShadow: '0 8px 20px rgba(0,0,0,0.35)',
              }}
            />
            <EnvBadge size="medium" />
          </div>

          <p className="il-eyebrow">Actualización Rápida</p>
          <h1 className="il-title" style={{ fontSize: '1.55rem' }}>
            Instala la nueva <span className="il-gradient">{envConfig.appName}</span>
          </h1>
          <p className="il-lead">
            Ahora se instala directo desde tu navegador en 2 segundos, sin archivos pesados ni advertencias de seguridad.
          </p>
        </header>

        {/* 3 beneficios compactos */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '0.5rem',
            marginBottom: '1.25rem',
          }}
        >
          <div style={{ background: 'rgba(15, 23, 42, 0.55)', border: '1px solid rgba(148,163,184,0.18)', borderRadius: '12px', padding: '0.65rem 0.4rem', textAlign: 'center' }}>
            <Sparkles size={18} style={{ color: '#34d399', margin: '0 auto 0.25rem' }} />
            <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#f1f5f9' }}>Menos de 2 MB</div>
          </div>
          <div style={{ background: 'rgba(15, 23, 42, 0.55)', border: '1px solid rgba(148,163,184,0.18)', borderRadius: '12px', padding: '0.65rem 0.4rem', textAlign: 'center' }}>
            <Bell size={18} style={{ color: '#60a5fa', margin: '0 auto 0.25rem' }} />
            <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#f1f5f9' }}>Push nativo</div>
          </div>
          <div style={{ background: 'rgba(15, 23, 42, 0.55)', border: '1px solid rgba(148,163,184,0.18)', borderRadius: '12px', padding: '0.65rem 0.4rem', textAlign: 'center' }}>
            <RefreshCw size={18} style={{ color: '#a78bfa', margin: '0 auto 0.25rem' }} />
            <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#f1f5f9' }}>Auto-actualiza</div>
          </div>
        </div>

        {/* Estado principal */}
        {installed ? (
          <div
            style={{
              background: 'rgba(16, 185, 129, 0.14)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              borderRadius: '14px',
              padding: '1rem',
              textAlign: 'center',
              marginBottom: '1rem',
            }}
          >
            <CheckCircle2 size={32} style={{ color: '#34d399', margin: '0 auto 0.5rem' }} />
            <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.05rem', color: '#f8fafc' }}>
              ¡Ya estás usando la nueva versión!
            </h2>
            <p style={{ margin: '0 0 0.9rem', fontSize: '0.84rem', color: '#cbd5e1' }}>
              Tu app ya está instalada y se actualizará automáticamente en el futuro.
            </p>
            <Link to="/loans" className="il-btn il-btn--primary" style={{ width: '100%' }}>
              Entrar a MutualFam
            </Link>
          </div>
        ) : justInstalled ? (
          <div
            style={{
              background: 'rgba(16, 185, 129, 0.14)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              borderRadius: '14px',
              padding: '1.1rem',
              marginBottom: '1rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              <CheckCircle2 size={22} style={{ color: '#34d399', flexShrink: 0 }} />
              <strong style={{ color: '#6ee7b7', fontSize: '0.98rem' }}>
                ¡Instalación iniciada con éxito!
              </strong>
            </div>
            <ol style={{ margin: '0.4rem 0 0.75rem', paddingLeft: '1.2rem', fontSize: '0.84rem', color: '#e2e8f0', lineHeight: 1.55 }}>
              <li>Busca el nuevo ícono de <strong>{envConfig.appName}</strong> en tu pantalla de inicio y ábrelo.</li>
              <li>Inicia sesión con tu correo y contraseña habituales.</li>
              <li>En <strong>Perfil</strong>, toca <strong>"Activar notificaciones push"</strong>.</li>
            </ol>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.5rem',
                background: 'rgba(15, 23, 42, 0.55)',
                padding: '0.65rem 0.75rem',
                borderRadius: '10px',
                fontSize: '0.78rem',
                color: '#cbd5e1',
              }}
            >
              <Trash2 size={15} style={{ color: '#94a3b8', flexShrink: 0, marginTop: '2px' }} />
              <span>
                Cuando confirmes que ya entraste en la nueva app, puedes desinstalar la versión anterior para liberar ~90 MB de espacio.
              </span>
            </div>
          </div>
        ) : installPrompt ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1rem' }}>
            <button
              type="button"
              id="one-tap-install-pwa"
              onClick={handleInstall}
              disabled={installing}
              className="il-btn il-btn--primary"
              style={{
                width: '100%',
                padding: '1rem 1.25rem',
                fontSize: '1.05rem',
                background: 'linear-gradient(135deg, #10b981, #059669)',
                boxShadow: '0 8px 24px rgba(16, 185, 129, 0.35)',
              }}
            >
              <Download size={20} aria-hidden="true" />
              <span>{installing ? 'Instalando...' : `Instalar ${envConfig.appName} ahora`}</span>
            </button>
            <p style={{ margin: 0, fontSize: '0.78rem', color: '#94a3b8', textAlign: 'center' }}>
              Al tocar el botón, confirma en el aviso de Chrome y aparecerá el ícono en tu pantalla de inicio.
            </p>
          </div>
        ) : isIOS ? (
          <div className="il-ios-guide" style={{ marginBottom: '1rem' }}>
            <div className="il-ios-guide__step">
              <span className="il-ios-guide__num">1</span>
              <span>En Safari, toca <strong>Compartir</strong> (el ícono <strong>⎋</strong> en la barra inferior).</span>
            </div>
            <div className="il-ios-guide__step">
              <span className="il-ios-guide__num">2</span>
              <span>Selecciona <strong>"Agregar a pantalla de inicio"</strong> y luego <strong>"Agregar"</strong>.</span>
            </div>
          </div>
        ) : (
          <div
            style={{
              background: 'rgba(30, 41, 59, 0.65)',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              borderRadius: '14px',
              padding: '0.95rem 1rem',
              marginBottom: '1rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.45rem' }}>
              <Smartphone size={18} style={{ color: '#60a5fa' }} />
              <strong style={{ color: '#f1f5f9', fontSize: '0.9rem' }}>Instálala en 2 toques desde Chrome:</strong>
            </div>
            <ol style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.83rem', color: '#cbd5e1', lineHeight: 1.55 }}>
              <li>Toca el menú de <strong>tres puntos (⋮)</strong> arriba a la derecha en Chrome.</li>
              <li>Selecciona <strong>"Instalar aplicación"</strong> o <strong>"Agregar a la pantalla principal"</strong>.</li>
            </ol>
          </div>
        )}

        {!installed && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <Link to="/login" className="il-btn il-btn--secondary" style={{ width: '100%' }}>
              <Globe size={16} aria-hidden="true" />
              <span>Abrir e Iniciar Sesión ahora</span>
            </Link>

            <Link
              to="/invite"
              style={{
                textAlign: 'center',
                fontSize: '0.78rem',
                color: '#94a3b8',
                textDecoration: 'underline',
                marginTop: '0.25rem',
              }}
            >
              ¿Prefieres descargar el archivo APK tradicional?
            </Link>
          </div>
        )}
      </section>

      <p className="il-footer">Plataforma Cívica Mutual Familiar</p>
    </main>
  );
}
