import React from 'react';
import { getEnvironmentConfig } from '../../utils/env';

/**
 * Pastilla/Badge indicadora del entorno de ejecución.
 * Solo se muestra si NO es producción, o con modo showProd=true si se desea.
 */
export function EnvBadge({ size = 'medium', showProd = false, className = '' }) {
  const config = getEnvironmentConfig();

  if (config.isProd && !showProd) {
    return null;
  }

  const isSmall = size === 'small';
  const padding = isSmall ? '0.15rem 0.5rem' : '0.25rem 0.75rem';
  const fontSize = isSmall ? '0.7rem' : '0.75rem';

  return (
    <span
      className={`env-badge ${className}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.35rem',
        padding,
        fontSize,
        fontWeight: 700,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        borderRadius: '9999px',
        backgroundColor: config.bgColor,
        color: config.color,
        border: `1px solid ${config.borderColor}`,
        boxShadow: `0 0 10px ${config.bgColor}`,
        verticalAlign: 'middle',
      }}
    >
      <span
        style={{
          width: '6px',
          height: '6px',
          borderRadius: '50%',
          backgroundColor: config.color,
          boxShadow: `0 0 6px ${config.color}`,
        }}
      />
      {config.badgeText || config.label}
    </span>
  );
}

/**
 * Cintillo superior global para alertar al usuario cuando esté en QA o Dev.
 */
export function EnvTopBanner() {
  const config = getEnvironmentConfig();

  if (config.isProd || !config.bannerText) {
    return null;
  }

  const compactText = config.isQA
    ? '🧪 ENTORNO DE PRUEBAS (QA) • DATOS AISLADOS'
    : '🛠️ ENTORNO DE DESARROLLO (DEV) • LOCAL';

  return (
    <div
      style={{
        backgroundColor: 'var(--header-bg)',
        padding: '6px 16px 2px 16px',
        zIndex: 50,
      }}
    >
      <div
        style={{
          backgroundColor: config.bgColor,
          border: `1px solid ${config.borderColor}`,
          color: config.color,
          borderRadius: '9999px',
          padding: '4px 12px',
          fontSize: '0.68rem',
          fontWeight: 700,
          textAlign: 'center',
          letterSpacing: '0.04em',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.4rem',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        <span
          style={{
            width: '6px',
            height: '6px',
            borderRadius: '50%',
            backgroundColor: config.color,
            flexShrink: 0,
          }}
        />
        <span>{compactText}</span>
      </div>
    </div>
  );
}

export default EnvBadge;
