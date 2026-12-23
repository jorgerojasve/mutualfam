import { getConfig } from './config.js';

// ─────────────────────────────────────────────
// Fetch Wrapper con Auth automática
// ─────────────────────────────────────────────

const request = async (endpoint, options = {}) => {
  const { baseURL, storage } = getConfig();
  const token = await storage.getItem('jwt_token');

  const orgId = (await storage.getItem('active_org_id')) || (await storage.getItem('organizationId')) || getConfig().manifest?.organizationId || '1';

  const headers = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'X-Organization-ID': String(orgId),
    ...options.headers,
  };

  // Solo forzamos application/json si el body NO es FormData
  // El navegador asume multipart/form-data automáticamente cuando es FormData
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(`${baseURL}${endpoint}`, {
      ...options,
      headers,
    });
  } catch (netErr) {
    const errorMsg = netErr?.message === 'Failed to fetch'
      ? 'No se pudo conectar con el servidor. Por favor verifica tu conexión o intenta nuevamente en unos segundos.'
      : (netErr?.message || 'Error de conexión con el servidor');
    throw new Error(errorMsg);
  }

  let rawText = '';
  try {
    rawText = await response.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch (_) {
      data = null;
    }

    if (!response.ok) {
      if (response.status === 401) {
        // Limpieza de sesión
        try {
          storage.removeItem('jwt_token');
        } catch (_) {}
      }
      let message = 'Ocurrió un error en el servidor.';
      if (typeof data?.detail === 'string') {
        message = data.detail;
      } else if (Array.isArray(data?.detail)) {
        // Formato FastAPI 422: [{ loc: [...], msg: "..." }]
        message = data.detail.map(d => d.msg || JSON.stringify(d)).join(', ');
      } else if (data?.detail && typeof data.detail === 'object') {
        message = data.detail.message || JSON.stringify(data.detail);
      } else if (data?.message) {
        message = data.message;
      } else if (rawText) {
        message = `Error del servidor (${response.status}): ${rawText.slice(0, 150)}`;
      }

      // Interceptor de Membresía Revocada / Expulsión (HTTP 403)
      if (response.status === 403 && (
        message.toLowerCase().includes('revocada') ||
        message.toLowerCase().includes('expulsad') ||
        message.toLowerCase().includes('no perteneces a esta mutual')
      )) {
        try {
          await storage.removeItem('active_org_id');
          await storage.removeItem('organizationId');
          await storage.removeItem('cached_active_org');
          if (orgId) {
            await storage.removeItem(`cached_members_${orgId}`);
            await storage.removeItem(`cached_asambleas_${orgId}`);
          }
          if (typeof window !== 'undefined' && window.location && !window.location.pathname.includes('/select-mutual') && !window.location.pathname.includes('/login')) {
            window.location.href = '/select-mutual';
          }
        } catch (_) {}
      }

      throw new Error(message);
    }
    return data;
  } catch (error) {
    // If we already parsed the JSON and threw an Error with the detail, rethrow it
    if (error.message && error.message !== 'Unexpected end of JSON input' && !error.message.startsWith('Unexpected token')) {
        throw error;
    }
    if (!response.ok) {
      throw new Error(`Error del servidor (${response.status}):\n${rawText.slice(0, 200)}`);
    }
    throw error;
  }
};

// ─────────────────────────────────────────────
// Módulo: Autenticación
// ─────────────────────────────────────────────

