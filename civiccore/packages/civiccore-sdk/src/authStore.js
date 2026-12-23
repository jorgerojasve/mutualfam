import { create } from 'zustand';
import { authApi, membershipApi } from './api.js';
import { getConfig } from './config.js';
import { wsClient } from './wsClient.js';

const resolveActiveOrg = async (rawUser, storage) => {
  const orgs = (rawUser.organizations || []).filter(o => !o.status || o.status.toLowerCase() === 'active');
  const storedOrgId = (await storage.getItem('active_org_id')) || (await storage.getItem('organizationId'));
  
  let targetOrg = null;
  if (orgs.length > 0) {
    if (storedOrgId) {
      targetOrg = orgs.find(o => String(o.id) === String(storedOrgId)) || null;
    }
    if (!targetOrg) {
      targetOrg = orgs[0];
    }
    await storage.setItem('organizationId', String(targetOrg.id));
    await storage.setItem('active_org_id', String(targetOrg.id));
    await storage.setItem('cached_active_org', JSON.stringify(targetOrg));
    await storage.setItem('cached_organizations', JSON.stringify(orgs));
  } else {
    if (storedOrgId) {
      try {
        await storage.removeItem(`cached_members_${storedOrgId}`);
        await storage.removeItem(`cached_asambleas_${storedOrgId}`);
      } catch (_) {}
    }
    await storage.removeItem('organizationId');
    await storage.removeItem('active_org_id');
    await storage.removeItem('cached_active_org');
    await storage.removeItem('cached_organizations');
  }
  return { orgs, targetOrg };
};

