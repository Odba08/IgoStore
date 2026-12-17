import { create } from 'zustand';
import { LocationSubscription } from "expo-location";
import AsyncStorage from "@react-native-async-storage/async-storage";

// La interfaz ahora es una Entidad del Core
import { LatLng } from "@/core/entities/lat-lng.entity";

// Las acciones de GPS son Infraestructura
import {
  getCurrentLocationWithMeta,
  LEGACY_MARACAIBO_FALLBACK,
  watchCurrentPosition,
} from "@/infrastructure/actions/location/location";

// ⚡ ENTIDAD EXTENDIDA: Estructura para puntos viales con dirección legible
export interface LocationPoint extends LatLng {
  address: string;
}

// ✅ INTERFAZ DE DIRECCIÓN GUARDADA (Extiende de LocationPoint agregando ID y Etiqueta)
export interface SavedAddress extends LocationPoint {
  id: string;
  label: string;
}

interface LocationState {
  lastKnowLocation: LatLng | null;
  hasRealGpsLocation: boolean;
  userLocationList: LatLng[];
  watchSubscription: LocationSubscription | null;

  // ⚡ CASILLEROS CARDINALES
  pickupLocation: LocationPoint | null;   // Punto A: Recogida (Sede/Tienda)
  deliveryLocation: LocationPoint | null; // Punto B: Entrega (Cliente)
  
  // ✅ LIBRETA DE DIRECCIONES GLOBALES
  savedAddresses: SavedAddress[];

  initStore: () => Promise<void>;
  getLocation: () => Promise<LatLng>;
  setKnownLocation: (coords: LatLng, isRealGps?: boolean) => void;
  watchLocation: () => void;
  clearWatchLocation: () => void;

  // ⚡ ACCIONES MUTATORIAS EN TIEMPO DE EJECUCIÓN
  setPickupLocation: (location: LocationPoint | null) => void;
  setDeliveryLocation: (location: LocationPoint | null) => void;
  
  // ✅ NUEVAS ACCIONES PARA LA LIBRETA DE DIRECCIONES
  addSavedAddress: (address: Omit<SavedAddress, 'id'>) => void;
  removeSavedAddress: (id: string) => void;
}

const isPoisonedLegacyFallback = (loc: any): boolean => {
  if (!loc || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') {
    return true;
  }
  const nearLegacyMaracaibo =
    Math.abs(loc.latitude - LEGACY_MARACAIBO_FALLBACK.latitude) < 0.0008 &&
    Math.abs(loc.longitude - LEGACY_MARACAIBO_FALLBACK.longitude) < 0.0008;
  const genericLabel =
    !loc.address ||
    loc.address === 'Mi ubicación actual' ||
    loc.address === 'Ubicación fijada' ||
    loc.address.includes('Mueve el mapa');
  return nearLegacyMaracaibo && genericLabel;
};

export const useLocationStore = create<LocationState>()((set, get) => ({

  lastKnowLocation: null,
  hasRealGpsLocation: false,
  userLocationList: [],
  watchSubscription: null,

  // Estados iniciales aislados
  pickupLocation: null,
  deliveryLocation: null,

  // ✅ Direcciones iniciales por defecto cargadas en el Store
  savedAddresses: [],

  initStore: async () => {
    try {
      const [stored, storedSaved] = await Promise.all([
        AsyncStorage.getItem('last_delivery_location'),
        AsyncStorage.getItem('saved_addresses_v1'),
      ]);

      if (storedSaved) {
        try {
          const parsedAddresses = JSON.parse(storedSaved);
          if (Array.isArray(parsedAddresses)) {
            set({ savedAddresses: parsedAddresses });
          }
        } catch {
          // ignore malformed saved_addresses_v1
        }
      }

      if (stored) {
        const parsed = JSON.parse(stored);
        if (isPoisonedLegacyFallback(parsed)) {
          await AsyncStorage.removeItem('last_delivery_location');
          set({ deliveryLocation: null });
        } else {
          set({ deliveryLocation: parsed });
        }
      }
    } catch (err) {
      console.warn("Error loading persisted location:", err);
    }
  },

  getLocation: async () => {
    const { coords, isRealGps } = await getCurrentLocationWithMeta();
    set({ lastKnowLocation: coords, hasRealGpsLocation: isRealGps });
    return coords;
  },

  setKnownLocation: (coords, isRealGps = true) => {
    set({ lastKnowLocation: coords, hasRealGpsLocation: isRealGps });
  },

  watchLocation: async () => {
    const oldSubscription = get().watchSubscription;

    if (oldSubscription !== null) {
      get().clearWatchLocation();
    }

    const watchSubscription = await watchCurrentPosition(
      (latLng) => {
        set({
          lastKnowLocation: latLng,
          hasRealGpsLocation: true,
          userLocationList: [...get().userLocationList, latLng]
        });
      }
    );

    set({ watchSubscription: watchSubscription });
  },

  clearWatchLocation: () => {
    const subscription = get().watchSubscription;

    if (subscription !== null) {
      subscription.remove();
    }
  },

  // ⚡ IMPLEMENTACIÓN DE SETTERS PARA MANEJO DE PASO DE DATOS
  setPickupLocation: (location) => set({ pickupLocation: location }),
  setDeliveryLocation: (location) => {
    set({ deliveryLocation: location });
    if (location && !isPoisonedLegacyFallback(location)) {
      AsyncStorage.setItem('last_delivery_location', JSON.stringify(location)).catch(err => 
        console.warn("Error persisting location:", err)
      );
    } else if (!location) {
      AsyncStorage.removeItem('last_delivery_location').catch(() => {});
    }
  },

  // ✅ ACCIÓN PARA AGREGAR UNA DIRECCIÓN (Genera ID autoincremental basado en fecha)
  addSavedAddress: (newAddr) => set((state) => {
    const next = [
      ...state.savedAddresses,
      { ...newAddr, id: Date.now().toString() }
    ];
    AsyncStorage.setItem('saved_addresses_v1', JSON.stringify(next)).catch(() => {});
    return { savedAddresses: next };
  }),

  // ✅ ACCIÓN PARA ELIMINAR UNA DIRECCIÓN POR ID
  removeSavedAddress: (id) => set((state) => {
    const next = state.savedAddresses.filter(addr => addr.id !== id);
    AsyncStorage.setItem('saved_addresses_v1', JSON.stringify(next)).catch(() => {});
    return { savedAddresses: next };
  })
}));