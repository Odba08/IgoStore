import { create } from 'zustand';
import { SecureStorage } from '@/infrastructure/storage/secure-storage';
import { igoApi } from '@/infrastructure/api/igo.api';

export interface User {
  id: string;
  email: string;
  fullname: string;
  fullName?: string;
  roles: string[];
  avatarUrl?: string;
  phoneNumber?: string;
  cedulaNumber?: string;
  residenceAddress?: string;
  cedulaPhotoUrl?: string;
  facePhotoUrl?: string;
  identityStatus?: 'UNVERIFIED' | 'PENDING' | 'VERIFIED';
}

export interface RegisterResult {
  ok: boolean;
  emailAlreadyExists?: boolean;
  accountCreatedNeedsLogin?: boolean;
  errorMessage?: string;
}

const normalizeUser = (rawUser: any): User => {
  const resolvedName = rawUser?.fullname || rawUser?.fullName || '';
  return {
    ...rawUser,
    fullname: resolvedName,
    fullName: resolvedName,
    roles: Array.isArray(rawUser?.roles) ? rawUser.roles : ['cliente'],
  };
};

interface AuthState {
  isAuthenticated: boolean;
  isGuestMode: boolean;
  user: User | null;
  token: string | null;
  isLoading: boolean;
  enterAsGuest: () => void;
  login: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string, fullName: string, phoneNumber?: string) => Promise<boolean>;
  registerDetailed: (
    email: string,
    password: string,
    fullName: string,
    phoneNumber?: string
  ) => Promise<RegisterResult>;
  loginWithGoogle: (googleToken: string) => Promise<boolean>;
  changePassword: (password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<boolean>;
  checkAuth: () => Promise<void>;
  updateUserLocal: (updatedUser: Partial<User>) => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isAuthenticated: false,
  isGuestMode: false,
  user: null,
  token: null,
  isLoading: true,

  enterAsGuest: () => {
    set({ isGuestMode: true, isLoading: false });
  },

  login: async (email, password) => {
    try {
      const cleanEmail = (email || '').trim().toLowerCase();
      const response = await igoApi.post('/auth/login', { email: cleanEmail, password });
      const { user: rawUser, token } = response.data;
      const user = normalizeUser(rawUser);

      await SecureStorage.setItem('token', token);
      await SecureStorage.setItem('user', JSON.stringify(user));

      set({
        isAuthenticated: true,
        isGuestMode: false,
        user,
        token,
        isLoading: false,
      });
      return true;
    } catch (error) {
      console.error('Error logging in:', error);
      return false;
    }
  },

  registerDetailed: async (email, password, fullName, phoneNumber) => {
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (fullName || '').trim();
    const cleanPhone = phoneNumber?.trim() ? phoneNumber.trim() : undefined;

    const payload: Record<string, any> = {
      email: cleanEmail,
      password,
      fullName: cleanName,
    };
    if (cleanPhone) {
      payload.phoneNumber = cleanPhone;
    }

    let createdUserOk = false;
    try {
      await igoApi.post('/users/register', payload, { timeout: 35000 });
      createdUserOk = true;
    } catch (error: any) {
      const status = error?.response?.status;
      const rawMsg = error?.response?.data?.message;
      const msgStr = Array.isArray(rawMsg) ? rawMsg.join(', ') : String(rawMsg || error?.message || '');
      const lowerMsg = msgStr.toLowerCase();

      const looksLikeDuplicate =
        status === 409 ||
        (status === 400 &&
          (lowerMsg.includes('already exists') ||
            lowerMsg.includes('ya existe') ||
            lowerMsg.includes('duplicate') ||
            lowerMsg.includes('unique')));

      if (looksLikeDuplicate) {
        // Si un reintento en arranque en frío creó la cuenta con esta misma clave hace segundos, iniciar sesión directo
        const loggedInAfterRetry = await get().login(cleanEmail, password);
        if (loggedInAfterRetry) {
          return { ok: true };
        }
        return {
          ok: false,
          emailAlreadyExists: true,
          errorMessage: 'Este correo electrónico ya está registrado en IGO.',
        };
      }

      if (status === 429) {
        return {
          ok: false,
          errorMessage: 'Demasiados intentos seguidos. Espera 30 segundos e intenta de nuevo.',
        };
      }

      if (!error?.response) {
        return {
          ok: false,
          errorMessage:
            'El servidor está despertando o tu conexión está inestable. Espera unos segundos y vuelve a presionar "Crear mi cuenta".',
        };
      }

      return {
        ok: false,
        errorMessage: msgStr || 'No se pudo completar el registro. Verifica tus datos.',
      };
    }

    if (createdUserOk) {
      let loggedIn = await get().login(cleanEmail, password);
      if (!loggedIn) {
        await new Promise((r) => setTimeout(r, 1400));
        loggedIn = await get().login(cleanEmail, password);
      }
      if (loggedIn) {
        return { ok: true };
      }
      return {
        ok: false,
        accountCreatedNeedsLogin: true,
        errorMessage: '¡Tu cuenta fue creada con éxito! Inicia sesión con tu correo y contraseña.',
      };
    }

    return { ok: false, errorMessage: 'No se pudo completar el registro.' };
  },

  register: async (email, password, fullName, phoneNumber) => {
    const result = await get().registerDetailed(email, password, fullName, phoneNumber);
    return result.ok;
  },

  loginWithGoogle: async (googleToken) => {
    try {
      const response = await igoApi.post('/auth/google', { token: googleToken });
      const { user: rawUser, token } = response.data;
      const user = normalizeUser(rawUser);

      await SecureStorage.setItem('token', token);
      await SecureStorage.setItem('user', JSON.stringify(user));

      set({
        isAuthenticated: true,
        isGuestMode: false,
        user,
        token,
        isLoading: false,
      });
      return true;
    } catch (error) {
      console.error('Error logging in with Google:', error);
      return false;
    }
  },

  changePassword: async (password) => {
    try {
      const userId = get().user?.id;
      if (!userId) return false;
      await igoApi.patch(`/users/${userId}`, { password });
      return true;
    } catch (error) {
      console.error('Error changing password:', error);
      return false;
    }
  },

  logout: async () => {
    await SecureStorage.removeItem('token');
    await SecureStorage.removeItem('user');
    set({ isAuthenticated: false, isGuestMode: false, user: null, token: null, isLoading: false });
  },

  deleteAccount: async () => {
    try {
      const userId = get().user?.id;
      if (userId) {
        await igoApi.delete(`/users/${userId}`);
      }
      await get().logout();
      return true;
    } catch (error) {
      console.error('Error deleting account:', error);
      // Cerrar sesión y limpiar almacenamiento local de todas formas
      await get().logout();
      return false;
    }
  },

  checkAuth: async () => {
    try {
      const storagePromise = Promise.all([
        SecureStorage.getItem('token'),
        SecureStorage.getItem('user'),
      ]);
      const timeoutPromise = new Promise<[null, null]>((resolve) =>
        setTimeout(() => resolve([null, null]), 1500),
      );
      const [token, userJson] = await Promise.race([storagePromise, timeoutPromise]);
      if (token && userJson) {
        const user = normalizeUser(JSON.parse(userJson));
        set({ isAuthenticated: true, user, token, isLoading: false });
      } else {
        set({ isAuthenticated: false, user: null, token: null, isLoading: false });
      }
    } catch (error) {
      set({ isAuthenticated: false, user: null, token: null, isLoading: false });
    }
  },

  updateUserLocal: async (updatedUser) => {
    const currentUser = get().user;
    if (currentUser) {
      const newUser = normalizeUser({ ...currentUser, ...updatedUser });
      await SecureStorage.setItem('user', JSON.stringify(newUser));
      set({ user: newUser });
    }
  },
}));