export const useAuthStore = create((set, get) => ({
  isAuthenticated: false,
  isOffline: false,
  user: null,
  activeOrg: null,
  organizations: [],
  expelledOrganizations: [],
  isLoading: true,

  loadUser: async () => {
    try {
      const { storage } = getConfig();
      const token = await storage.getItem('jwt_token');
      if (token) {
        const rawUser = await authApi.me();
        const user = {
          ...rawUser,
          nombre: rawUser.first_name,
          apellido: rawUser.last_name,
          cedula: rawUser.identifier,
          expelled_organizations: rawUser.expelled_organizations || []
        };
        await storage.setItem('cached_user_profile', JSON.stringify(user));
        await storage.setItem('cached_expelled_organizations', JSON.stringify(rawUser.expelled_organizations || []));
        const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
        set({
          isAuthenticated: true,
          isOffline: false,
          user,
          organizations: orgs,
          expelledOrganizations: rawUser.expelled_organizations || [],
          activeOrg: targetOrg,
          isLoading: false
        });
        
        // Conectar WS
        if (targetOrg?.id) {
          wsClient.connect(token, String(targetOrg.id));
        }
      } else {
        set({ isLoading: false });
      }
    } catch (error) {
      const { storage } = getConfig();
      const isNetError = !error?.response && (
        Boolean(error?.request) ||
        Boolean(error?.message && (
          error.message.includes('Network Error') ||
          error.message.includes('Failed to fetch') ||
          error.message.includes('Network request failed') ||
          error.code === 'ERR_NETWORK'
        ))
      );

      if (isNetError) {
        // En fallo de red temporal no eliminamos token ni expulsamos al usuario
        let cachedOrg = null;
        let cachedOrgs = [];
        let cachedUser = null;
        let cachedExpelled = [];
        try {
          const rawCachedOrg = await storage.getItem('cached_active_org');
          if (rawCachedOrg) cachedOrg = JSON.parse(rawCachedOrg);
          const rawCachedOrgs = await storage.getItem('cached_organizations');
          if (rawCachedOrgs) cachedOrgs = JSON.parse(rawCachedOrgs);
          const rawCachedUser = await storage.getItem('cached_user_profile');
          if (rawCachedUser) cachedUser = JSON.parse(rawCachedUser);
          const rawCachedExpelled = await storage.getItem('cached_expelled_organizations');
          if (rawCachedExpelled) cachedExpelled = JSON.parse(rawCachedExpelled);
          else if (cachedUser?.expelled_organizations) cachedExpelled = cachedUser.expelled_organizations;
        } catch (_) {}

        const storedOrgId = (await storage.getItem('active_org_id')) || (await storage.getItem('organizationId'));
        set({
          isAuthenticated: true,
          isOffline: true,
          isLoading: false,
          user: cachedUser,
          activeOrg: cachedOrg || (storedOrgId ? { id: storedOrgId, name: 'Mi Mutual' } : null),
          organizations: cachedOrgs.length > 0 ? cachedOrgs : [],
          expelledOrganizations: cachedExpelled || []
        });
        return;
      }

      try {
        await storage.removeItem('jwt_token');
      } catch (storageError) {
        console.warn('Error al limpiar el token:', storageError);
      }
      set({ isAuthenticated: false, isOffline: false, user: null, activeOrg: null, organizations: [], isLoading: false });
    }
  },

  selectOrg: async (org) => {
    if (!org) return;
    const { storage } = getConfig();
    await storage.setItem('organizationId', String(org.id));
    await storage.setItem('active_org_id', String(org.id));
    set({ activeOrg: org });
    
    const token = await storage.getItem('jwt_token');
    if (token) {
      wsClient.connect(token, String(org.id));
    }
  },

  refreshUser: async () => {
    try {
      const { storage } = getConfig();
      const rawUser = await authApi.me();
      const user = {
        ...rawUser,
        nombre: rawUser.first_name,
        apellido: rawUser.last_name,
        cedula: rawUser.identifier,
        expelled_organizations: rawUser.expelled_organizations || []
      };
      await storage.setItem('cached_user_profile', JSON.stringify(user));
      await storage.setItem('cached_expelled_organizations', JSON.stringify(rawUser.expelled_organizations || []));
      const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
      set({
        user,
        organizations: orgs,
        expelledOrganizations: rawUser.expelled_organizations || [],
        activeOrg: targetOrg
      });
      return { user, organizations: orgs, activeOrg: targetOrg };
    } catch (e) {
      console.warn("Could not refresh user", e);
    }
  },

  joinOrg: async (tokenOrCode) => {
    const res = await membershipApi.joinOrganization(tokenOrCode);
    const { storage } = getConfig();
    if (res?.organization_id) {
      await storage.setItem('organizationId', String(res.organization_id));
      await storage.setItem('active_org_id', String(res.organization_id));
    }
    const rawUser = await authApi.me();
    const user = { ...rawUser, nombre: rawUser.first_name, apellido: rawUser.last_name, cedula: rawUser.identifier };
    const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
    set({ user, organizations: orgs, activeOrg: targetOrg });
    return res;
  },

  createOrg: async (name, description = '') => {
    const res = await membershipApi.createOrganization({ name, description });
    const { storage } = getConfig();
    if (res?.organization_id) {
      await storage.setItem('organizationId', String(res.organization_id));
      await storage.setItem('active_org_id', String(res.organization_id));
    }
    const rawUser = await authApi.me();
    const user = { ...rawUser, nombre: rawUser.first_name, apellido: rawUser.last_name, cedula: rawUser.identifier };
    const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
    set({ user, organizations: orgs, activeOrg: targetOrg });
    return res;
  },

  login: async (email, password) => {
    const tokenResponse = await authApi.login(email, password);
    const { storage } = getConfig();
    await storage.removeItem('cached_user_payment_methods');
    await storage.setItem('jwt_token', tokenResponse.access_token);
    if (tokenResponse.refresh_token) {
      await storage.setItem('refresh_token', tokenResponse.refresh_token);
    }
    const rawUser = await authApi.me();
    const user = { ...rawUser, nombre: rawUser.first_name, apellido: rawUser.last_name, cedula: rawUser.identifier };
    const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
    set({ isAuthenticated: true, user, organizations: orgs, activeOrg: targetOrg });

    if (targetOrg?.id) {
      wsClient.connect(tokenResponse.access_token, String(targetOrg.id));
    }
  },

  loginWithTokens: async (accessToken, refreshToken = null) => {
    const { storage } = getConfig();
    await storage.removeItem('cached_user_payment_methods');
    await storage.setItem('jwt_token', accessToken);
    if (refreshToken) {
      await storage.setItem('refresh_token', refreshToken);
    }
    const rawUser = await authApi.me();
    const user = { ...rawUser, nombre: rawUser.first_name, apellido: rawUser.last_name, cedula: rawUser.identifier };
    const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
    set({ isAuthenticated: true, isOffline: false, user, organizations: orgs, activeOrg: targetOrg });

    if (targetOrg?.id) {
      wsClient.connect(accessToken, String(targetOrg.id));
    }
    return { user, organizations: orgs, activeOrg: targetOrg };
  },

  loginBiometric: async () => {
    const { storage } = getConfig();
    const email = await storage.getItem('biometric_email');
    const password = await storage.getItem('biometric_password');
    if (!email || !password) throw new Error("No hay credenciales biométricas guardadas");
    const tokenResponse = await authApi.login(email, password);
    await storage.setItem('jwt_token', tokenResponse.access_token);
    const rawUser = await authApi.me();
    const user = { ...rawUser, nombre: rawUser.first_name, apellido: rawUser.last_name, cedula: rawUser.identifier };
    const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
    set({ isAuthenticated: true, user, organizations: orgs, activeOrg: targetOrg });

    if (targetOrg?.id) {
      wsClient.connect(tokenResponse.access_token, String(targetOrg.id));
    }
  },

  register: async (userData) => {
    await authApi.register(userData);
    const tokenResponse = await authApi.login(userData.email, userData.password);
    const { storage } = getConfig();
    await storage.removeItem('cached_user_payment_methods');
    await storage.setItem('jwt_token', tokenResponse.access_token);
    if (tokenResponse.refresh_token) {
      await storage.setItem('refresh_token', tokenResponse.refresh_token);
    }
    const rawUser = await authApi.me();
    const user = { ...rawUser, nombre: rawUser.first_name, apellido: rawUser.last_name, cedula: rawUser.identifier };
    const { orgs, targetOrg } = await resolveActiveOrg(rawUser, storage);
    set({ isAuthenticated: true, user, organizations: orgs, activeOrg: targetOrg });

    if (targetOrg?.id) {
      wsClient.connect(tokenResponse.access_token, String(targetOrg.id));
    }
  },

  logout: async () => {
    const { storage } = getConfig();
    await storage.removeItem('jwt_token');
    await storage.removeItem('biometric_email');
    await storage.removeItem('biometric_password');
    await storage.removeItem('active_org_id');
    await storage.removeItem('cached_user_profile');
    await storage.removeItem('cached_active_org');
    await storage.removeItem('cached_organizations');
    await storage.removeItem('cached_user_payment_methods');
    set({ isAuthenticated: false, user: null, activeOrg: null, organizations: [] });
    
    wsClient.disconnect();
  },

  setIsOffline: (offline) => set({ isOffline: offline }),
}));

// Escuchadores globales del navegador (Safari en iOS, Chrome en Android/PC)
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    useAuthStore.getState().setIsOffline(false);
    useAuthStore.getState().refreshUser?.();
  });
  window.addEventListener('offline', () => {
    useAuthStore.getState().setIsOffline(true);
  });
}

