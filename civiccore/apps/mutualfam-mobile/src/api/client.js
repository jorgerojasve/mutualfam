import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { isNetworkError } from '../utils/errors';

let baseURL = process.env.EXPO_PUBLIC_API_URL;

if (!baseURL) {
  if (__DEV__) {
    // Entorno de desarrollo local (Docker local en puerto 8000)
    const hostUri = Constants?.expoConfig?.hostUri;
    console.log("hostUri detectado:", hostUri);
    if (hostUri) {
      // Teléfono físico o emulador vía Expo Go (extrae automáticamente la IP de la PC)
      baseURL = `http://${hostUri.split(':')[0]}:8000/api/v1`;
    } else if (Platform.OS === 'android') {
      // Emulador Android conectando al localhost de la máquina anfitriona
      baseURL = 'http://10.0.2.2:8000/api/v1';
    } else {
      // iOS Simulator o Web
      baseURL = 'http://localhost:8000/api/v1';
    }
  } else {
    // Compilación Release (APK standalone sin variable EXPO_PUBLIC_API_URL explícita)
    const pkg = (Constants?.expoConfig?.android?.package || '').toLowerCase();
    const appName = (Constants?.expoConfig?.name || '').toLowerCase();
    const isQA = pkg.includes('.qa') || appName.includes('(qa)') || appName.includes('qa');
    if (isQA) {
      baseURL = 'https://mutualfam-qa-backend.fly.dev/api/v1';
    } else {
      baseURL = 'https://mutualfam-backend.fly.dev/api/v1';
    }
  }
}

console.log("baseURL final en client.js:", baseURL);

export { baseURL };

let onNetworkStateListener = null;

export const setNetworkStateListener = (listener) => {
  onNetworkStateListener = listener;
};

