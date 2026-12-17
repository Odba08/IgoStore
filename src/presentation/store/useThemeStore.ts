import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeMode = 'light' | 'dark';

export type SeasonalThemeId =
  | 'NONE'
  | 'NAVIDAD'
  | 'HALLOWEEN'
  | 'CARNAVAL'
  | 'SAN_VALENTIN'
  | 'BLACK_FRIDAY';

export interface SeasonalThemeConfig {
  id: SeasonalThemeId;
  label: string;
  shortTag: string;
  emoji: string;
  decorations: string;
  defaultTitle: string;
  defaultSubtitle: string;
  bannerBg: string;
  bannerBorder: string;
  bannerTitleColor: string;
  bannerSubColor: string;
  accentColor: string;
  pillBg: string;
  pillTextColor: string;
}

export const SEASONAL_THEMES: Record<SeasonalThemeId, SeasonalThemeConfig> = {
  NONE: {
    id: 'NONE',
    label: 'Normal (Estándar)',
    shortTag: '',
    emoji: '',
    decorations: '',
    defaultTitle: '',
    defaultSubtitle: '',
    bannerBg: 'transparent',
    bannerBorder: 'transparent',
    bannerTitleColor: '#0F0330',
    bannerSubColor: '#475569',
    accentColor: '#FFC93C',
    pillBg: '#FFFBEA',
    pillTextColor: '#0F0330',
  },
  NAVIDAD: {
    id: 'NAVIDAD',
    label: '🎄 Navidad',
    shortTag: 'ESPECIAL NAVIDAD',
    emoji: '🎄',
    decorations: '🎄 ✨ 🎁 ❄️',
    defaultTitle: '¡Feliz Navidad te desea IGO!',
    defaultSubtitle: 'Tus pedidos, regalos y traslados express en Ciudad Ojeda.',
    bannerBg: '#881337',
    bannerBorder: '#FACC15',
    bannerTitleColor: '#FEF9C3',
    bannerSubColor: '#FFE4E6',
    accentColor: '#16A34A',
    pillBg: '#DCFCE7',
    pillTextColor: '#14532D',
  },
  HALLOWEEN: {
    id: 'HALLOWEEN',
    label: '🎃 Halloween',
    shortTag: 'NOCHE DE HALLOWEEN',
    emoji: '🎃',
    decorations: '🎃 🦇 🍬 🕸️',
    defaultTitle: '¡Temporada de Halloween en IGO!',
    defaultSubtitle: 'Dulces, combos y delivery nocturno rápido sin sustos.',
    bannerBg: '#1E1035',
    bannerBorder: '#F97316',
    bannerTitleColor: '#FDBA74',
    bannerSubColor: '#E9D5FF',
    accentColor: '#F97316',
    pillBg: '#FFEDD5',
    pillTextColor: '#9A3412',
  },
  CARNAVAL: {
    id: 'CARNAVAL',
    label: '🎭 Carnaval',
    shortTag: 'MODO CARNAVAL',
    emoji: '🎭',
    decorations: '🎭 🎉 🎊 ✨',
    defaultTitle: '¡Carnaval de Sabores en IGO!',
    defaultSubtitle: 'Disfruta el feriado, nosotros llevamos tus antojos a donde estés.',
    bannerBg: '#0F766E',
    bannerBorder: '#FACC15',
    bannerTitleColor: '#FEF08A',
    bannerSubColor: '#CCFBF1',
    accentColor: '#0D9488',
    pillBg: '#CCFBF1',
    pillTextColor: '#134E4A',
  },
  SAN_VALENTIN: {
    id: 'SAN_VALENTIN',
    label: '💘 San Valentín',
    shortTag: 'SAN VALENTÍN',
    emoji: '💘',
    decorations: '💘 🌹 🍫 ✨',
    defaultTitle: '¡Sorprende hoy con IGO Delivery!',
    defaultSubtitle: 'Detalles, cenas especiales e IGO Favor express para esa persona especial.',
    bannerBg: '#9F1239',
    bannerBorder: '#FDA4AF',
    bannerTitleColor: '#FFE4E6',
    bannerSubColor: '#FECDD3',
    accentColor: '#E11D48',
    pillBg: '#FFE4E6',
    pillTextColor: '#881337',
  },
  BLACK_FRIDAY: {
    id: 'BLACK_FRIDAY',
    label: '🏷️ Black Friday',
    shortTag: 'BLACK FRIDAY',
    emoji: '🔥',
    decorations: '🏷️ ⚡ 🔥 🛍️',
    defaultTitle: '¡Descuentos Black Friday en IGO!',
    defaultSubtitle: 'Aprovecha las promociones exclusivas en tus comercios favoritos.',
    bannerBg: '#09090B',
    bannerBorder: '#FACC15',
    bannerTitleColor: '#FACC15',
    bannerSubColor: '#E4E4E7',
    accentColor: '#EAB308',
    pillBg: '#FEF9C3',
    pillTextColor: '#09090B',
  },
};

export const SEASONAL_THEME_LIST: SeasonalThemeConfig[] = [
  SEASONAL_THEMES.NONE,
  SEASONAL_THEMES.NAVIDAD,
  SEASONAL_THEMES.HALLOWEEN,
  SEASONAL_THEMES.CARNAVAL,
  SEASONAL_THEMES.SAN_VALENTIN,
  SEASONAL_THEMES.BLACK_FRIDAY,
];

