import React, { useEffect, useState } from 'react';
import { Bell, BellOff, CheckCircle2, Download, Send, Smartphone, AlertCircle } from 'lucide-react';
import {
  disableWebPush,
  enableWebPush,
  getWebPushStatus,
  isIOSDevice,
  isStandalonePwa,
  sendTestWebPush,
} from '../../utils/webPush';
import {
  getDeferredInstallPrompt,
  subscribeInstallPrompt,
  triggerPwaInstall,
} from '../../utils/pwaInstall';

export function WebPushCard({ isOffline = false }) {
  const [status, setStatus] = useState({
    supported: true,
    permission: 'default',
    subscribed: false,
    needsIosHomeScreen: false,
  });
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });
  const [installPrompt, setInstallPrompt] = useState(() => getDeferredInstallPrompt());
  const [installed, setInstalled] = useState(() => isStandalonePwa());

  const refreshStatus = async () => {
    const s = await getWebPushStatus();
    setStatus(s);
    setInstalled(isStandalonePwa());
  };

  useEffect(() => {
    refreshStatus();
    const unsub = subscribeInstallPrompt((ev) => {
      setInstallPrompt(ev);
      if (!ev) setInstalled(isStandalonePwa());
    });
    return unsub;
  }, []);

  const handleEnable = async () => {
    setLoading(true);
    setFeedback({ type: '', text: '' });
    try {
      await enableWebPush();
      await refreshStatus();
      setFeedback({
        type: 'success',
        text: '¡Notificaciones activadas! Ya recibirás avisos de préstamos, colectas y asambleas.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.message || 'No se pudieron activar las notificaciones.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDisable = async () => {
    setLoading(true);
    setFeedback({ type: '', text: '' });
    try {
      await disableWebPush();
      await refreshStatus();
      setFeedback({
        type: 'info',
        text: 'Notificaciones desactivadas en este dispositivo.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await sendTestWebPush();
      setFeedback({
        type: 'success',
        text: res?.message || 'Notificación de prueba enviada. Revisa la barra superior en unos segundos.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.message || 'No se pudo enviar la notificación de prueba.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleInstall = async () => {
    const res = await triggerPwaInstall();
    if (res?.outcome === 'accepted') {
      setInstalled(true);
      setFeedback({
        type: 'success',
        text: '¡MutualFam se está instalando en tu pantalla de inicio!',
      });
    }
  };

  const isActive = status.supported && status.permission === 'granted' && status.subscribed;
  const isDenied = status.permission === 'denied';
  const iosNeedsInstall = isIOSDevice() && !installed;

  return (
    <div className="profile-card">
      <div className="profile-card-header" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <Bell size={20} className="profile-icon-blue" />
          <h2 className="profile-card-title">Notificaciones y App Instalable</h2>
        </div>
        {isActive && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.3rem',
              fontSize: '0.72rem',
              fontWeight: 700,
              color: '#34d399',
              background: 'rgba(16, 185, 129, 0.14)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              padding: '0.2rem 0.55rem',
              borderRadius: '999px',
            }}
          >
            <CheckCircle2 size={13} /> Activas
          </span>
        )}
      </div>

      {/* Instalación PWA en 1 toque (Android Chrome / Desktop) o estado instalado */}
      {installed ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.55rem 0.75rem',
            borderRadius: '10px',
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            color: '#6ee7b7',
            fontSize: '0.82rem',
            marginBottom: '0.85rem',
          }}
        >
          <Smartphone size={16} />
          <span>App instalada en pantalla de inicio (modo pantalla completa).</span>
        </div>
      ) : installPrompt ? (
        <button
          type="button"
          onClick={handleInstall}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.5rem',
            padding: '0.75rem 1rem',
            borderRadius: '12px',
            border: '1px solid rgba(59, 130, 246, 0.45)',
            background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
            color: '#ffffff',
            fontWeight: 700,
            fontSize: '0.9rem',
            cursor: 'pointer',
            marginBottom: '0.85rem',
          }}
        >
          <Download size={17} />
          <span>Instalar MutualFam en pantalla de inicio</span>
        </button>
      ) : iosNeedsInstall ? (
        <div
          style={{
            padding: '0.65rem 0.8rem',
            borderRadius: '10px',
            background: 'rgba(59, 130, 246, 0.1)',
            border: '1px solid rgba(59, 130, 246, 0.25)',
            color: '#bfdbfe',
            fontSize: '0.8rem',
            lineHeight: 1.45,
            marginBottom: '0.85rem',
          }}
        >
          🍏 <strong>iPhone:</strong> Para activar notificaciones push, primero toca <strong>Compartir (⎋)</strong> en Safari → <strong>Agregar a pantalla de inicio</strong> y abre MutualFam desde su ícono.
        </div>
      ) : null}

      {/* Estado y controles de Web Push */}
      <p className="profile-support-desc" style={{ marginBottom: '0.75rem' }}>
        {isActive
          ? 'Recibirás avisos inmediatos cuando aprueben un pago, te prometan un aporte o haya una votación en tu mutual.'
          : 'Activa las notificaciones para enterarte al instante de préstamos, pagos, colectas y votaciones.'}
      </p>

      {isDenied && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.5rem',
            padding: '0.65rem 0.75rem',
            borderRadius: '10px',
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            color: '#fca5a5',
            fontSize: '0.8rem',
            marginBottom: '0.75rem',
          }}
        >
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            Bloqueaste las notificaciones en tu navegador. Para reactivarlas, toca el ícono de candado/ajustes junto a la barra de dirección y permite Notificaciones.
          </span>
        </div>
      )}

      <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
        {!isActive ? (
          <button
            type="button"
            className="profile-support-btn"
            onClick={handleEnable}
            disabled={loading || isOffline || isDenied || (!status.supported && !iosNeedsInstall)}
            style={{ flex: 1, minWidth: '180px' }}
          >
            <Bell size={17} />
            <span>{loading ? 'Activando...' : 'Activar notificaciones push'}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              className="profile-update-btn"
              onClick={handleTest}
              disabled={testing || isOffline}
              style={{ flex: 1, minWidth: '150px', marginTop: 0 }}
            >
              <Send size={16} />
              <span>{testing ? 'Enviando...' : 'Probar notificación'}</span>
            </button>
            <button
              type="button"
              onClick={handleDisable}
              disabled={loading || isOffline}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.4rem',
                padding: '0.65rem 0.9rem',
                borderRadius: '10px',
                border: '1px solid rgba(148, 163, 184, 0.3)',
                background: 'rgba(15, 23, 42, 0.5)',
                color: '#cbd5e1',
                fontSize: '0.84rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <BellOff size={15} />
              <span>Desactivar</span>
            </button>
          </>
        )}
      </div>

      {feedback.text && (
        <p
          style={{
            marginTop: '0.65rem',
            marginBottom: 0,
            fontSize: '0.8rem',
            color:
              feedback.type === 'error'
                ? '#fca5a5'
                : feedback.type === 'success'
                  ? '#6ee7b7'
                  : '#93c5fd',
          }}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