const apiClient = axios.create({
  baseURL,
  timeout: 20000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(
  async (config) => {
    const token = await AsyncStorage.getItem('jwt_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    const orgId = await AsyncStorage.getItem('active_org_id');
    if (orgId) {
      config.headers['X-Organization-ID'] = orgId;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

const forceLogout = async () => {
  try {
    await AsyncStorage.multiRemove(['jwt_token', 'refresh_token', 'active_org_id', 'org_id', 'cached_user_payment_methods']);
    const { navigationRef } = require('../../App');
    if (navigationRef.isReady()) {
      navigationRef.reset({
        index: 0,
        routes: [{ name: 'Login' }],
      });
    }
  } catch (err) {
    console.warn("Error forcing logout:", err);
  }
};

apiClient.interceptors.response.use(
  (response) => {
    if (onNetworkStateListener) {
      onNetworkStateListener(true);
    }
    return response;
  },
  async (error) => {
    if (isNetworkError(error) && onNetworkStateListener) {
      onNetworkStateListener(false);
    }
    const originalRequest = error.config;
    
    // Manejo de usuario no encontrado (base de datos limpiada o cuenta borrada)
    if (
      error.response &&
      error.response.status === 404 &&
      (error.response.data?.detail === "User not found" || error.response.data?.detail === "Usuario no encontrado")
    ) {
      await forceLogout();
      return Promise.reject(error);
    }

    // Manejo de revocación de membresía / expulsión o no pertenencia (HTTP 403)
    if (
      error.response &&
      error.response.status === 403 &&
      (
        error.response.data?.detail === "No perteneces a esta mutual" ||
        String(error.response.data?.detail || '').toLowerCase().includes('revocada') ||
        String(error.response.data?.detail || '').toLowerCase().includes('expulsad')
      )
    ) {
      const currentOrgId = await AsyncStorage.getItem('active_org_id');
      const keysToRemove = ['active_org_id', 'org_id', 'cached_active_org'];
      if (currentOrgId) {
        keysToRemove.push(`cached_members_${currentOrgId}`);
        keysToRemove.push(`cached_asambleas_${currentOrgId}`);
      }
      await AsyncStorage.multiRemove(keysToRemove);
      const { navigationRef } = require('../../App');
      if (navigationRef.isReady()) {
        navigationRef.reset({
          index: 0,
          routes: [{ name: 'SelectMutual' }],
        });
      }
      return Promise.reject(error);
    }
    
    // Si el error es 401 (Unauthorized)
    if (error.response && error.response.status === 401) {
      // Si ya se intentó refrescar y volvió a fallar con 401, la sesión es inválida
      if (originalRequest?._retry) {
        await forceLogout();
        return Promise.reject(error);
      }

      originalRequest._retry = true;
      
      try {
        const refreshToken = await AsyncStorage.getItem('refresh_token');
        if (!refreshToken) {
          // No hay refresh token, forzamos cierre de sesión lógico
          await forceLogout();
          return Promise.reject(error);
        }
        
        // Hacemos petición cruda con axios para no caer en el interceptor nuevamente
        const response = await axios.post(`${baseURL}/auth/refresh`, null, {
          headers: { Authorization: `Bearer ${refreshToken}` }
        });
        
        const newAccessToken = response.data.access_token;
        await AsyncStorage.setItem('jwt_token', newAccessToken);
        
        // Reintentar la petición original con el nuevo token
        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        return apiClient(originalRequest);
        
      } catch (refreshError) {
        // Si el refresh falló (expiró, usuario eliminado, etc.), limpiamos sesión completa
        await forceLogout();
        return Promise.reject(refreshError);
      }
    }
    
    return Promise.reject(error);
  }
);

export const authApi = {
  login: async (email, password) => {
    const params = new URLSearchParams();
    params.append('username', email);
    params.append('password', password);
    const { data } = await apiClient.post('/auth/login', params, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
    return data;
  },
  me: async () => {
    const { data } = await apiClient.get('/membership/me');
    return data;
  },
  forgotPassword: async (email) => {
    const { data } = await apiClient.post('/auth/forgot-password', { email });
    return data;
  },
  resetPassword: async (email, code, new_password) => {
    const { data } = await apiClient.post('/auth/reset-password', { email, code, new_password });
    return data;
  },
  lookupEmailHint: async (identifier) => {
    const { data } = await apiClient.post('/auth/lookup-email-hint', { identifier });
    return data;
  },
  changePassword: async (current_password, new_password) => {
    const { data } = await apiClient.post('/auth/change-password', { current_password, new_password });
    return data;
  },
  sendEmailVerification: async (new_email = null) => {
    const { data } = await apiClient.post('/auth/send-email-verification', new_email ? { new_email } : {});
    return data;
  },
  confirmEmail: async (code, new_email = null) => {
    const { data } = await apiClient.post('/auth/confirm-email', new_email ? { code, new_email } : { code });
    return data;
  },
  updateIdentifier: async (identifier) => {
    const { data } = await apiClient.post('/auth/update-identifier', { identifier });
    return data;
  },
  register: async (email, password, fullName, firstName = null, lastName = null, identifier = null) => {
    const payload = {
      email,
      password,
      full_name: fullName,
    };
    if (firstName) payload.first_name = firstName;
    if (lastName) payload.last_name = lastName;
    if (identifier) payload.identifier = identifier;
    const { data } = await apiClient.post('/membership/register', payload);
    return data;
  },
  getMembers: async (orgId) => {
    const { data } = await apiClient.get('/membership/members', { headers: { 'X-Organization-ID': orgId }});
    return data;
  },
  solicitarRetiro: async (orgId) => {
    const { data } = await apiClient.post(`/membership/organizations/${orgId}/withdrawal/request`);
    return data;
  },
  consultarSolvencia: async (orgId) => {
    const { data } = await apiClient.get(`/membership/organizations/${orgId}/solvencia`);
    return data;
  },
  getPersonalBalance: async (scope = 'active_org') => {
    const { data } = await apiClient.get(`/membership/me/balance?scope=${encodeURIComponent(scope)}`);
    return data;
  },
};

export const loansApi = {
  getLoans: async () => {
    const { data } = await apiClient.get('/loans/');
    return data;
  },
  createLoan: async (payload) => {
    const { data } = await apiClient.post('/loans/', payload);
    return data;
  },
  cancelLoan: async (loanId) => {
    const { data } = await apiClient.delete(`/loans/${loanId}`);
    return data;
  },
  getPaymentMethods: async () => {
    const { data } = await apiClient.get('/config/payment_methods');
    return data;
  },
  getBanks: async () => {
    const { data } = await apiClient.get('/config/banks');
    return data;
  },
  getAppConfig: async () => {
    const { data } = await apiClient.get('/config/');
    return data;
  },
  updatePaymentMethods: async (paymentMethodsJson) => {
    const { data } = await apiClient.post('/config/payment_methods', { payment_methods_json: paymentMethodsJson });
    return data;
  },
  contributeToLoan: async (loanId, amount_usd) => {
    const { data } = await apiClient.post(`/loans/${loanId}/contribute`, { amount_usd });
    return data;
  },
  cancelContribution: async (contribId) => {
    const { data } = await apiClient.delete(`/loans/contributions/${contribId}`);
    return data;
  },
  notifyPayment: async (contribId, paymentData) => {
    const { data } = await apiClient.post(`/loans/contributions/${contribId}/notify_payment`, paymentData);
    return data;
  },
  verifyPayment: async (contribId) => {
    const { data } = await apiClient.post(`/loans/contributions/${contribId}/verify_payment`);
    return data;
  },
  rejectContributionPayment: async (contribId, motivo) => {
    const { data } = await apiClient.post(`/loans/contributions/${contribId}/reject_payment`, { motivo });
    return data;
  },
  notifyRepayment: async (contribId, repayData) => {
    const { data } = await apiClient.post(`/loans/contributions/${contribId}/repay`, repayData);
    return data;
  },
  verifyRepayment: async (repayId) => {
    const { data } = await apiClient.post(`/loans/repayments/${repayId}/verify`);
    return data;
  },
  rejectRepayment: async (repayId, motivo) => {
    const { data } = await apiClient.post(`/loans/repayments/${repayId}/reject`, { motivo });
    return data;
  },
  uploadFile: async (fileUri) => {
    const cleanUri = String(fileUri || '').split('?')[0];
    let filename = cleanUri.split('/').pop() || `comprobante_${Date.now()}.jpg`;
    let match = /\.(\w+)$/.exec(filename);
    let ext = match ? match[1].toLowerCase() : 'jpg';
    if (!match) filename = `${filename}.jpg`;
    let type = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    let formData = new FormData();
    formData.append('file', { uri: fileUri, name: filename, type });
    
    const res = await apiClient.post('/upload/', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    const url = res.data?.url || res.data?.file_url;
    return {
      ...res.data,
      url,
      file_url: url
    };
  }
};

export const fundsApi = {
  getFunds: async () => {
    const { data } = await apiClient.get('/funds/');
    return data;
  },
  createFund: async (payload) => {
    const { data } = await apiClient.post('/funds/', payload);
    return data;
  }
};

export const colectasApi = {
  getColectas: async (estado = null) => {
    const params = estado ? { estado } : {};
    const { data } = await apiClient.get('/colectas/', { params });
    return data;
  },
  getColecta: async (id) => {
    const { data } = await apiClient.get(`/colectas/${id}`);
    return data;
  },
  getRates: async (tasaFija = null) => {
    const params = tasaFija ? { tasa_fija: tasaFija } : {};
    const { data } = await apiClient.get('/colectas/tasas', { params });
    return data;
  },
  createColecta: async (payload) => {
    const { data } = await apiClient.post('/colectas/', payload);
    return data;
  },
  pledgeCommitment: async (colectaId, payloadOrAmount, currency = 'USD') => {
    if (!colectaId || colectaId === 'undefined') {
      throw new Error('ID de colecta no válido');
    }
    const body = typeof payloadOrAmount === 'object' && payloadOrAmount !== null
      ? payloadOrAmount
      : currency === 'VES'
        ? { monto_ves: Number(payloadOrAmount), currency: 'VES' }
        : { monto_usd: Number(payloadOrAmount), currency: 'USD' };
    const { data } = await apiClient.post(`/colectas/${colectaId}/compromisos`, body);
    return data;
  },
  cancelCommitment: async (colectaId, compromisoId) => {
    if (!colectaId || !compromisoId) {
      throw new Error('Parámetros de compromiso no válidos');
    }
    const { data } = await apiClient.delete(`/colectas/${colectaId}/compromisos/${compromisoId}`);
    return data;
  },
  triggerPaymentNotifications: async (colectaId) => {
    if (!colectaId) {
      throw new Error('ID de colecta no válido');
    }
    const { data } = await apiClient.post(`/colectas/${colectaId}/notificar-cobro`);
    return data;
  },
  recordarPendientes: async (colectaId) => {
    if (!colectaId) {
      throw new Error('ID de colecta no válido');
    }
    const { data } = await apiClient.post(`/colectas/${colectaId}/recordar-pendientes`);
    return data;
  },
  confirmPayment: async (colectaId, compromisoId, paymentData) => {
    if (!colectaId || !compromisoId) {
      throw new Error('Parámetros de pago no válidos');
    }
    const { data } = await apiClient.post(`/colectas/${colectaId}/compromisos/${compromisoId}/confirmar-pago`, paymentData);
    return data;
  },
  rejectPayment: async (colectaId, compromisoId, { motivo }) => {
    if (!colectaId || !compromisoId) {
      throw new Error('Parámetros de rechazo no válidos');
    }
    const { data } = await apiClient.post(`/colectas/${colectaId}/compromisos/${compromisoId}/rechazar-pago`, { motivo });
    return data;
  },
  verifyPayment: async (colectaId, compromisoId) => {
    if (!colectaId || !compromisoId) {
      throw new Error('Parámetros de compromiso no válidos');
    }
    const { data } = await apiClient.post(`/colectas/${colectaId}/compromisos/${compromisoId}/validar-pago`);
    return data;
  },
  validateExpense: async (colectaId, expenseData) => {
    if (!colectaId) {
      throw new Error('ID de colecta no válido');
    }
    const { data } = await apiClient.post(`/colectas/${colectaId}/validar-gasto`, expenseData);
    return data;
  },
  cancelColecta: async (colectaId, payload = {}) => {
    if (!colectaId) {
      throw new Error('ID de colecta no válido');
    }
    const { data } = await apiClient.patch(`/colectas/${colectaId}/cancelar`, payload);
    return data;
  },
  refundCommitment: async (colectaId, compromisoId, refundData) => {
    if (!colectaId || !compromisoId) {
      throw new Error('Parámetros de devolución no válidos');
    }
    const { data } = await apiClient.post(`/colectas/${colectaId}/compromisos/${compromisoId}/devolver`, refundData);
    return data;
  }
};

export const governanceApi = {
  getPropuestas: async () => {
    const { data } = await apiClient.get('/gobernanza/propuestas');
    return data;
  },
  getThrottleStatus: async () => {
    const { data } = await apiClient.get('/gobernanza/throttle-status');
    return data;
  },
  getPropuesta: async (id) => {
    const { data } = await apiClient.get(`/gobernanza/propuestas/${id}`);
    return data;
  },
  proponerIngreso: async (payload) => {
    const { data } = await apiClient.post('/gobernanza/proponer-ingreso', payload);
    return data;
  },
  proponerExpulsion: async (payload) => {
    const { data } = await apiClient.post('/gobernanza/proponer-expulsion', payload);
    return data;
  },
  votar: async (id, voto) => {
    const { data } = await apiClient.post(`/gobernanza/propuestas/${id}/votar`, { voto });
    return data;
  },
  publicarDefensa: async (id, defenseText) => {
    const { data } = await apiClient.post(`/gobernanza/propuestas/${id}/defensa`, { defense_text: defenseText });
    return data;
  },
  cerrarPropuesta: async (id) => {
    const { data } = await apiClient.post(`/gobernanza/propuestas/${id}/cerrar`);
    return data;
  },
  cancelarIngreso: async (id) => {
    const { data } = await apiClient.post(`/gobernanza/propuestas/${id}/cancelar-ingreso`);
    return data;
  },
  getComentarios: async (id) => {
    const { data } = await apiClient.get(`/gobernanza/propuestas/${id}/comentarios`);
    return data;
  },
  agregarComentario: async (id, payload) => {
    const { data } = await apiClient.post(`/gobernanza/propuestas/${id}/comentarios`, payload);
    return data;
  },
  getCandidatosDisponibles: async (search = '') => {
    const params = search ? { q: search } : {};
    const { data } = await apiClient.get('/gobernanza/candidatos-disponibles', { params });
    return data;
  },
  getMiembrosExpulsables: async () => {
    const { data } = await apiClient.get('/gobernanza/miembros-expulsables');
    return data;
  },
  getMejoras: async (forceRefresh = false) => {
    const { data } = await apiClient.get(forceRefresh ? '/gobernanza/mejoras?force_refresh=true' : '/gobernanza/mejoras');
    return data;
  },
  votarMejora: async (payload) => {
    const { data } = await apiClient.post('/gobernanza/mejoras/vote', payload);
    return data;
  },
  proponerMejora: async (payload) => {
    const { data } = await apiClient.post('/gobernanza/mejoras/sugerir', payload);
    return data;
  },
  resolverSugerencia: async (id, payload) => {
    const { data } = await apiClient.post(`/gobernanza/mejoras/sugerencias/${id}/resolver`, payload);
    return data;
  },
};

export default apiClient;

