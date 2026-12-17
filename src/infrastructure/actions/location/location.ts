// ✅ CORRECCIÓN: Importamos desde la Entidad en el Core
import { LatLng } from '@/core/entities/lat-lng.entity';
import * as Location from 'expo-location';

// Centro de Ciudad Ojeda, Edo. Zulia (Plaza Alonso de Ojeda)
export const CIUDAD_OJEDA_COORDS: LatLng = { latitude: 10.1963, longitude: -71.3082 };
export const LEGACY_MARACAIBO_FALLBACK: LatLng = { latitude: 10.6427, longitude: -71.6125 };

export interface LocationResult {
  coords: LatLng;
  isRealGps: boolean;
}

export const getCurrentLocationWithMeta = async (): Promise<LocationResult> => {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      console.warn('Permiso de ubicación denegado por el usuario.');
      return { coords: CIUDAD_OJEDA_COORDS, isRealGps: false };
    }

    try {
      const position = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('GPS_TIMEOUT')), 7000)
        ),
      ]);

      if (
        position?.coords &&
        typeof position.coords.latitude === 'number' &&
        !isNaN(position.coords.latitude)
      ) {
        return {
          coords: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
          isRealGps: true,
        };
      }
    } catch {
      const lastKnown = await Location.getLastKnownPositionAsync();
      if (
        lastKnown?.coords &&
        typeof lastKnown.coords.latitude === 'number' &&
        !isNaN(lastKnown.coords.latitude)
      ) {
        return {
          coords: {
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
          },
          isRealGps: true,
        };
      }
    }

    return { coords: CIUDAD_OJEDA_COORDS, isRealGps: false };
  } catch (error) {
    console.warn('Error al obtener ubicación:', error);
    return { coords: CIUDAD_OJEDA_COORDS, isRealGps: false };
  }
};

export const getCurrentLocation = async (): Promise<LatLng> => {
  const result = await getCurrentLocationWithMeta();
  return result.coords;
};

export const watchCurrentPosition = async (
  locationCallback: (location: LatLng) => void
) => {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;

    return await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 2000,
        distanceInterval: 10
      },
      ({ coords }) => {
        locationCallback({
          latitude: coords.latitude,
          longitude: coords.longitude
        });
      }
    );
  } catch (error) {
    console.warn('Error en watchPosition:', error);
    return null;
  }
};