export const authApi = {
  login: async (email, password) => {
    const { baseURL } = getConfig();
    const response = await fetch(`${baseURL}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `username=${encodeURIComponent(email)}&password=${encodeURIComponent(password)}`,
    });

    let rawText = '';
    let data = null;
    try {
      rawText = await response.text();
      data = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
      data = null;
    }
    if (!response.ok) {
      const msg =
        (typeof data?.detail === 'string' && data.detail) ||
        (data?.message) ||
        (response.status === 401 ? 'Correo o contraseña incorrectos.' : `Error del servidor (${response.status})`);
      throw new Error(msg);
    }
    return data;
  },
  register: (userData) => request('/membership/register', { method: 'POST', body: JSON.stringify(userData) }),
  me: () => request('/membership/me'),
  forgotPassword: (email) => request('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (email, code, new_password) => request('/auth/reset-password', { method: 'POST', body: JSON.stringify({ email, code, new_password }) }),
  lookupEmailHint: (identifier) => request('/auth/lookup-email-hint', { method: 'POST', body: JSON.stringify({ identifier }) }),
  changePassword: (current_password, new_password) => request('/auth/change-password', { method: 'POST', body: JSON.stringify({ current_password, new_password }) }),
  sendEmailVerification: (new_email = null) => request('/auth/send-email-verification', { method: 'POST', body: JSON.stringify(new_email ? { new_email } : {}) }),
  confirmEmail: (code, new_email = null) => request('/auth/confirm-email', { method: 'POST', body: JSON.stringify(new_email ? { code, new_email } : { code }) }),
  updateIdentifier: (identifier) => request('/auth/update-identifier', { method: 'POST', body: JSON.stringify({ identifier }) }),
  listWebAuthnCredentials: () => request('/auth/webauthn/credentials'),
  deleteWebAuthnCredential: (id) => request(`/auth/webauthn/credentials/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  webAuthnRegisterOptions: (device_name = null) => request('/auth/webauthn/register/options', { method: 'POST', body: JSON.stringify(device_name ? { device_name } : {}) }),
  webAuthnRegisterVerify: (payload) => request('/auth/webauthn/register/verify', { method: 'POST', body: JSON.stringify(payload) }),
  webAuthnLoginOptions: (email = null) => request('/auth/webauthn/login/options', { method: 'POST', body: JSON.stringify(email ? { email } : {}) }),
  webAuthnLoginVerify: (payload) => request('/auth/webauthn/login/verify', { method: 'POST', body: JSON.stringify(payload) }),
};

// ─────────────────────────────────────────────
// Módulo: Membresía
// ─────────────────────────────────────────────

export const membershipApi = {
  stats: () => request('/membership/stats'),
  getMembers: () => request('/membership/members'),
  canCreateOrganization: () => request('/membership/organizations/can-create'),
  createOrganization: (data) => request('/membership/organizations/create', { method: 'POST', body: JSON.stringify(data) }),
  joinOrganization: (token) => {
    let cleanToken = (token || '').toString().trim();
    if (cleanToken.includes('token=')) {
      cleanToken = cleanToken.split('token=')[1].split('&')[0];
    } else if (cleanToken.includes('join/')) {
      cleanToken = cleanToken.split('join/')[1].split('?')[0];
    }
    const compact = cleanToken.replace(/[\s-]/g, '').toUpperCase();
    const tokenToSend = compact.length === 8 ? compact : cleanToken;
    return request('/membership/organizations/join', { method: 'POST', body: JSON.stringify({ token: tokenToSend }) });
  },
  getInvite: (token) => request(`/membership/invites/${encodeURIComponent(token)}`),
  solicitarRetiro: (orgId) => request(`/membership/organizations/${orgId}/withdrawal/request`, { method: 'POST' }),
  consultarSolvencia: (orgId) => request(`/membership/organizations/${orgId}/solvencia`),
  solicitarBaja: () => request('/membership/withdrawal/request', { method: 'POST' }),
  cancelarBaja: () => request('/membership/withdrawal/cancel', { method: 'POST' }),
  estadoBaja: () => request('/membership/withdrawal/status'),
  estadoExpulsion: (memberId) => request(`/membership/expulsion/${memberId}`),
  obtenerEventosOrganizacion: () => request('/membership/organization/events'),
  getPersonalBalance: (scope = 'active_org') => request(`/membership/me/balance?scope=${encodeURIComponent(scope)}`),
  getVapidPublicKey: () => request('/membership/web-push/vapid-public-key'),
  subscribeWebPush: (payload) => request('/membership/web-push/subscribe', { method: 'POST', body: JSON.stringify(payload) }),
  unsubscribeWebPush: (endpoint) => request(`/membership/web-push/subscribe?endpoint=${encodeURIComponent(endpoint)}`, { method: 'DELETE' }),
  testWebPush: () => request('/membership/web-push/test', { method: 'POST' }),
};

// ─────────────────────────────────────────────
// Módulo: Mitosis (Escisión)
// ─────────────────────────────────────────────

export const mitosisApi = {
  exportSnapshot: (data) => request('/membership/mitosis/export', { method: 'POST', body: JSON.stringify(data) })
};

// ─────────────────────────────────────────────
// Módulo: Préstamos Familiares
// ─────────────────────────────────────────────

export const loansApi = {
  getLoans: () => request('/loans/'),
  createLoan: (data) => request('/loans/', { method: 'POST', body: JSON.stringify(data) }),
  cancelLoan: (loanId) => request(`/loans/${loanId}`, { method: 'DELETE' }),
  contribute: (loanId, data) => request(`/loans/${loanId}/contribute`, { method: 'POST', body: JSON.stringify(data) }),
  notifyPayment: (contribId, data) => request(`/loans/contributions/${contribId}/notify_payment`, { method: 'POST', body: JSON.stringify(data) }),
  verifyPayment: (contribId) => request(`/loans/contributions/${contribId}/verify_payment`, { method: 'POST' }),
  cancelContribution: (contribId) => request(`/loans/contributions/${contribId}`, { method: 'DELETE' }),
  notifyRepayment: (contribId, data) => request(`/loans/contributions/${contribId}/repay`, { method: 'POST', body: JSON.stringify(data) }),
  verifyRepayment: (repayId) => request(`/loans/repayments/${repayId}/verify`, { method: 'POST' }),
  uploadFile: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return request('/upload/', { method: 'POST', body: formData });
  },
  getPaymentMethods: () => request('/config/payment_methods'),
  savePaymentMethods: (data) => request('/config/payment_methods', { method: 'POST', body: JSON.stringify(data) }),
  updatePaymentMethods: (data) => {
    const payload = typeof data === 'string'
      ? { payment_methods_json: data }
      : (data && data.payment_methods_json !== undefined ? data : { payment_methods_json: JSON.stringify(data || {}) });
    return request('/config/payment_methods', { method: 'POST', body: JSON.stringify(payload) });
  },
  getBanks: () => request('/config/banks')
};

// ─────────────────────────────────────────────
// Módulo: Fondos Comunes Familiares
// ─────────────────────────────────────────────

export const fundsApi = {
  getFunds: () => request('/funds/'),
  createFund: (data) => request('/funds/', { method: 'POST', body: JSON.stringify(data) }),
  contribute: (fundId, data) => request(`/funds/${fundId}/contribute`, { method: 'POST', body: JSON.stringify(data) })
};

// ─────────────────────────────────────────────
// Módulo: Colectas Solidarias ("Vacas")
// ─────────────────────────────────────────────

export const colectasApi = {
  getColectas: (estado = null) => request(estado ? `/colectas/?estado=${encodeURIComponent(estado)}` : '/colectas/'),
  getColecta: (id) => request(`/colectas/${id}`),
  getRates: (tasaFija = null) => request(tasaFija ? `/colectas/tasas?tasa_fija=${encodeURIComponent(tasaFija)}` : '/colectas/tasas'),
  createColecta: (data) => request('/colectas/', { method: 'POST', body: JSON.stringify(data) }),
  pledgeCommitment: (colectaId, payloadOrAmount, currency = 'USD') => {
    const body = typeof payloadOrAmount === 'object' && payloadOrAmount !== null
      ? payloadOrAmount
      : currency === 'VES'
        ? { monto_ves: Number(payloadOrAmount), currency: 'VES' }
        : { monto_usd: Number(payloadOrAmount), currency: 'USD' };
    return request(`/colectas/${colectaId}/compromisos`, { method: 'POST', body: JSON.stringify(body) });
  },
  cancelCommitment: (colectaId, compromisoId) => request(`/colectas/${colectaId}/compromisos/${compromisoId}`, { method: 'DELETE' }),
  triggerPaymentNotifications: (colectaId) => request(`/colectas/${colectaId}/notificar-cobro`, { method: 'POST' }),
  recordarPendientes: (colectaId) => request(`/colectas/${colectaId}/recordar-pendientes`, { method: 'POST' }),
  confirmPayment: (colectaId, compromisoId, data) => request(`/colectas/${colectaId}/compromisos/${compromisoId}/confirmar-pago`, { method: 'POST', body: JSON.stringify(data) }),
  validatePayment: (colectaId, compromisoId) => request(`/colectas/${colectaId}/compromisos/${compromisoId}/validar-pago`, { method: 'POST' }),
  rejectPayment: (colectaId, compromisoId, data) => request(`/colectas/${colectaId}/compromisos/${compromisoId}/rechazar-pago`, { method: 'POST', body: JSON.stringify(data) }),
  validateExpense: (colectaId, data) => request(`/colectas/${colectaId}/validar-gasto`, { method: 'POST', body: JSON.stringify(data) }),
  cancelColecta: (colectaId) => request(`/colectas/${colectaId}/cancelar`, { method: 'PATCH' }),
};

// ─────────────────────────────────────────────
// Módulo: Asambleas Familiares (Gobernanza)
// ─────────────────────────────────────────────

export const asambleasApi = {
  getPropuestas: () => request('/gobernanza/propuestas'),
  getThrottleStatus: () => request('/gobernanza/throttle-status'),
  getPropuesta: (id) => request(`/gobernanza/propuestas/${id}`),
  proponerIngreso: (data) => request('/gobernanza/proponer-ingreso', { method: 'POST', body: JSON.stringify(data) }),
  proponerExpulsion: (data) => request('/gobernanza/proponer-expulsion', { method: 'POST', body: JSON.stringify(data) }),
  votar: (id, voto) => request(`/gobernanza/propuestas/${id}/votar`, { method: 'POST', body: JSON.stringify({ voto }) }),
  publicarDefensa: (id, defense_text) => request(`/gobernanza/propuestas/${id}/defensa`, { method: 'POST', body: JSON.stringify({ defense_text }) }),
  cerrarPropuesta: (id) => request(`/gobernanza/propuestas/${id}/cerrar`, { method: 'POST' }),
  cancelarIngreso: (id) => request(`/gobernanza/propuestas/${id}/cancelar-ingreso`, { method: 'POST' }),
  getCandidatosDisponibles: (search = '') => request(search ? `/gobernanza/candidatos-disponibles?q=${encodeURIComponent(search)}` : '/gobernanza/candidatos-disponibles'),
  getMiembrosExpulsables: () => request('/gobernanza/miembros-expulsables'),
  getComentarios: (id) => request(`/gobernanza/propuestas/${id}/comentarios`),
  agregarComentario: (id, payload) => request(`/gobernanza/propuestas/${id}/comentarios`, {
    method: 'POST',
    body: JSON.stringify(payload)
  }),
  getMejoras: (forceRefresh = false) => request(forceRefresh ? '/gobernanza/mejoras?force_refresh=true' : '/gobernanza/mejoras'),
  votarMejora: (payload) => request('/gobernanza/mejoras/vote', { method: 'POST', body: JSON.stringify(payload) }),
  proponerMejora: (payload) => request('/gobernanza/mejoras/sugerir', { method: 'POST', body: JSON.stringify(payload) }),
  resolverSugerencia: (id, payload) => request(`/gobernanza/mejoras/sugerencias/${id}/resolver`, { method: 'POST', body: JSON.stringify(payload) }),
};


// ─────────────────────────────────────────────
// Módulo: Fusión
// ─────────────────────────────────────────────

export const fusionApi = {
  listProcesses: () => request('/fusion/'),
  getProcessByProposal: (proposalId) => request(`/fusion/proposal/${proposalId}`),
  createProcess: (data) => request('/fusion/', {
    method: 'POST',
    body: JSON.stringify(data)
  }),
  advanceStage: (processId, newStage) => request(`/fusion/${processId}/stage?new_stage=${newStage}`, {
    method: 'POST'
  }),
  uploadDocument: (processId, data) => request(`/fusion/${processId}/documents`, {
    method: 'POST',
    body: JSON.stringify(data)
  })
};

// ─────────────────────────────────────────────
// Módulo: Gobernanza
// ─────────────────────────────────────────────

export const gobernanzaApi = {
  listarPropuestas: () => request('/governance/proposals'),
  obtenerPropuesta: (id) => request(`/governance/proposals/${id}`),
  crearPropuesta: (data) => request('/governance/proposals', { method: 'POST', body: JSON.stringify(data) }),
  votar: (propuestaId, vote_value, points_used = 0) =>
    request(`/governance/proposals/${propuestaId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ vote_value, points_used }),
    }),
  miVoto: (propuestaId) => request(`/governance/proposals/${propuestaId}/my-vote`),
  buscarSimilares: (q) => request(`/governance/proposals/search?q=${encodeURIComponent(q)}`),
  solicitarFusion: (id, target_id, as_citation = false) => 
    request(`/governance/proposals/${id}/merge`, {
      method: 'POST',
      body: JSON.stringify({ target_proposal_id: target_id, as_citation })
    }),
  iniciarReferendo: (id) => request(`/governance/proposals/${id}/start-referendum`, { method: 'POST' }),
  calcularResultados: (id) => request(`/governance/proposals/${id}/results`, { method: 'POST' }),
  editarPropuesta: (id, data) => request(`/governance/proposals/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  editarDefensa: (id, defense_text) => request(`/governance/proposals/${id}/defense`, { method: 'PUT', body: JSON.stringify({ defense_text }) }),
  obtenerVersiones: (id) => request(`/governance/proposals/${id}/versions`),
  listarComentarios: (id) => request(`/governance/proposals/${id}/comments`),
  crearComentario: (id, content) => request(`/governance/proposals/${id}/comments`, {
    method: 'POST',
    body: JSON.stringify({ content, is_anonymous: false })
  }),
  misPuntos: () => request('/governance/my-points')
};

// ─────────────────────────────────────────────
// Módulo: Créditos y Mercado (Payments)
// ─────────────────────────────────────────────

export const creditosApi = {
  solicitar: (memberId, data) => request(`/payments/credits?member_id=${memberId}`, { method: 'POST', body: JSON.stringify(data) }),
  mios: (memberId) => request(`/payments/credits/${memberId}`),
  listarTodas: () => request('/payments/credits'),
  cambiarEstado: (creditoId, status) => request(`/payments/credits/${creditoId}/status?status=${status}`, { method: 'PATCH' }),
};

export const paymentsApi = {
  listarPlanes: () => request('/payments/plans'),
  crearPlan: (data) => request('/payments/plans', { method: 'POST', body: JSON.stringify(data) }),
  misTransacciones: (memberId) => request(`/payments/transactions/${memberId}`),
  listarTodas: (status = '') => request(status ? `/payments/transactions?status=${status}` : '/payments/transactions'),
  registrarTransaccion: (data) => request('/payments/transactions', { method: 'POST', body: JSON.stringify(data) }),
  cambiarEstadoTransaccion: (txId, status) => request(`/payments/transactions/${txId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
};

export const mercadoApi = {
  listarOfertas: () => request('/mercado/ofertas'),
  crearOferta: (data) => request('/mercado/ofertas', { method: 'POST', body: JSON.stringify(data) }),
};

// ─────────────────────────────────────────────
// CONFIG API
// ─────────────────────────────────────────────
export const configApi = {
  getVariables: () => request('/config/'),
  getMaturity: () => request('/config/maturity')
};

// ─────────────────────────────────────────────
// Módulo: Gobernanza Representativa (Junta, Comités, Delegados)
// ─────────────────────────────────────────────

export const boardApi = {
  getCurrentBoard: () => request('/governance/board'),
  createElection: (data) => request('/governance/board/elections', { method: 'POST', body: JSON.stringify(data) })
};

export const committeesApi = {
  list: () => request('/governance/committees'),
  propose: (data) => request('/governance/committees', { method: 'POST', body: JSON.stringify(data) })
};

export const delegatesApi = {
  assign: (data) => request('/governance/delegations', { method: 'POST', body: JSON.stringify(data) }),
  myDelegations: () => request('/governance/delegations/mine'),
  revoke: (id) => request(`/governance/delegations/${id}`, { method: 'DELETE' })
};

// ─────────────────────────────────────────────
// Módulo: Fondo Mutuo Quincenal
// ─────────────────────────────────────────────

export const fundApi = {
  getSummary: () => request('/fund/summary'),
  getRate: () => request('/fund/rate'),
  listCycles: (skip = 0, limit = 100) => request(`/fund/cycles?skip=${skip}&limit=${limit}`),
  openCycle: (data) => request('/fund/cycles', { method: 'POST', body: JSON.stringify(data) }),
  closeCycle: (cycleId) => request(`/fund/cycles/${cycleId}/close`, { method: 'POST' }),
  registerContribution: (cycleId, memberId, data) => request(`/fund/cycles/${cycleId}/contributions?member_id=${memberId}`, { method: 'POST', body: JSON.stringify(data) })
};

export const mediaApi = {
  uploadFile: async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    
    const { storage } = getConfig();
    const token = await storage.getItem('jwt_token');
    
    return request('/media/upload', {
      method: 'POST',
      body: formData,
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });
  },
  getMediaUrl: (fileId) => {
    const { baseURL } = getConfig();
    return `${baseURL}/media/${fileId}`;
  }
};
