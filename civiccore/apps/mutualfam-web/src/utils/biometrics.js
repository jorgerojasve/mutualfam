import { authApi } from '@civiccore/sdk';

const ENROLLED_EMAIL_KEY = 'mutualfam_passkey_email';

function base64UrlToBuffer(base64url) {
  const padding = '='.repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function bufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function isBiometricAvailable() {
  if (
    typeof window === 'undefined' ||
    !window.PublicKeyCredential ||
    !navigator.credentials
  ) {
    return false;
  }
  try {
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return true;
  } catch (_) {
    return false;
  }
}

export function getEnrolledBiometricEmail() {
  try {
    return localStorage.getItem(ENROLLED_EMAIL_KEY) || '';
  } catch (_) {
    return '';
  }
}

export function setEnrolledBiometricEmail(email) {
  try {
    if (email) {
      localStorage.setItem(ENROLLED_EMAIL_KEY, String(email).trim().toLowerCase());
    }
  } catch (_) {}
}

export function clearEnrolledBiometricEmail() {
  try {
    localStorage.removeItem(ENROLLED_EMAIL_KEY);
  } catch (_) {}
}

function friendlyWebAuthnError(err) {
  if (!err) return 'No se pudo completar la verificación biométrica.';
  if (err.name === 'NotAllowedError') {
    return 'Verificación biométrica cancelada o no reconocida.';
  }
  if (err.name === 'InvalidStateError') {
    return 'Este dispositivo ya tiene una huella registrada para esta cuenta.';
  }
  if (err.name === 'SecurityError') {
    return 'La biometría requiere conexión segura HTTPS.';
  }
  if (err.name === 'NotSupportedError') {
    return 'Tu navegador o dispositivo no soporta este método biométrico.';
  }
  return err.message || 'Ocurrió un error al usar la huella dactilar.';
}

export async function registerBiometricPasskey(userEmail = '', deviceName = null) {
  const available = await isBiometricAvailable();
  if (!available) {
    throw new Error('Este dispositivo no tiene lector biométrico compatible disponible en el navegador.');
  }

  const { challenge_id, options } = await authApi.webAuthnRegisterOptions(deviceName);

  const publicKey = {
    ...options,
    challenge: base64UrlToBuffer(options.challenge),
    user: {
      ...options.user,
      id: base64UrlToBuffer(options.user.id),
    },
    excludeCredentials: (options.excludeCredentials || []).map((c) => ({
      ...c,
      id: base64UrlToBuffer(c.id),
    })),
  };

  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey });
  } catch (err) {
    throw new Error(friendlyWebAuthnError(err));
  }

  if (!cred) {
    throw new Error('No se obtuvo respuesta del sensor biométrico.');
  }

  const responsePayload = {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment || 'platform',
    response: {
      clientDataJSON: bufferToBase64Url(cred.response.clientDataJSON),
      attestationObject: bufferToBase64Url(cred.response.attestationObject),
      transports:
        typeof cred.response.getTransports === 'function'
          ? cred.response.getTransports()
          : [],
    },
    clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
  };

  const verified = await authApi.webAuthnRegisterVerify({
    challenge_id,
    credential: responsePayload,
    device_name: deviceName,
  });

  if (userEmail) {
    setEnrolledBiometricEmail(userEmail);
  }
  return verified;
}

export async function authenticateWithBiometric(email = '') {
  const available = await isBiometricAvailable();
  if (!available) {
    throw new Error('Este dispositivo no soporta ingreso biométrico en el navegador.');
  }

  const targetEmail = (email || getEnrolledBiometricEmail() || '').trim().toLowerCase() || null;
  const { challenge_id, options } = await authApi.webAuthnLoginOptions(targetEmail);

  const publicKey = {
    ...options,
    challenge: base64UrlToBuffer(options.challenge),
    allowCredentials: (options.allowCredentials || []).map((c) => ({
      ...c,
      id: base64UrlToBuffer(c.id),
    })),
  };

  let assertion;
  try {
    assertion = await navigator.credentials.get({ publicKey });
  } catch (err) {
    throw new Error(friendlyWebAuthnError(err));
  }

  if (!assertion) {
    throw new Error('No se obtuvo respuesta del sensor biométrico.');
  }

  const assertionPayload = {
    id: assertion.id,
    rawId: bufferToBase64Url(assertion.rawId),
    type: assertion.type,
    authenticatorAttachment: assertion.authenticatorAttachment || 'platform',
    response: {
      clientDataJSON: bufferToBase64Url(assertion.response.clientDataJSON),
      authenticatorData: bufferToBase64Url(assertion.response.authenticatorData),
      signature: bufferToBase64Url(assertion.response.signature),
      userHandle: assertion.response.userHandle
        ? bufferToBase64Url(assertion.response.userHandle)
        : null,
    },
    clientExtensionResults: assertion.getClientExtensionResults
      ? assertion.getClientExtensionResults()
      : {},
  };

  const tokenData = await authApi.webAuthnLoginVerify({
    challenge_id,
    credential: assertionPayload,
  });

  if (tokenData?.email) {
    setEnrolledBiometricEmail(tokenData.email);
  }
  return tokenData;
}