const isValidSeasonalTheme = (val: any): val is SeasonalThemeId => {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(SEASONAL_THEMES, val);
};

const getApiBaseUrl = (): string => {
  const envUrl = process.env.EXPO_PUBLIC_API_URL || 'https://igoback-e6rg.onrender.com';
  const cleanUrl = envUrl.trim().replace(/\/+$/, '');
  return cleanUrl.endsWith('/api') ? cleanUrl : `${cleanUrl}/api`;
};

export interface ThemeColors {
  background: string;
  surface: string;
  card: string;
  cardBorder: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  accent: string;
  inputBg: string;
  inputBorder: string;
  divider: string;
  statusBar: 'light' | 'dark';
}

export const lightColors: ThemeColors = {
  background: '#F8FAFC',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  cardBorder: '#F1F5F9',
  text: '#0F0330',
  textSecondary: '#475569',
  textMuted: '#94A3B8',
  primary: '#FFC93C',
  accent: '#0F0330',
  inputBg: '#F8FAFC',
  inputBorder: '#E2E8F0',
  divider: '#F1F5F9',
  statusBar: 'dark',
};

export const darkColors: ThemeColors = {
  background: '#0F0330',
  surface: '#1A0D3E',
  card: '#1F1245',
  cardBorder: '#2E2059',
  text: '#FFFFFF',
  textSecondary: '#C5BFDB',
  textMuted: '#8E88A8',
  primary: '#FFC93C',
  accent: '#FFC93C',
  inputBg: '#190F38',
  inputBorder: '#342662',
  divider: '#2A1B57',
  statusBar: 'light',
};

interface ThemeState {
  mode: ThemeMode;
  isDark: boolean;
  colors: ThemeColors;
  seasonalTheme: SeasonalThemeId;
  seasonalCustomText: string;
  toggleTheme: () => Promise<void>;
  setTheme: (mode: ThemeMode) => Promise<void>;
  setSeasonalTheme: (theme: SeasonalThemeId, customText?: string) => Promise<void>;
  syncSeasonalThemeFromServer: () => Promise<void>;
  loadSavedTheme: () => Promise<void>;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  mode: 'light',
  isDark: false,
  colors: lightColors,
  seasonalTheme: 'NONE',
  seasonalCustomText: '',

  toggleTheme: async () => {
    const nextMode: ThemeMode = get().mode === 'light' ? 'dark' : 'light';
    await get().setTheme(nextMode);
  },

  setTheme: async (mode: ThemeMode) => {
    const isDark = mode === 'dark';
    const colors = isDark ? darkColors : lightColors;
    set({ mode, isDark, colors });
    try {
      await AsyncStorage.setItem('@igo_theme_mode', mode);
    } catch (e) {
      console.warn('Error saving theme preference:', e);
    }
  },

  setSeasonalTheme: async (theme: SeasonalThemeId, customText?: string) => {
    const validTheme: SeasonalThemeId = isValidSeasonalTheme(theme) ? theme : 'NONE';
    const nextText = customText !== undefined ? customText : get().seasonalCustomText;
    set({ seasonalTheme: validTheme, seasonalCustomText: nextText });
    try {
      await AsyncStorage.setItem(
        '@igo_seasonal_theme',
        JSON.stringify({ theme: validTheme, customText: nextText })
      );
    } catch (e) {
      console.warn('Error saving seasonal theme:', e);
    }
  },

  syncSeasonalThemeFromServer: async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(`${getApiBaseUrl()}/settings`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data === 'object' && typeof data.SEASONAL_THEME === 'string') {
        const serverTheme = data.SEASONAL_THEME.trim().toUpperCase();
        if (isValidSeasonalTheme(serverTheme)) {
          const serverText =
            typeof data.SEASONAL_THEME_TEXT === 'string' ? data.SEASONAL_THEME_TEXT.trim() : '';
          set({ seasonalTheme: serverTheme, seasonalCustomText: serverText });
          await AsyncStorage.setItem(
            '@igo_seasonal_theme',
            JSON.stringify({ theme: serverTheme, customText: serverText })
          );
        }
      }
    } catch {
      // ignore offline or cold start
    }
  },

  loadSavedTheme: async () => {
    try {
      const [savedMode, savedSeason] = await Promise.all([
        AsyncStorage.getItem('@igo_theme_mode'),
        AsyncStorage.getItem('@igo_seasonal_theme'),
      ]);

      if (savedMode === 'dark' || savedMode === 'light') {
        const isDark = savedMode === 'dark';
        set({
          mode: savedMode,
          isDark,
          colors: isDark ? darkColors : lightColors,
        });
      }

      if (savedSeason) {
        try {
          const parsed = JSON.parse(savedSeason);
          if (parsed && isValidSeasonalTheme(parsed.theme)) {
            set({
              seasonalTheme: parsed.theme,
              seasonalCustomText: typeof parsed.customText === 'string' ? parsed.customText : '',
            });
          }
        } catch {
          // ignore invalid json
        }
      }

      // Sincronizar temática global activa configurada por el administrador
      get().syncSeasonalThemeFromServer();
    } catch (e) {
      console.warn('Error loading theme:', e);
    }
  },
}));
