import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  View,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  Platform,
  Keyboard,
  Alert,
  Linking,
  ScrollView,
  Modal,
  KeyboardAvoidingView,
} from 'react-native';
import MapView, { PROVIDER_GOOGLE, Marker, Polyline, UrlTile } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useLocationStore } from '@/presentation/store/useLocationStore';
import { useCartStore } from '@/presentation/store/useCartStore';
import { useAuthStore } from '@/presentation/store/useAuthStore';
import {
  CIUDAD_OJEDA_COORDS,
  getCurrentLocationWithMeta,
} from '@/infrastructure/actions/location/location';
import * as ExpoLocation from 'expo-location';
import { SecureStorage } from '@/infrastructure/storage/secure-storage';
import StorePaymentModal from '@/presentation/components/shared/StorePaymentModal';
import { getSocket } from '@/infrastructure/services/socket.service';
import { saveRecentOrderId } from '@/infrastructure/api/orders.api';

const DEFAULT_WHATSAPP_PHONE = '584127687819';
const DEFAULT_MAX_MOTO_TAXI_KM = 10;

const getApiUrl = () => {
  const envUrl = process.env.EXPO_PUBLIC_API_URL || 'https://igoback-e6rg.onrender.com';
  return envUrl?.endsWith('/api') ? envUrl : `${envUrl}/api`;
};

const decodePolyline = (encoded: string) => {
  const points: Array<{ latitude: number; longitude: number }> = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;
  while (index < len) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;
    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;
    points.push({ latitude: lat / 1e5, longitude: lng / 1e5 });
  }
  return points;
};

const calculateHaversineKm = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const isValidCoord = (
  pt: any
): pt is { latitude: number; longitude: number; address?: string } => {
  return (
    !!pt &&
    typeof Number(pt.latitude) === 'number' &&
    !isNaN(Number(pt.latitude)) &&
    typeof Number(pt.longitude) === 'number' &&
    !isNaN(Number(pt.longitude)) &&
    Number(pt.latitude) !== 0 &&
    Number(pt.longitude) !== 0
  );
};

const fetchWithTimeout = async (
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 8000
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const parseDistanceKm = (rawDistance: any, fallbackKm = 0): number => {
  if (typeof rawDistance === 'number' && !isNaN(rawDistance)) return rawDistance;
  if (typeof rawDistance === 'string') {
    const cleaned = parseFloat(rawDistance.replace(/[^0-9.]/g, ''));
    if (!isNaN(cleaned)) return cleaned;
  }
  return fallbackKm;
};

const FAVOR_TEMPLATES = [
  '📦 Buscar paquete en: ',
  '🛍️ Comprar encargo: ',
  '📄 Entregar documento/llaves: ',
];

const MapScreen = () => {
  const router = useRouter();
  const { user, isAuthenticated } = useAuthStore();

  const params = useLocalSearchParams();
  const modeParam = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const personalData = Array.isArray(params.personalData) ? params.personalData[0] : params.personalData;
  const addressNotes = Array.isArray(params.addressNotes) ? params.addressNotes[0] : params.addressNotes;
  const rawServiceType = Array.isArray(params.serviceType) ? params.serviceType[0] : params.serviceType;
  const serviceType = rawServiceType || 'store';

  const isMotoTaxi = serviceType === 'moto';
  const isCarTaxi = serviceType === 'taxi';
  const isTaxiService = isCarTaxi || isMotoTaxi;
  const isFavorOnly = serviceType === 'favor';
  const isFavorService = isFavorOnly || isTaxiService;
  const isStoreService = serviceType === 'store';
  const canEditOrigin = isFavorService;

  const mapRef = useRef<MapView>(null);
  const debounceTimeout = useRef<any>(null);
  const liveQuoteDebounceRef = useRef<any>(null);
  const latestQuoteReqIdRef = useRef<number>(0);
  const isProgrammaticMoveRef = useRef<boolean>(false);
  const hasInitializedTripRef = useRef<boolean>(false);

  const { items, clearCart } = useCartStore();
  const {
    lastKnowLocation,
    hasRealGpsLocation,
    pickupLocation,
    deliveryLocation,
    setPickupLocation,
    setDeliveryLocation,
    setKnownLocation,
    addSavedAddress,
  } = useLocationStore();

  const cartSubtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const initialCoords =
    isStoreService && isValidCoord(deliveryLocation)
      ? { latitude: deliveryLocation.latitude, longitude: deliveryLocation.longitude }
      : isValidCoord(lastKnowLocation)
      ? { latitude: lastKnowLocation.latitude, longitude: lastKnowLocation.longitude }
      : CIUDAD_OJEDA_COORDS;

  const [activeMode, setActiveMode] = useState<'delivery' | 'route'>(
    modeParam === 'route' ? 'route' : 'delivery'
  );
  const [activeEditing, setActiveEditing] = useState<'pickup' | 'delivery' | null>(null);
  const [routeQuote, setRouteQuote] = useState<any>(null);
  const [quoteErrorHint, setQuoteErrorHint] = useState<string | null>(null);
  const [polylineCoords, setPolylineCoords] = useState<Array<{ latitude: number; longitude: number }>>([]);
  const [isCalculatingRoute, setIsCalculatingRoute] = useState(false);
  const [businesses, setBusinesses] = useState<any[]>([]);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [showStorePaymentModal, setShowStorePaymentModal] = useState(false);

  const [activeExplorerField, setActiveExplorerField] = useState<'pickup' | 'delivery' | 'stop'>('delivery');
  const [stops, setStops] = useState<Array<{ latitude: number; longitude: number; address: string }>>([]);
  const [activeStopIndex, setActiveStopIndex] = useState<number>(0);

  const [address, setAddress] = useState('Ubicando en Ciudad Ojeda...');
  const [loadingAddress, setLoadingAddress] = useState(false);
  const [targetCoords, setTargetCoords] = useState<{ latitude: number; longitude: number } | null>(initialCoords);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const [addressLabelInput, setAddressLabelInput] = useState('');

  // Configuración dinámica desde /api/settings
  const [bcvRate, setBcvRate] = useState<number>(75.54);
  const [igoSettings, setIgoSettings] = useState<Record<string, any>>({});

  const maxMotoTaxiKm =
    Number(igoSettings?.MAX_MOTO_TAXI_KM) > 0
      ? Number(igoSettings.MAX_MOTO_TAXI_KM)
      : DEFAULT_MAX_MOTO_TAXI_KM;

  const whatsappPhone =
    String(igoSettings?.IGO_WHATSAPP_PHONE || DEFAULT_WHATSAPP_PHONE).replace(/[^0-9]/g, '') ||
    DEFAULT_WHATSAPP_PHONE;

  useEffect(() => {
    let mounted = true;
    const loadSettings = async () => {
      try {
        const res = await fetchWithTimeout(`${getApiUrl()}/settings`, {}, 7000);
        if (res.ok) {
          const data = await res.json();
          if (mounted && data && typeof data === 'object') {
            setIgoSettings(data);
            const parsedBcv = parseFloat(String(data.BCV_RATE));
            if (!isNaN(parsedBcv) && parsedBcv > 0) {
              setBcvRate(parsedBcv);
              return;
            }
          }
        }
      } catch {
        // fallback to /settings/BCV_RATE
      }

      try {
        const response = await fetchWithTimeout(`${getApiUrl()}/settings/BCV_RATE`, {}, 6000);
        const data = await response.json();
        if (mounted && data?.value) {
          setBcvRate(parseFloat(data.value) || 75.54);
        }
      } catch (err) {
        console.warn('Error fetching settings in MapScreen:', err);
      }
    };
    loadSettings();
    return () => {
      mounted = false;
    };
  }, []);

  // Repartidores activos en tiempo real vía WebSockets
  const [activeDrivers, setActiveDrivers] = useState<any[]>([]);
  useEffect(() => {
    try {
      const socket = getSocket();
      const handleDrivers = (drivers: any[]) => {
        if (Array.isArray(drivers)) {
          setActiveDrivers(drivers);
        }
      };
      socket.on('drivers:locations', handleDrivers);
      return () => {
        socket.off('drivers:locations', handleDrivers);
      };
    } catch (err) {
      console.warn('Error al conectar WebSockets en MapScreen:', err);
    }
  }, []);

  // Selectores de pedido y vehículo (Moto Taxi siempre fuerza 'Moto', Taxi Carro fuerza 'Carro')
  const firstItem = items[0] as any;
  const currentBusinessId = isFavorService
    ? '00000000-0000-0000-0000-000000000000'
    : firstItem?.businessId || firstItem?.business_id;

  const selectedCategory = useMemo<'Comida' | 'Mercado' | 'Compras' | 'Envíos' | 'Salud'>(() => {
    if (!currentBusinessId || businesses.length === 0 || isFavorService) return 'Comida';
    const biz = businesses.find((b) => b.id === currentBusinessId);
    const rawCat = typeof biz?.category === 'string' ? biz.category : biz?.category?.name;
    if (!rawCat) return 'Comida';
    const catName = String(rawCat).toLowerCase();
    if (
      catName.includes('comida') ||
      catName.includes('hamburguesa') ||
      catName.includes('restaurante') ||
      catName.includes('pizza') ||
      catName.includes('sushi') ||
      catName.includes('cafe')
    ) {
      return 'Comida';
    }
    if (catName.includes('farmacia') || catName.includes('salud') || catName.includes('medica')) {
      return 'Salud';
    }
    if (catName.includes('supermercado') || catName.includes('mercado') || catName.includes('bodega')) {
      return 'Mercado';
    }
    if (catName.includes('envio') || catName.includes('delivery') || catName.includes('mensajeria')) {
      return 'Envíos';
    }
    return 'Compras';
  }, [currentBusinessId, businesses, isFavorService]);

  const [selectedShippingType, setSelectedShippingType] = useState<'Moto' | 'Carro' | 'Pickup'>(
    isCarTaxi ? 'Carro' : 'Moto'
  );
  const [selectedPaymentRecipient] = useState<'Pago IGO' | 'Pago Negocio' | 'Mix'>('Pago Negocio');

  const effectiveShippingType: 'Moto' | 'Carro' | 'Pickup' = isMotoTaxi
    ? 'Moto'
    : isCarTaxi
    ? 'Carro'
    : selectedShippingType;

  const effectiveOrderCategory: string = isMotoTaxi
    ? 'IgoMoto'
    : isCarTaxi
    ? 'IgoTaxi'
    : isFavorOnly
    ? 'IgoFavor'
    : selectedCategory;

  // Estados para IGO Favor (incluyendo descripción obligatoria)
  const [favorDescription, setFavorDescription] = useState<string>('');
  const [packageSize, setPackageSize] = useState<'pequeño' | 'mediano' | 'grande'>('pequeño');
  const [packageValue, setPackageValue] = useState<string>('');
  const [debouncedPackageValue, setDebouncedPackageValue] = useState<string>('');
  const [isInsured, setIsInsured] = useState(false);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedPackageValue(packageValue);
    }, 650);
    return () => clearTimeout(handler);
  }, [packageValue]);

  const selectPackageSize = (size: 'pequeño' | 'mediano' | 'grande') => {
    setPackageSize(size);
    if (size === 'grande' && selectedShippingType === 'Moto') {
      setSelectedShippingType('Carro');
    }
  };

  const animateCameraSafely = useCallback(
    (coords: { latitude: number; longitude: number }, delta = 0.008) => {
      isProgrammaticMoveRef.current = true;
      mapRef.current?.animateToRegion(
        {
          latitude: coords.latitude,
          longitude: coords.longitude,
          latitudeDelta: delta,
          longitudeDelta: delta,
        },
        850
      );
      setTimeout(() => {
        isProgrammaticMoveRef.current = false;
      }, 950);
    },
    []
  );

  const reverseGeocodeLabel = useCallback(async (lat: number, lng: number): Promise<string> => {
    try {
      const response = await ExpoLocation.reverseGeocodeAsync({ latitude: lat, longitude: lng });
      if (response && response.length > 0) {
        const place = response[0];
        const parts = [
          place.street
            ? `${place.street}${place.streetNumber ? ' ' + place.streetNumber : ''}`
            : place.name,
          place.district || place.subregion,
          place.city || 'Ciudad Ojeda',
        ].filter(Boolean);
        const formatted = parts.join(', ').trim();
        if (formatted) return formatted;
      }
    } catch {
      // ignore geocode error
    }
    return `Ciudad Ojeda (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  }, []);

  // Inicialización inteligente centrada en la ubicación real del usuario en Ciudad Ojeda
  useEffect(() => {
    if (hasInitializedTripRef.current) return;
    hasInitializedTripRef.current = true;

    let active = true;
    const bootstrapLocation = async () => {
      // 1. Servicios de Moto Taxi, Taxi Carro e IGO Favor:
      // Limpiamos puntos viejos de otras sesiones, obtenemos GPS real en Ciudad Ojeda y fijamos Punto A en la persona
      if (isFavorService) {
        setPickupLocation(null);
        setDeliveryLocation(null);
        setStops([]);
        setRouteQuote(null);
        setPolylineCoords([]);
        setActiveExplorerField('delivery');

        const { coords, isRealGps } = await getCurrentLocationWithMeta();
        if (!active) return;

        setKnownLocation(coords, isRealGps);
        setTargetCoords(coords);
        animateCameraSafely(coords, 0.008);

        const label = await reverseGeocodeLabel(coords.latitude, coords.longitude);
        if (!active) return;

        const originLabel = isRealGps ? `${label}` : `Centro de Ciudad Ojeda (${label})`;
        setPickupLocation({
          latitude: coords.latitude,
          longitude: coords.longitude,
          address: originLabel,
        });
        setAddress('Mueve el mapa o busca tu Destino (B)...');
        return;
      }

      // 2. Flujo de Tienda (checkout route o selección de dirección de entrega)
      if (isValidCoord(deliveryLocation)) {
        const coords = {
          latitude: deliveryLocation.latitude,
          longitude: deliveryLocation.longitude,
        };
        setTargetCoords(coords);
        setAddress(deliveryLocation.address || 'Ubicación seleccionada');
        if (modeParam !== 'route') {
          animateCameraSafely(coords, 0.008);
        }
        return;
      }

      const { coords, isRealGps } = await getCurrentLocationWithMeta();
      if (!active) return;

      setKnownLocation(coords, isRealGps);
      setTargetCoords(coords);
      animateCameraSafely(coords, 0.008);

      const label = await reverseGeocodeLabel(coords.latitude, coords.longitude);
      if (!active) return;
      setAddress(label);
      if (modeParam !== 'route') {
        setDeliveryLocation({ ...coords, address: label });
      }
    };

    bootstrapLocation();
    return () => {
      active = false;
    };
  }, []);

  // Cálculo local determinístico de respaldo (idéntico a IgoBack + OSRM directo) para que NUNCA quede en "Calculando..."
  const computeLocalFallbackQuote = useCallback(
    async (
      origin: { latitude: number; longitude: number },
      destination: { latitude: number; longitude: number },
      validStops: Array<{ latitude: number; longitude: number; address?: string }>,
      subtotal: number,
      targetBiz?: any
    ) => {
      const waypoints = [
        { latitude: Number(origin.latitude), longitude: Number(origin.longitude) },
        ...validStops.map((s) => ({ latitude: Number(s.latitude), longitude: Number(s.longitude) })),
        { latitude: Number(destination.latitude), longitude: Number(destination.longitude) },
      ];

      let distanceKm = 0;
      let points = waypoints;

      // Intentar geometría vial real por OSRM HTTPS con timeout corto (3.5s)
      try {
        const coordsQuery = waypoints.map((p) => `${p.longitude},${p.latitude}`).join(';');
        const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordsQuery}?overview=full&geometries=geojson`;
        const osrmRes = await fetchWithTimeout(osrmUrl, {}, 3500);
        if (osrmRes.ok) {
          const osrmData = await osrmRes.json();
          if (osrmData?.routes?.length > 0) {
            const route = osrmData.routes[0];
            distanceKm = parseFloat((route.distance / 1000).toFixed(2));
            if (Array.isArray(route.geometry?.coordinates)) {
              points = route.geometry.coordinates.map((c: number[]) => ({
                latitude: c[1],
                longitude: c[0],
              }));
            }
          }
        }
      } catch {
        // Respaldo Haversine x 1.2 tramo por tramo (A -> Paradas -> B)
      }

      if (!distanceKm || isNaN(distanceKm)) {
        let rawDist = 0;
        for (let i = 0; i < waypoints.length - 1; i++) {
          rawDist += calculateHaversineKm(
            waypoints[i].latitude,
            waypoints[i].longitude,
            waypoints[i + 1].latitude,
            waypoints[i + 1].longitude
          );
        }
        distanceKm = parseFloat(Math.max(0.25, rawDist * 1.2).toFixed(2));
      }

      const numSetting = (key: string, defVal: number) => {
        const raw = parseFloat(String(igoSettings?.[key] ?? ''));
        return !isNaN(raw) && raw >= 0 ? raw : defVal;
      };

      const isCarTaxiCat = effectiveOrderCategory === 'IgoTaxi';
      const isMotoTaxiCat = effectiveOrderCategory === 'IgoMoto';
      const isFavorCat = effectiveOrderCategory === 'IgoFavor';

      let baseFee = 3.0;
      let pricePerKm = 1.0;
      const freeKmLimit = 3;

      if (isCarTaxiCat) {
        baseFee = numSetting('FEE_BASE_TAXI', 5.0);
        pricePerKm = numSetting('FEE_KM_TAXI', 1.5);
      } else if (isMotoTaxiCat) {
        baseFee = numSetting('FEE_BASE_MOTO_TAXI', numSetting('FEE_BASE_DELIVERY', 3.0));
        pricePerKm = numSetting('FEE_KM_MOTO_TAXI', numSetting('FEE_KM_DELIVERY', 1.0));
      } else if (isFavorCat) {
        baseFee = numSetting('FEE_BASE_FAVOR', 3.0);
        pricePerKm = numSetting('FEE_KM_FAVOR', 1.0);
      } else {
        baseFee = numSetting('FEE_BASE_DELIVERY', 3.0);
        pricePerKm = numSetting('FEE_KM_DELIVERY', 1.0);
      }

      let fee = baseFee;
      if (distanceKm > freeKmLimit) {
        fee += (distanceKm - freeKmLimit) * pricePerKm;
      }

      if (validStops.length > 0) {
        const stopFee = numSetting('FEE_EXTRA_STOP', 1.0);
        fee += validStops.length * stopFee;
      }

      // Horario nocturno
      const nightStartStr = String(igoSettings?.NIGHT_SHIFT_START || '22:00');
      const nightEndStr = String(igoSettings?.NIGHT_SHIFT_END || '06:00');
      const nightSurcharge = numSetting('NIGHT_SHIFT_SURCHARGE', 1.5);
      const now = new Date();
      const currentMinutes = now.getHours() * 60 + now.getMinutes();
      const [startH, startM] = nightStartStr.split(':').map(Number);
      const [endH, endM] = nightEndStr.split(':').map(Number);
      const startMinutes = (isNaN(startH) ? 22 : startH) * 60 + (isNaN(startM) ? 0 : startM);
      const endMinutes = (isNaN(endH) ? 6 : endH) * 60 + (isNaN(endM) ? 0 : endM);
      const isNight =
        startMinutes > endMinutes
          ? currentMinutes >= startMinutes || currentMinutes < endMinutes
          : currentMinutes >= startMinutes && currentMinutes < endMinutes;
      if (isNight && nightSurcharge > 0) {
        fee *= nightSurcharge;
      }

      if (effectiveShippingType === 'Carro') {
        fee += 3.0;
      } else if (effectiveShippingType === 'Pickup') {
        fee += 7.0;
      }

      const pkgVal = parseFloat(debouncedPackageValue) || 0;
      if (isFavorCat) {
        if (packageSize === 'mediano') fee += 2.0;
        else if (packageSize === 'grande') fee += 5.0;
        if (pkgVal >= 100) fee += pkgVal * 0.05;
        if (isInsured && pkgVal > 0) fee += pkgVal * 0.02;
      }

      let deliveryFee = parseFloat(fee.toFixed(2));
      if (
        !isFavorService &&
        targetBiz?.freeDeliveryAbove &&
        Number(targetBiz.freeDeliveryAbove) > 0 &&
        subtotal >= Number(targetBiz.freeDeliveryAbove)
      ) {
        deliveryFee = 0;
      }

      return {
        distanceKm,
        distance: `${distanceKm.toFixed(2)} km`,
        deliveryFee,
        points,
      };
    },
    [
      igoSettings,
      effectiveOrderCategory,
      effectiveShippingType,
      debouncedPackageValue,
      packageSize,
      isInsured,
      isFavorService,
    ]
  );

  const executeRouteCalculation = async (
    originPoint?: any,
    destinationPoint?: any,
    alternativeBusinessId?: string,
    customStops?: any[],
    options: { silent?: boolean } = {}
  ) => {
    if (isSubmittingOrder) return;
    if (!isFavorService && items.length === 0) return;

    const businessId = isFavorService
      ? alternativeBusinessId || '00000000-0000-0000-0000-000000000000'
      : firstItem?.businessId || firstItem?.business_id;

    let currentOrigin = originPoint || pickupLocation;
    if (!isFavorService && !isValidCoord(currentOrigin)) {
      const biz = businesses.find((b) => b.id === businessId);
      if (biz && isValidCoord({ latitude: parseFloat(biz.latitude), longitude: parseFloat(biz.longitude) })) {
        currentOrigin = {
          latitude: parseFloat(biz.latitude),
          longitude: parseFloat(biz.longitude),
          address: biz.name,
        };
      } else if (activeMode === 'route') {
        currentOrigin = {
          latitude: CIUDAD_OJEDA_COORDS.latitude,
          longitude: CIUDAD_OJEDA_COORDS.longitude,
          address: biz?.name || 'Comercio en Ciudad Ojeda',
        };
      }
    }

    const currentDestination =
      destinationPoint || deliveryLocation || (!isFavorService ? targetCoords : null);

    if (!isValidCoord(currentDestination)) {
      return;
    }

    if (!isValidCoord(currentOrigin)) {
      if (!options.silent && isFavorService) {
        Alert.alert('Origen requerido', 'Selecciona el Punto A (Origen) en el mapa.');
      }
      return;
    }

    const activeStopsList = (customStops !== undefined ? customStops : stops).filter(isValidCoord);
    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const reqId = ++latestQuoteReqIdRef.current;

    setIsCalculatingRoute(true);
    setQuoteErrorHint(null);

    try {
      const API_URL = getApiUrl();
      const ENDPOINT = `${API_URL}/orders/quote`;

      // Nunca enviar `stops` cuando está vacío para evitar HTTP 400 si el servidor aún no tiene el DTO actualizado
      const baseQuotePayload: Record<string, any> = {
        businessId,
        pickupLat: Number(currentOrigin.latitude),
        pickupLong: Number(currentOrigin.longitude),
        deliveryLat: Number(currentDestination.latitude),
        deliveryLong: Number(currentDestination.longitude),
        shippingType: effectiveShippingType,
        category: effectiveOrderCategory,
        packageValue: parseFloat(debouncedPackageValue) || 0,
        packageSize,
        isInsured,
        subtotal,
      };

      if (isFavorService && activeStopsList.length > 0) {
        baseQuotePayload.stops = activeStopsList.map((st) => ({
          latitude: Number(st.latitude),
          longitude: Number(st.longitude),
          address: st.address || 'Parada intermedia',
        }));
      }

      const token = await SecureStorage.getItem('token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      let response = await fetchWithTimeout(
        ENDPOINT,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(baseQuotePayload),
        },
        7500
      );

      let data = await response.json().catch(() => ({}));
      let retriedWithoutStops = false;

      // Compatibilidad total si Render rechaza `stops` con HTTP 400 (forbidNonWhitelisted)
      if (!response.ok && response.status === 400 && baseQuotePayload.stops) {
        const retryPayload = { ...baseQuotePayload };
        delete retryPayload.stops;
        retriedWithoutStops = true;
        response = await fetchWithTimeout(
          ENDPOINT,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(retryPayload),
          },
          7500
        );
        data = await response.json().catch(() => ({}));
      }

      if (!response.ok) {
        throw new Error(
          Array.isArray(data?.message)
            ? data.message.join(', ')
            : data?.message || `HTTP ${response.status}`
        );
      }

      if (reqId !== latestQuoteReqIdRef.current) return;

      let finalDeliveryFee = Number(data.deliveryFee) || 0;
      let finalDistanceKm = parseDistanceKm(data.distance, 0);

      // Si reintentamos sin `stops`, sumamos el recargo por parada y distancia de paradas localmente
      if (retriedWithoutStops && activeStopsList.length > 0) {
        const localWithStops = await computeLocalFallbackQuote(
          currentOrigin,
          currentDestination,
          activeStopsList,
          subtotal,
          businesses.find((b) => b.id === businessId)
        );
        finalDistanceKm = localWithStops.distanceKm;
        finalDeliveryFee = localWithStops.deliveryFee;
        setPolylineCoords(localWithStops.points);
      } else if (data.routePolyline) {
        if (typeof data.routePolyline === 'string') {
          setPolylineCoords(decodePolyline(data.routePolyline));
        } else if (Array.isArray(data.routePolyline)) {
          const formattedCoords = data.routePolyline
            .map((point: any) => {
              if (point && typeof point === 'object') {
                const lat = Number(point.latitude ?? point.lat);
                const lng = Number(point.longitude ?? point.lng);
                return { latitude: lat, longitude: lng };
              } else if (Array.isArray(point) && point.length >= 2) {
                const firstVal = Number(point[0]);
                const secondVal = Number(point[1]);
                const isFirstValLng = firstVal < 0;
                return {
                  latitude: isFirstValLng ? secondVal : firstVal,
                  longitude: isFirstValLng ? firstVal : secondVal,
                };
              }
              return null;
            })
            .filter(
              (item: any): item is { latitude: number; longitude: number } =>
                item !== null && !isNaN(item.latitude) && !isNaN(item.longitude)
            );
          setPolylineCoords(formattedCoords);
        }
      }

      setRouteQuote({
        orderId: null,
        distanceKm: finalDistanceKm,
        distance: `${finalDistanceKm.toFixed(2)} km`,
        totalToPay: isFavorService ? null : subtotal + finalDeliveryFee,
        deliveryFee: finalDeliveryFee,
        userLat: Number(currentDestination.latitude),
        userLong: Number(currentDestination.longitude),
        businessLat: Number(data.businessLocation?.latitude || currentOrigin.latitude),
        businessLong: Number(data.businessLocation?.longitude || currentOrigin.longitude),
        businessId: businessId !== '00000000-0000-0000-0000-000000000000' ? businessId : null,
      });
    } catch (error: any) {
      console.warn('Usando cálculo vial de respaldo instantáneo:', error?.message || error);
      if (reqId !== latestQuoteReqIdRef.current) return;

      const targetBiz = businesses.find((b) => b.id === businessId);
      const fallback = await computeLocalFallbackQuote(
        currentOrigin,
        currentDestination,
        activeStopsList,
        subtotal,
        targetBiz
      );

      if (reqId !== latestQuoteReqIdRef.current) return;

      setPolylineCoords(fallback.points);
      setRouteQuote({
        orderId: null,
        distanceKm: fallback.distanceKm,
        distance: fallback.distance,
        totalToPay: isFavorService ? null : subtotal + fallback.deliveryFee,
        deliveryFee: fallback.deliveryFee,
        userLat: Number(currentDestination.latitude),
        userLong: Number(currentDestination.longitude),
        businessLat: Number(currentOrigin.latitude),
        businessLong: Number(currentOrigin.longitude),
        businessId: businessId !== '00000000-0000-0000-0000-000000000000' ? businessId : null,
        isLocalFallback: true,
      });
      setQuoteErrorHint('Tarifa calculada con respaldo vial GPS');
    } finally {
      if (reqId === latestQuoteReqIdRef.current) {
        setIsCalculatingRoute(false);
      }
    }
  };

  // Descarga de comercios asociados
  useEffect(() => {
    let mounted = true;
    const fetchBusinesses = async () => {
      try {
        const API_URL = getApiUrl();
        let response = await fetchWithTimeout(`${API_URL}/business`, {}, 8000).catch(() => null);
        if (!response || !response.ok) {
          response = await fetchWithTimeout(`${API_URL}/bussines`, {}, 8000).catch(() => null);
        }

        if (response && response.ok) {
          const data = await response.json();
          const list = Array.isArray(data) ? data : data.data || data.items || [];
          if (!mounted) return;
          setBusinesses(list);

          if (isStoreService && items.length > 0) {
            const targetBizId = firstItem?.businessId || firstItem?.business_id;
            const targetBiz = list.find((b: any) => b.id === targetBizId);
            const parsedLat = parseFloat(targetBiz?.latitude);
            const parsedLng = parseFloat(targetBiz?.longitude);
            const bizCoords =
              !isNaN(parsedLat) && !isNaN(parsedLng) && parsedLat !== 0 && parsedLng !== 0
                ? {
                    latitude: parsedLat,
                    longitude: parsedLng,
                    address: targetBiz?.name || 'Comercio IGO',
                  }
                : {
                    latitude: CIUDAD_OJEDA_COORDS.latitude,
                    longitude: CIUDAD_OJEDA_COORDS.longitude,
                    address: targetBiz?.name || 'Comercio en Ciudad Ojeda',
                  };

            setPickupLocation(bizCoords);
            const dest = isValidCoord(deliveryLocation) ? deliveryLocation : targetCoords;
            if (isValidCoord(dest)) {
              executeRouteCalculation(bizCoords, dest, targetBizId);
            }
          }
        } else if (isStoreService && items.length > 0) {
          const fallbackOrigin = {
            latitude: CIUDAD_OJEDA_COORDS.latitude,
            longitude: CIUDAD_OJEDA_COORDS.longitude,
            address: 'Comercio en Ciudad Ojeda',
          };
          setPickupLocation(fallbackOrigin);
          const dest = isValidCoord(deliveryLocation) ? deliveryLocation : targetCoords;
          if (isValidCoord(dest)) {
            executeRouteCalculation(fallbackOrigin, dest, currentBusinessId);
          }
        }
      } catch {
        console.warn('Radar de red en espera de comercios activos.');
      }
    };

    fetchBusinesses();
    return () => {
      mounted = false;
    };
  }, [isStoreService, items.length]);

  // Ajustar zoom a toda la ruta sólo cuando estamos en vista de resumen completo
  useEffect(() => {
    if (activeMode === 'route' && !activeEditing && polylineCoords.length >= 2 && mapRef.current) {
      const timer = setTimeout(() => {
        isProgrammaticMoveRef.current = true;
        mapRef.current?.fitToCoordinates(polylineCoords, {
          edgePadding: { top: 90, right: 55, bottom: 340, left: 55 },
          animated: true,
        });
        setTimeout(() => {
          isProgrammaticMoveRef.current = false;
        }, 900);
      }, 450);
      return () => clearTimeout(timer);
    }
  }, [polylineCoords, activeMode, activeEditing]);

  // Cálculo automático en vivo (tanto en modo exploración con paradas como en modo resumen)
  useEffect(() => {
    const hasOrigin = isValidCoord(pickupLocation);
    const hasDest = isValidCoord(deliveryLocation);

    if (isFavorService) {
      if (!hasOrigin || !hasDest) return;
      if (liveQuoteDebounceRef.current) clearTimeout(liveQuoteDebounceRef.current);
      liveQuoteDebounceRef.current = setTimeout(() => {
        executeRouteCalculation(pickupLocation, deliveryLocation, undefined, stops, { silent: true });
      }, 400);
      return () => {
        if (liveQuoteDebounceRef.current) clearTimeout(liveQuoteDebounceRef.current);
      };
    }

    if (activeMode === 'route') {
      const dest = isValidCoord(deliveryLocation) ? deliveryLocation : targetCoords;
      if (isValidCoord(dest)) {
        if (liveQuoteDebounceRef.current) clearTimeout(liveQuoteDebounceRef.current);
        liveQuoteDebounceRef.current = setTimeout(() => {
          executeRouteCalculation(pickupLocation, dest, routeQuote?.businessId, [], { silent: true });
        }, 300);
      }
    }
  }, [
    effectiveShippingType,
    effectiveOrderCategory,
    packageSize,
    debouncedPackageValue,
    isInsured,
    pickupLocation,
    deliveryLocation,
    stops,
    activeMode,
    isFavorService,
  ]);

  const applyActivePointCoords = useCallback(
    (coords: { latitude: number; longitude: number }, label: string) => {
      setTargetCoords(coords);
      setAddress(label);

      if (isFavorService) {
        if (activeExplorerField === 'pickup') {
          setPickupLocation({ ...coords, address: label });
        } else if (activeExplorerField === 'stop') {
          setStops((prev) => {
            if (prev.length === 0) return prev;
            const safeIdx = Math.min(activeStopIndex, prev.length - 1);
            const next = [...prev];
            next[safeIdx] = { ...coords, address: label };
            return next;
          });
        } else {
          setDeliveryLocation({ ...coords, address: label });
        }
      }
    },
    [isFavorService, activeExplorerField, activeStopIndex, setPickupLocation, setDeliveryLocation]
  );

  const fetchGeocodeAndSyncActivePoint = async (
    lat: number,
    lng: number,
    syncPoint: boolean
  ) => {
    setLoadingAddress(true);
    try {
      const label = await reverseGeocodeLabel(lat, lng);
      if (syncPoint) {
        applyActivePointCoords({ latitude: lat, longitude: lng }, label);
      } else {
        setAddress(label);
        setTargetCoords({ latitude: lat, longitude: lng });
      }
    } finally {
      setLoadingAddress(false);
    }
  };

  const handleSearchTextChange = (text: string) => {
    setSearchQuery(text);
    if (debounceTimeout.current) clearTimeout(debounceTimeout.current);
    debounceTimeout.current = setTimeout(() => executeNetworkSearch(text), 500);
  };

  // Buscador Nominatim priorizando Ciudad Ojeda y Costa Oriental del Lago (Zulia, Venezuela)
  const executeNetworkSearch = async (text: string) => {
    const clean = text.trim();
    if (clean.length < 3) {
      setSearchResults([]);
      return;
    }
    setIsSearching(true);
    try {
      const headers = { 'User-Agent': 'IgoStoreApp/1.5 (CiudadOjeda)' };
      const ojedaUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
        `${clean}, Ciudad Ojeda, Zulia, Venezuela`
      )}&countrycodes=ve&addressdetails=1&limit=5`;

      const ojedaRes = await fetchWithTimeout(ojedaUrl, { headers }, 6000).catch(() => null);
      const ojedaData = ojedaRes && ojedaRes.ok ? await ojedaRes.json() : [];
      const primaryList = Array.isArray(ojedaData) ? ojedaData : [];

      if (primaryList.length >= 3) {
        setSearchResults(primaryList);
        return;
      }

      const zuliaUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
        `${clean}, Zulia, Venezuela`
      )}&countrycodes=ve&viewbox=-72.00,10.85,-71.10,9.95&addressdetails=1&limit=6`;
      const zuliaRes = await fetchWithTimeout(zuliaUrl, { headers }, 6000).catch(() => null);
      const zuliaData = zuliaRes && zuliaRes.ok ? await zuliaRes.json() : [];
      const secondaryList = Array.isArray(zuliaData) ? zuliaData : [];

      const seen = new Set<string>();
      const merged: any[] = [];
      for (const item of [...primaryList, ...secondaryList]) {
        const id = String(item?.place_id || '');
        if (id && !seen.has(id)) {
          seen.add(id);
          merged.push(item);
        }
      }
      setSearchResults(merged.slice(0, 6));
    } catch {
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectPlace = (place: any) => {
    Keyboard.dismiss();
    setSearchResults([]);
    const shortName = place.display_name?.split(',').slice(0, 3).join(',').trim() || place.display_name;
    setSearchQuery(place.display_name?.split(',')[0] || '');
    const coordsPayload = {
      latitude: parseFloat(place.lat),
      longitude: parseFloat(place.lon),
    };

    if (isFavorService) {
      applyActivePointCoords(coordsPayload, shortName);
    } else {
      setTargetCoords(coordsPayload);
      setAddress(shortName);
      if (activeMode !== 'route' || activeEditing === 'delivery') {
        setDeliveryLocation({ ...coordsPayload, address: shortName });
      }
    }

    animateCameraSafely(coordsPayload, 0.006);
  };

  const handleRegionChangeComplete = (newRegion: any) => {
    if (isProgrammaticMoveRef.current) return;
    if (activeMode === 'route' && !activeEditing) return;

    const movedEnough =
      !targetCoords ||
      Math.abs(newRegion.latitude - targetCoords.latitude) > 0.00008 ||
      Math.abs(newRegion.longitude - targetCoords.longitude) > 0.00008;

    if (!movedEnough) return;

    setTargetCoords({ latitude: newRegion.latitude, longitude: newRegion.longitude });
    fetchGeocodeAndSyncActivePoint(newRegion.latitude, newRegion.longitude, isFavorService);
  };

  const handleConfirmSelection = (shouldSave: boolean = false) => {
    if (!targetCoords) return;
    const payload = {
      latitude: targetCoords.latitude,
      longitude: targetCoords.longitude,
      address,
    };

    if (activeExplorerField === 'pickup' && canEditOrigin) {
      setPickupLocation(payload);
    } else {
      setDeliveryLocation(payload);
    }

    if (shouldSave) {
      const label = addressLabelInput.trim() || '📍 Ubicación guardada';
      addSavedAddress({
        label,
        address,
        latitude: targetCoords.latitude,
        longitude: targetCoords.longitude,
      });
      Alert.alert('Dirección Guardada', `Se guardó "${label}" en tu lista de direcciones.`);
    }

    // Si estábamos editando el destino desde el resumen del carrito, volver al resumen y recalcular en sitio
    if (modeParam === 'route' && activeEditing) {
      setActiveEditing(null);
      setActiveMode('route');
      executeRouteCalculation(pickupLocation, payload, currentBusinessId);
      return;
    }

    if (router.canGoBack()) {
      router.back();
    } else {
      router.push('/cart/cart');
    }
  };

  const handleUseCurrentLocation = async () => {
    setLoadingAddress(true);
    try {
      const { status } = await ExpoLocation.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permiso de Ubicación',
          'Activa el permiso de ubicación para centrar el mapa en tu posición actual en Ciudad Ojeda.'
        );
        return;
      }

      let coords: { latitude: number; longitude: number } | null = null;
      try {
        const loc = await ExpoLocation.getCurrentPositionAsync({
          accuracy: ExpoLocation.Accuracy.High,
        });
        coords = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
      } catch {
        const last = await ExpoLocation.getLastKnownPositionAsync();
        if (last?.coords) {
          coords = { latitude: last.coords.latitude, longitude: last.coords.longitude };
        }
      }

      if (!coords) {
        if (isValidCoord(lastKnowLocation) && hasRealGpsLocation) {
          coords = { latitude: lastKnowLocation.latitude, longitude: lastKnowLocation.longitude };
        } else {
          Alert.alert('GPS', 'No pudimos obtener señal GPS en este momento.');
          return;
        }
      }

      setKnownLocation(coords, true);
      animateCameraSafely(coords, 0.006);
      const formatted = await reverseGeocodeLabel(coords.latitude, coords.longitude);

      if (isFavorService) {
        applyActivePointCoords(coords, formatted);
      } else {
        setTargetCoords(coords);
        setAddress(formatted);
        setDeliveryLocation({ ...coords, address: formatted });
      }
    } finally {
      setLoadingAddress(false);
    }
  };

  // Distancia actual en km y verificación de restricción > 10 km en Moto Taxi
  const currentDistanceKm = parseDistanceKm(routeQuote?.distanceKm ?? routeQuote?.distance, 0);
  const isMotoTaxiOverLimit =
    isMotoTaxi && routeQuote !== null && currentDistanceKm > maxMotoTaxiKm;

  const handleOpenMotoTaxiOverLimitWhatsApp = () => {
    const clientName =
      String(personalData || (user as any)?.fullName || user?.fullname || 'Cliente IGO').trim();
    const clientPhone = (user as any)?.phoneNumber ? ` (${(user as any).phoneNumber})` : '';
    const origLat = pickupLocation?.latitude ?? CIUDAD_OJEDA_COORDS.latitude;
    const origLng = pickupLocation?.longitude ?? CIUDAD_OJEDA_COORDS.longitude;
    const destLat = deliveryLocation?.latitude ?? targetCoords?.latitude ?? CIUDAD_OJEDA_COORDS.latitude;
    const destLng = deliveryLocation?.longitude ?? targetCoords?.longitude ?? CIUDAD_OJEDA_COORDS.longitude;

    const mapsOrigin = `https://www.google.com/maps/search/?api=1&query=${origLat},${origLng}`;
    const mapsDest = `https://www.google.com/maps/search/?api=1&query=${destLat},${destLng}`;

    let msg = `*🛵 SOLICITUD IGO MOTO TAXI (+${maxMotoTaxiKm} KM)*\n`;
    msg += `---------------------------------------\n`;
    msg += `*Cliente:* ${clientName}${clientPhone}\n`;
    msg += `*Distancia Estimada:* ${currentDistanceKm.toFixed(2)} km (Supera el límite de ${maxMotoTaxiKm} km en app)\n`;
    msg += `---------------------------------------\n`;
    msg += `*📍 ORIGEN (PUNTO A):*\n${pickupLocation?.address || 'Origen seleccionado'}\n🗺️ ${mapsOrigin}\n\n`;

    if (stops.length > 0) {
      msg += `*🛑 PARADAS INTERMEDIAS (${stops.length}):*\n`;
      stops.forEach((st, idx) => {
        const stopMap = `https://www.google.com/maps/search/?api=1&query=${st.latitude},${st.longitude}`;
        msg += `${idx + 1}. ${st.address || `Parada ${idx + 1}`}\n   🗺️ ${stopMap}\n`;
      });
      msg += `\n`;
    }

    msg += `*🏁 DESTINO (PUNTO B):*\n${deliveryLocation?.address || address || 'Destino seleccionado'}\n🗺️ ${mapsDest}\n`;
    msg += `---------------------------------------\n`;
    msg += `Hola equipo IGO, deseo cotizar y coordinar este traslado de Moto Taxi mayor a ${maxMotoTaxiKm} km.`;

    Linking.openURL(`https://wa.me/${whatsappPhone}?text=${encodeURIComponent(msg)}`).catch(() => {
      Alert.alert('WhatsApp', `Comunícate con soporte IGO al +${whatsappPhone}`);
    });
  };

  // Helper que envía POST /orders con reintento automático si el servidor aún no acepta `stops`
  const postOrderWithStopsCompatibility = async (
    endpoint: string,
    headers: Record<string, string>,
    payload: Record<string, any>,
    validStops: Array<{ latitude: number; longitude: number; address?: string }>
  ) => {
    const bodyToSend = { ...payload };
    if (validStops.length > 0) {
      bodyToSend.stops = validStops.map((s) => ({
        latitude: Number(s.latitude),
        longitude: Number(s.longitude),
        address: s.address || 'Parada intermedia',
      }));
    } else {
      delete bodyToSend.stops;
    }

    let response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyToSend),
      },
      12000
    );
    let data = await response.json().catch(() => ({}));

    if (!response.ok && response.status === 400 && bodyToSend.stops) {
      const stopsSummary = validStops
        .map((s, idx) => `P${idx + 1}: ${s.address || `${s.latitude.toFixed(4)},${s.longitude.toFixed(4)}`}`)
        .join(' -> ');
      const fallbackPayload = { ...bodyToSend };
      delete fallbackPayload.stops;
      fallbackPayload.deliveryAddress = `${fallbackPayload.deliveryAddress} | Paradas: ${stopsSummary}`.trim();

      response = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(fallbackPayload),
        },
        12000
      );
      data = await response.json().catch(() => ({}));
    }

    if (!response.ok) {
      const errMsg = Array.isArray(data?.message)
        ? data.message.join(', ')
        : data?.message || 'Error al procesar el pedido en el servidor';
      throw new Error(errMsg);
    }

    return data;
  };

  const buildDeliveryAddressText = (includeFavorDesc: boolean) => {
    const baseAddr = deliveryLocation?.address || address || 'Ubicación en Mapa';
    const parts = [baseAddr];
    if (includeFavorDesc && favorDescription.trim()) {
      parts.push(`Favor: ${favorDescription.trim()}`);
    }
    if (addressNotes && String(addressNotes).trim()) {
      parts.push(`Ref: ${String(addressNotes).trim()}`);
    }
    return parts.join(' | ');
  };

  const [showTaxiModal, setShowTaxiModal] = useState(false);
  const [taxiSuccessData, setTaxiSuccessData] = useState<any | null>(null);

  const handleSubmitTaxiOrder = async () => {
    if (!routeQuote) throw new Error('No se pudo obtener la cotización del traslado');
    if (isMotoTaxiOverLimit) {
      handleOpenMotoTaxiOverLimitWhatsApp();
      return;
    }

    const API_URL = getApiUrl();
    const ENDPOINT = `${API_URL}/orders`;
    const validStops = stops.filter(isValidCoord);
    const clientDisplayName =
      personalData ||
      (user as any)?.fullName ||
      user?.fullname ||
      (isMotoTaxi ? 'Pasajero IGO Moto Taxi' : 'Pasajero IGO Taxi');

    const orderPayload: Record<string, any> = {
      businessId: '00000000-0000-0000-0000-000000000000',
      userIdTemp: clientDisplayName,
      pickupLat: Number(routeQuote.businessLat || pickupLocation?.latitude),
      pickupLong: Number(routeQuote.businessLong || pickupLocation?.longitude),
      pickupAddress: pickupLocation?.address || 'Punto de Partida (Punto A)',
      deliveryLat: Number(routeQuote.userLat),
      deliveryLong: Number(routeQuote.userLong),
      deliveryAddress: buildDeliveryAddressText(false),
      category: isMotoTaxi ? 'IgoMoto' : 'IgoTaxi',
      shippingType: isMotoTaxi ? 'Moto' : 'Carro',
      paymentRecipient: 'Pago Conductor',
      paymentMethod: 'PAGO_CONDUCTOR',
      items: [],
    };

    const token = await SecureStorage.getItem('token');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    setIsSubmittingOrder(true);
    try {
      const data = await postOrderWithStopsCompatibility(ENDPOINT, headers, orderPayload, validStops);
      const createdId = data.orderId || data.id;
      if (createdId) {
        await saveRecentOrderId(createdId);
      }
      setTaxiSuccessData(data);
    } catch (err: any) {
      Alert.alert('Error', err.message || 'No se pudo solicitar el traslado.');
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const handleSubmitStoreOrder = async (paymentData: {
    paymentReference: string;
    paymentCaptureUrl: string;
  }) => {
    if (!routeQuote) throw new Error('No se pudo obtener la cotización');

    if (isFavorOnly && favorDescription.trim().length < 4) {
      throw new Error('Por favor escribe la descripción de tu IGO Favor antes de confirmar.');
    }

    const businessId = isFavorOnly
      ? '00000000-0000-0000-0000-000000000000'
      : firstItem?.businessId || firstItem?.business_id;
    const API_URL = getApiUrl();
    const ENDPOINT = `${API_URL}/orders`;
    const validStops = isFavorOnly ? stops.filter(isValidCoord) : [];

    const orderPayload: Record<string, any> = {
      businessId,
      userIdTemp: personalData || (user as any)?.fullName || user?.fullname || 'Cliente Igo',
      pickupLat: Number(routeQuote.businessLat || pickupLocation?.latitude),
      pickupLong: Number(routeQuote.businessLong || pickupLocation?.longitude),
      pickupAddress: pickupLocation?.address || 'Dirección de Recogida (Punto A)',
      deliveryLat: Number(routeQuote.userLat),
      deliveryLong: Number(routeQuote.userLong),
      deliveryAddress: buildDeliveryAddressText(isFavorOnly),
      category: isFavorOnly ? 'IgoFavor' : selectedCategory,
      shippingType: effectiveShippingType,
      paymentRecipient: isFavorOnly ? 'Pago IGO' : selectedPaymentRecipient,
      packageValue: parseFloat(packageValue) || 0,
      packageSize,
      isInsured,
      paymentMethod: 'pago_movil',
      paymentReference: paymentData.paymentReference,
      paymentCaptureUrl: paymentData.paymentCaptureUrl,
      items: isFavorOnly
        ? []
        : items.map((item) => ({
            productId: item.productId || item.id.substring(0, 36),
            quantity: item.quantity,
            selectedOptionsText: item.selectedOptionsText || 'Sin adicionales',
            finalUnitPrice: item.price,
          })),
    };

    const token = await SecureStorage.getItem('token');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    setIsSubmittingOrder(true);
    try {
      const data = await postOrderWithStopsCompatibility(ENDPOINT, headers, orderPayload, validStops);
      const createdId = data.orderId || data.id;
      if (createdId) {
        await saveRecentOrderId(createdId);
      }
      return { orderId: createdId, id: data.id };
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const handleProceedCheckoutAction = () => {
    if (!routeQuote) {
      Alert.alert('Calculando tarifa', 'Espera un segundo o presiona recalcular para obtener el monto.');
      return;
    }

    if (isMotoTaxiOverLimit) {
      handleOpenMotoTaxiOverLimitWhatsApp();
      return;
    }

    if (isFavorOnly && favorDescription.trim().length < 4) {
      Alert.alert(
        'Descripción requerida en IGO Favor',
        'Por favor indica qué debemos hacer o qué es el paquete (ej: "Buscar paquete en tal parte" o "Llevar documentos").'
      );
      if (activeMode !== 'route') {
        setActiveMode('route');
      }
      return;
    }

    if (!isAuthenticated || !user) {
      Alert.alert(
        'Inicia sesión para continuar',
        'Para realizar un pedido o solicitar un servicio necesitas iniciar sesión o crear una cuenta.',
        [
          { text: 'Seguir explorando', style: 'cancel' },
          {
            text: 'Iniciar Sesión',
            onPress: () =>
              router.push({
                pathname: '/login',
                params: { skipSplash: '1', redirect: 'back' },
              } as any),
          },
        ]
      );
      return;
    }

    if (isTaxiService) {
      setTaxiSuccessData(null);
      setShowTaxiModal(true);
    } else {
      setShowStorePaymentModal(true);
    }
  };

  const handleOrderSuccessFinished = () => {
    setShowStorePaymentModal(false);
    setShowTaxiModal(false);
    setTaxiSuccessData(null);
    if (isStoreService) {
      clearCart();
    }
    setPickupLocation(null);
    setDeliveryLocation(null);
    setStops([]);
    setFavorDescription('');
    router.replace('/');
  };

  const searchPlaceholder =
    activeExplorerField === 'pickup' && canEditOrigin
      ? 'Buscar Origen (A) en Ciudad Ojeda...'
      : activeExplorerField === 'stop' && canEditOrigin
      ? `Buscar Parada ${activeStopIndex + 1} en Ciudad Ojeda...`
      : 'Buscar Destino (B) en Ciudad Ojeda...';

  const serviceHeaderBadge = isMotoTaxi
    ? '🏍️ IGO Moto Taxi (hasta 10 km)'
    : isCarTaxi
    ? '🚕 IGO Taxi Carro'
    : isFavorOnly
    ? '📦 IGO Favor Express'
    : '🛍️ Delivery Tienda';

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <MapView
        ref={mapRef}
        style={styles.map}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        mapType={Platform.OS === 'android' ? 'none' : 'standard'}
        initialRegion={{
          latitude: initialCoords.latitude,
          longitude: initialCoords.longitude,
          latitudeDelta: 0.012,
          longitudeDelta: 0.012,
        }}
        onRegionChangeComplete={handleRegionChangeComplete}
        showsUserLocation={true}
        showsMyLocationButton={false}
      >
        {Platform.OS === 'android' && (
          <UrlTile
            urlTemplate="https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
            maximumZ={20}
            flipY={false}
            zIndex={-1}
          />
        )}

        {/* PINES DORADOS PARA COMERCIOS */}
        {businesses.map((bus) => {
          const lat = parseFloat(bus.latitude);
          const lng = parseFloat(bus.longitude);
          if (isNaN(lat) || isNaN(lng) || lat === 0 || lng === 0) return null;
          return (
            <Marker
              key={bus.id}
              coordinate={{ latitude: lat, longitude: lng }}
              onPress={() => {
                if (isFavorService) {
                  const pt = { latitude: lat, longitude: lng, address: bus.name };
                  if (activeExplorerField === 'pickup') {
                    setPickupLocation(pt);
                  } else if (activeExplorerField === 'stop' && stops.length > 0) {
                    setStops((prev) => {
                      const next = [...prev];
                      next[Math.min(activeStopIndex, next.length - 1)] = pt;
                      return next;
                    });
                  } else {
                    setDeliveryLocation(pt);
                  }
                  setAddress(bus.name);
                } else {
                  Alert.alert(bus.name, 'Ubicación oficial del comercio.');
                }
              }}
            >
              <View style={styles.businessMarkerWrapper}>
                <View style={styles.businessMarkerBubble}>
                  <Text style={styles.businessMarkerText} numberOfLines={1}>
                    {bus.name}
                  </Text>
                </View>
                <Ionicons name="location" size={28} color="#EDB422" style={styles.businessMarkerPin} />
              </View>
            </Marker>
          );
        })}

        {/* Marcador Origen A */}
        {isValidCoord(pickupLocation) &&
        (activeMode === 'route' || activeExplorerField !== 'pickup') ? (
          <Marker
            coordinate={{ latitude: pickupLocation.latitude, longitude: pickupLocation.longitude }}
            title="Origen (Punto A)"
            description={pickupLocation.address}
            pinColor="#6200EE"
          />
        ) : null}

        {/* Marcadores de Paradas Intermedias (oculta la parada que se está arrastrando activamente) */}
        {isFavorService &&
          stops.map((stop, idx) => {
            const isBeingDragged =
              (activeMode !== 'route' || !!activeEditing) &&
              activeExplorerField === 'stop' &&
              activeStopIndex === idx;
            if (!isValidCoord(stop) || isBeingDragged) return null;
            return (
              <Marker
                key={`stop-marker-${idx}`}
                coordinate={{ latitude: stop.latitude, longitude: stop.longitude }}
                title={`Parada ${idx + 1}`}
                description={stop.address}
                pinColor="#7C3AED"
              />
            );
          })}

        {/* Marcador Destino B */}
        {isValidCoord(deliveryLocation) &&
        (activeMode === 'route' || activeExplorerField !== 'delivery') ? (
          <Marker
            coordinate={{
              latitude: deliveryLocation.latitude,
              longitude: deliveryLocation.longitude,
            }}
            title="Destino (Punto B)"
            description={deliveryLocation.address}
            pinColor="#EDB422"
          />
        ) : null}

        {/* Línea de Ruta activa en vivo (visible tanto al elegir paradas como en resumen) */}
        {polylineCoords.length >= 2 ? (
          <Polyline coordinates={polylineCoords} strokeColor="#6200EE" strokeWidth={5} />
        ) : null}

        {/* Repartidores activos en tiempo real */}
        {activeDrivers.map((driver, idx) => {
          const lat = Number(driver.latitude || driver.lat);
          const lng = Number(driver.longitude || driver.lng);
          if (!lat || !lng || isNaN(lat) || isNaN(lng)) return null;
          return (
            <Marker
              key={driver.socketId || driver.userId || `driver-${idx}`}
              coordinate={{ latitude: lat, longitude: lng }}
              title={driver.name || 'Repartidor Igo'}
              description={driver.vehicle ? `Vehículo: ${driver.vehicle}` : 'Repartidor en línea'}
              pinColor="#10B981"
            />
          );
        })}
      </MapView>

      {/* BUSCADOR DE CALLES / SECTORES EN CIUDAD OJEDA */}
      {(activeMode !== 'route' || activeEditing) ? (
        <View style={styles.searchContainer}>
          <View style={styles.inputWrapper}>
            <Ionicons name="search" size={20} color="#666" style={{ marginRight: 8 }} />
            <TextInput
              style={styles.searchInput}
              placeholderTextColor="#94A3B8"
              value={searchQuery}
              onChangeText={handleSearchTextChange}
              placeholder={searchPlaceholder}
            />
            {searchQuery.length > 0 && !isSearching ? (
              <TouchableOpacity
                onPress={() => {
                  setSearchQuery('');
                  setSearchResults([]);
                }}
              >
                <Ionicons name="close-circle" size={18} color="#94A3B8" />
              </TouchableOpacity>
            ) : null}
            {isSearching ? <ActivityIndicator size="small" color="#EDB422" /> : null}
          </View>
          {searchResults.length > 0 ? (
            <View style={styles.resultsList}>
              <FlatList
                data={searchResults}
                keyExtractor={(item, i) => String(item.place_id || i)}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => (
                  <TouchableOpacity style={styles.resultItem} onPress={() => handleSelectPlace(item)}>
                    <Ionicons name="location-outline" size={18} color="#EDB422" style={{ marginRight: 10 }} />
                    <Text style={styles.resultText} numberOfLines={2}>
                      {item.display_name}
                    </Text>
                  </TouchableOpacity>
                )}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {/* BOTÓN VOLVER */}
      <TouchableOpacity
        style={styles.backFloatingBtn}
        onPress={() => {
          if (activeMode === 'route' && isFavorService) {
            setActiveMode('delivery');
            return;
          }
          if (router.canGoBack()) router.back();
          else router.push('/');
        }}
      >
        <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
      </TouchableOpacity>

      {/* PASTILLA DE SERVICIO */}
      <View style={styles.serviceTopPill}>
        <Text style={styles.serviceTopPillText}>{serviceHeaderBadge}</Text>
      </View>

      {/* BOTÓN FLOTANTE MI UBICACIÓN GPS */}
      <TouchableOpacity
        style={styles.myLocationFloatingBtn}
        onPress={handleUseCurrentLocation}
        disabled={loadingAddress}
      >
        {loadingAddress ? (
          <ActivityIndicator size="small" color="#6200EE" />
        ) : (
          <Ionicons name="locate" size={24} color="#1A1A1A" />
        )}
      </TouchableOpacity>

      {/* PIN CENTRAL FIJO EN EXPLORACIÓN */}
      {(activeMode !== 'route' || activeEditing) ? (
        <View style={styles.markerFixed} pointerEvents="none">
          <View style={styles.pinWrapper}>
            <View
              style={[
                styles.pinBadgeLabel,
                {
                  backgroundColor:
                    activeExplorerField === 'pickup' || activeEditing === 'pickup'
                      ? '#6200EE'
                      : activeExplorerField === 'stop'
                      ? '#7C3AED'
                      : '#EDB422',
                },
              ]}
            >
              <Text
                style={[
                  styles.pinBadgeText,
                  {
                    color:
                      activeExplorerField === 'delivery' && activeEditing !== 'pickup'
                        ? '#0F0330'
                        : '#FFF',
                  },
                ]}
              >
                {activeExplorerField === 'pickup'
                  ? 'Origen (A)'
                  : activeExplorerField === 'stop'
                  ? `Parada ${activeStopIndex + 1}`
                  : 'Destino (B)'}
              </Text>
            </View>
            <Ionicons
              name="location"
              size={44}
              color={
                activeExplorerField === 'pickup' || activeEditing === 'pickup'
                  ? '#6200EE'
                  : activeExplorerField === 'stop'
                  ? '#7C3AED'
                  : '#EDB422'
              }
              style={styles.pinIcon}
            />
            <View style={styles.baseDot} />
          </View>
        </View>
      ) : null}

      {/* ========================================================================
          HOJA DE RESUMEN COMPLETO Y OPCIONES DE SERVICIO (activeMode === 'route')
         ======================================================================== */}
      {activeMode === 'route' && !activeEditing ? (
        <View style={styles.routeSheet}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Text style={styles.routeSheetTitle}>
              {!isFavorService
                ? 'Resumen de tu Pedido'
                : isMotoTaxi
                ? 'Cotización IGO Moto Taxi'
                : isCarTaxi
                ? 'Cotización IGO Taxi'
                : 'Cotización IGO Favor'}
            </Text>
            <TouchableOpacity
              style={styles.recalcSmallBtn}
              onPress={() =>
                executeRouteCalculation(
                  pickupLocation,
                  deliveryLocation || targetCoords,
                  routeQuote?.businessId,
                  stops
                )
              }
              disabled={isCalculatingRoute}
            >
              <Ionicons name="refresh" size={14} color="#6200EE" />
              <Text style={styles.recalcSmallText}>Recalcular</Text>
            </TouchableOpacity>
          </View>

          {isCalculatingRoute && !routeQuote ? (
            <View style={{ alignItems: 'center', paddingVertical: 18 }}>
              <ActivityIndicator size="large" color="#6200EE" />
              <Text style={{ fontSize: 12, color: '#64748B', marginTop: 8 }}>
                Calculando distancia y tarifa en Ciudad Ojeda...
              </Text>
            </View>
          ) : (
            <>
              <View style={styles.routeInfoRow}>
                <View>
                  <Text style={styles.distanceLabel}>
                    Distancia Vial {stops.length > 0 ? `(${stops.length} parada${stops.length > 1 ? 's' : ''})` : ''}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.distanceValue}>
                      {routeQuote?.distance || '0.00 km'}
                    </Text>
                    {isCalculatingRoute ? (
                      <ActivityIndicator size="small" color="#6200EE" />
                    ) : null}
                  </View>
                  {quoteErrorHint ? (
                    <Text style={{ fontSize: 10, color: '#64748B', marginTop: 2 }}>{quoteErrorHint}</Text>
                  ) : null}
                </View>

                {!isFavorService && (
                  <View style={{ alignItems: 'center' }}>
                    <Text style={styles.distanceLabel}>Delivery</Text>
                    <Text style={[styles.distanceValue, { color: '#FF3B30' }]}>
                      $
                      {routeQuote?.totalToPay != null
                        ? Math.max(0, routeQuote.totalToPay - cartSubtotal).toFixed(2)
                        : (routeQuote?.deliveryFee || 0).toFixed(2)}
                    </Text>
                  </View>
                )}

                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.priceLabel}>
                    {!isFavorService ? 'Total Neto a Pagar' : 'Tarifa del Servicio'}
                  </Text>
                  <Text style={styles.priceValue}>
                    $
                    {!isFavorService
                      ? (routeQuote?.totalToPay ?? cartSubtotal + (routeQuote?.deliveryFee || 0)).toFixed(2)
                      : (routeQuote?.deliveryFee || 0).toFixed(2)}
                  </Text>
                  <Text style={{ fontSize: 12, color: '#27AE60', fontWeight: 'bold', marginTop: 2 }}>
                    Bs.{' '}
                    {(
                      (!isFavorService
                        ? routeQuote?.totalToPay ?? cartSubtotal + (routeQuote?.deliveryFee || 0)
                        : routeQuote?.deliveryFee || 0) * bcvRate
                    ).toFixed(2)}
                  </Text>
                  <Text style={{ fontSize: 9, color: '#666', marginTop: 1 }}>
                    Tasa BCV: {bcvRate.toFixed(2)} Bs
                  </Text>
                </View>
              </View>

              {/* SELECTORES Y DETALLES */}
              <View style={{ maxHeight: 280, marginBottom: 12 }}>
                <ScrollView nestedScrollEnabled={true} showsVerticalScrollIndicator={true} keyboardShouldPersistTaps="handled">
                  {/* 1. Selector / Indicador de Vehículo (Corregido: Moto Taxi muestra Moto, nunca Carro) */}
                  <Text style={styles.selectorLabel}>
                    {isTaxiService ? '🚘 Vehículo Asignado' : '🛵 Tipo de Envío'}
                  </Text>
                  <View style={styles.selectorRow}>
                    {isMotoTaxi ? (
                      <View style={[styles.selectorChip, styles.selectorChipActive]}>
                        <Text style={[styles.selectorChipText, styles.selectorChipTextActive]}>
                          🏍️ Moto Taxi (Hasta {maxMotoTaxiKm} km)
                        </Text>
                      </View>
                    ) : isCarTaxi ? (
                      <View style={[styles.selectorChip, styles.selectorChipActive]}>
                        <Text style={[styles.selectorChipText, styles.selectorChipTextActive]}>
                          🚗 Taxi Carro
                        </Text>
                      </View>
                    ) : (
                      (['Moto', 'Carro', 'Pickup'] as const)
                        .filter((type) => !(isFavorOnly && packageSize === 'grande' && type === 'Moto'))
                        .map((type) => (
                          <TouchableOpacity
                            key={type}
                            style={[
                              styles.selectorChip,
                              effectiveShippingType === type && styles.selectorChipActive,
                            ]}
                            onPress={() => setSelectedShippingType(type)}
                          >
                            <Text
                              style={[
                                styles.selectorChipText,
                                effectiveShippingType === type && styles.selectorChipTextActive,
                              ]}
                            >
                              {type === 'Moto' ? '🏍️ Moto' : type === 'Carro' ? '🚗 Carro' : '🛻 Pickup'}
                            </Text>
                          </TouchableOpacity>
                        ))
                    )}
                  </View>

                  {/* Resumen rápido de ruta y botón directo para editar paradas */}
                  {isFavorService && (
                    <View style={styles.compactRouteBox}>
                      <Text style={styles.compactRouteLine} numberOfLines={1}>
                        🟣 <Text style={{ fontWeight: '700' }}>A:</Text> {pickupLocation?.address || 'Origen'}
                      </Text>
                      {stops.map((st, idx) => (
                        <Text key={`sum-stop-${idx}`} style={[styles.compactRouteLine, { color: '#6200EE' }]} numberOfLines={1}>
                          🛑 <Text style={{ fontWeight: '700' }}>Parada {idx + 1}:</Text> {st.address}
                        </Text>
                      ))}
                      <Text style={styles.compactRouteLine} numberOfLines={1}>
                        🟡 <Text style={{ fontWeight: '700' }}>B:</Text> {deliveryLocation?.address || 'Destino'}
                      </Text>
                      <TouchableOpacity
                        style={styles.inlineEditStopsBtn}
                        onPress={() => setActiveMode('delivery')}
                      >
                        <Ionicons name="add-circle-outline" size={15} color="#6200EE" />
                        <Text style={styles.inlineEditStopsText}>
                          Elegir / Ajustar Paradas o Puntos en el Mapa
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {/* CAMPOS DE IGO FAVOR (CON DESCRIPCIÓN OBLIGATORIA) */}
                  {isFavorOnly && (
                    <>
                      <Text style={[styles.selectorLabel, { color: '#6200EE' }]}>
                        📝 Descripción del IGO Favor * (Obligatorio)
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginBottom: 6 }}
                        keyboardShouldPersistTaps="handled"
                      >
                        {FAVOR_TEMPLATES.map((tpl) => (
                          <TouchableOpacity
                            key={tpl}
                            style={styles.templateChip}
                            onPress={() => {
                              if (!favorDescription.trim()) {
                                setFavorDescription(tpl);
                              } else {
                                setFavorDescription((prev) => `${prev.trim()} • ${tpl}`);
                              }
                            }}
                          >
                            <Text style={styles.templateChipText}>{tpl.replace(': ', '')}</Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                      <TextInput
                        style={styles.favorDescriptionInput}
                        placeholder="Ej: Buscar a tal parte un paquete a nombre de..., o indicar qué contiene el paquete"
                        placeholderTextColor="#94A3B8"
                        multiline
                        numberOfLines={2}
                        value={favorDescription}
                        onChangeText={setFavorDescription}
                      />

                      <Text style={styles.selectorLabel}>📦 Tamaño del Paquete</Text>
                      <View style={styles.selectorRow}>
                        {(['pequeño', 'mediano', 'grande'] as const).map((size) => (
                          <TouchableOpacity
                            key={size}
                            style={[styles.selectorChip, packageSize === size && styles.selectorChipActive]}
                            onPress={() => selectPackageSize(size)}
                          >
                            <Text
                              style={[
                                styles.selectorChipText,
                                packageSize === size && styles.selectorChipTextActive,
                              ]}
                            >
                              {size === 'pequeño'
                                ? '📦 Pequeño'
                                : size === 'mediano'
                                ? '📦 Mediano'
                                : '📦 Grande'}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>

                      <Text style={styles.selectorLabel}>💵 Valor Declarado del Paquete ($)</Text>
                      <TextInput
                        style={styles.packageValueInput}
                        placeholder="Ej. 50 (Opcional)"
                        placeholderTextColor="#999"
                        keyboardType="numeric"
                        value={packageValue}
                        onChangeText={(val) => setPackageValue(val.replace(/[^0-9.]/g, ''))}
                      />

                      <TouchableOpacity
                        style={[styles.insuranceContainer, isInsured && styles.insuranceContainerActive]}
                        onPress={() => setIsInsured(!isInsured)}
                        activeOpacity={0.8}
                      >
                        <View style={styles.insuranceLeft}>
                          <Ionicons
                            name={isInsured ? 'shield-checkmark-outline' : 'shield-outline'}
                            size={20}
                            color={isInsured ? '#2E7D32' : '#64748B'}
                            style={{ marginRight: 8 }}
                          />
                          <Text style={[styles.insuranceText, isInsured && styles.insuranceTextActive]}>
                            ¿Desea asegurar el paquete?
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.insuranceSwitch,
                            isInsured ? styles.insuranceSwitchOn : styles.insuranceSwitchOff,
                          ]}
                        >
                          <View
                            style={[
                              styles.insuranceSwitchKnob,
                              isInsured ? styles.insuranceSwitchKnobOn : styles.insuranceSwitchKnobOff,
                            ]}
                          />
                        </View>
                      </TouchableOpacity>
                    </>
                  )}
                </ScrollView>
              </View>

              {/* AVISO Y REDIRECCIÓN A WHATSAPP SI MOTO TAXI SUPERA 10 KM */}
              {isMotoTaxiOverLimit ? (
                <View style={styles.overLimitWarningBox}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                    <Ionicons name="warning" size={18} color="#B45309" style={{ marginRight: 6 }} />
                    <Text style={styles.overLimitWarningTitle}>
                      Recorrido mayor a {maxMotoTaxiKm} km ({currentDistanceKm.toFixed(2)} km)
                    </Text>
                  </View>
                  <Text style={styles.overLimitWarningText}>
                    Moto Taxi directo en la app está habilitado hasta {maxMotoTaxiKm} km. Para carreras de más de{' '}
                    {maxMotoTaxiKm} km solicítalo directamente por nuestro WhatsApp oficial.
                  </Text>
                  <TouchableOpacity
                    style={[styles.whatsappBtn, { backgroundColor: '#25D366', marginTop: 10 }]}
                    onPress={handleOpenMotoTaxiOverLimitWhatsApp}
                  >
                    <Ionicons name="logo-whatsapp" size={20} color="#FFF" style={{ marginRight: 8 }} />
                    <Text style={styles.whatsappBtnText}>
                      Solicitar Moto Taxi (+{maxMotoTaxiKm} km) por WhatsApp
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.whatsappBtn,
                    { backgroundColor: isTaxiService ? '#EDB422' : '#10B981' },
                    { opacity: !routeQuote || isSubmittingOrder ? 0.6 : 1 },
                  ]}
                  disabled={!routeQuote || isSubmittingOrder}
                  onPress={handleProceedCheckoutAction}
                >
                  {isSubmittingOrder ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <>
                      <Ionicons
                        name={
                          isMotoTaxi
                            ? 'bicycle-outline'
                            : isTaxiService
                            ? 'car-sport-outline'
                            : 'card-outline'
                        }
                        size={20}
                        color={isTaxiService ? '#000' : 'white'}
                        style={{ marginRight: 10 }}
                      />
                      <Text style={[styles.whatsappBtnText, isTaxiService && { color: '#000' }]}>
                        {isMotoTaxi
                          ? `Solicitar IGO Moto Taxi ($${(routeQuote?.deliveryFee || 0).toFixed(2)})`
                          : isCarTaxi
                          ? `Solicitar IGO Taxi ($${(routeQuote?.deliveryFee || 0).toFixed(2)})`
                          : isFavorOnly
                          ? `Pagar IGO Favor ($${(routeQuote?.deliveryFee || 0).toFixed(2)})`
                          : `Pagar Pedido ($${(cartSubtotal + (routeQuote?.deliveryFee || 0)).toFixed(2)})`}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              )}

              {!isFavorService ? (
                <View style={styles.editButtonsContainer}>
                  <TouchableOpacity
                    style={[styles.editBtnMini, { flex: 1, marginTop: 10 }]}
                    onPress={() => {
                      setActiveEditing('delivery');
                      setActiveExplorerField('delivery');
                      setSearchQuery('');
                    }}
                  >
                    <Ionicons name="location" size={16} color="#6200EE" style={{ marginRight: 5 }} />
                    <Text style={styles.editBtnText}>Cambiar Destino de Entrega</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {/* ========================================================================
          HOJA DE EXPLORACIÓN EN MAPA CON CÁLCULO EN VIVO Y PARADAS INTUITIVAS
         ======================================================================== */}
      {(activeMode !== 'route' || activeEditing) ? (
        <View style={styles.bottomSheet}>
          {isFavorService ? (
            <ScrollView
              style={{ maxHeight: 370 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* BARRA DE CÁLCULO EN VIVO MIENTRAS ELIGE ORIGEN, PARADAS Y DESTINO */}
              <View style={styles.liveQuoteBanner}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.liveQuoteTopLabel}>
                    {isMotoTaxi
                      ? `🏍️ Moto Taxi (máx. ${maxMotoTaxiKm} km)`
                      : isCarTaxi
                      ? '🚗 Taxi Carro'
                      : `📦 IGO Favor (${effectiveShippingType})`}
                  </Text>
                  {isValidCoord(pickupLocation) && isValidCoord(deliveryLocation) ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                      <Text style={styles.liveQuoteDistanceText}>
                        {routeQuote?.distance || 'Calculando...'}
                        {stops.length > 0 ? ` • ${stops.length} parada${stops.length > 1 ? 's' : ''}` : ''}
                      </Text>
                      {isCalculatingRoute ? (
                        <ActivityIndicator size="small" color="#6200EE" />
                      ) : null}
                    </View>
                  ) : (
                    <Text style={styles.liveQuoteHintText}>
                      {!isValidCoord(pickupLocation)
                        ? 'Mueve el mapa para ubicar tu Origen (A)'
                        : 'Mueve el mapa o busca tu Destino (B) para ver el precio'}
                    </Text>
                  )}
                </View>

                {isValidCoord(pickupLocation) && isValidCoord(deliveryLocation) && routeQuote ? (
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text
                      style={[
                        styles.liveQuotePriceUsd,
                        isMotoTaxiOverLimit && { color: '#D97706', fontSize: 15 },
                      ]}
                    >
                      {isMotoTaxiOverLimit
                        ? `+${maxMotoTaxiKm} km (WhatsApp)`
                        : `$${(routeQuote.deliveryFee || 0).toFixed(2)}`}
                    </Text>
                    {!isMotoTaxiOverLimit && (
                      <Text style={styles.liveQuotePriceBs}>
                        Bs. {((routeQuote.deliveryFee || 0) * bcvRate).toFixed(2)}
                      </Text>
                    )}
                  </View>
                ) : null}
              </View>

              {/* PESTAÑAS ORIGEN (A) Y DESTINO (B) */}
              <View style={styles.tabsContainer}>
                <TouchableOpacity
                  style={[
                    styles.tabButton,
                    activeExplorerField === 'pickup' ? styles.tabActivePickup : null,
                  ]}
                  onPress={() => {
                    setActiveExplorerField('pickup');
                    setSearchQuery('');
                    if (isValidCoord(pickupLocation)) {
                      setAddress(pickupLocation.address);
                      setTargetCoords({
                        latitude: pickupLocation.latitude,
                        longitude: pickupLocation.longitude,
                      });
                      animateCameraSafely(pickupLocation, 0.007);
                    }
                  }}
                >
                  <Text
                    style={[
                      styles.tabText,
                      activeExplorerField === 'pickup' ? styles.tabTextActive : null,
                    ]}
                  >
                    🏢 Origen (A) {isValidCoord(pickupLocation) ? '✓' : ''}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.tabButton,
                    activeExplorerField === 'delivery' ? styles.tabActiveDelivery : null,
                  ]}
                  onPress={() => {
                    setActiveExplorerField('delivery');
                    setSearchQuery('');
                    if (isValidCoord(deliveryLocation)) {
                      setAddress(deliveryLocation.address);
                      setTargetCoords({
                        latitude: deliveryLocation.latitude,
                        longitude: deliveryLocation.longitude,
                      });
                      animateCameraSafely(deliveryLocation, 0.007);
                    }
                  }}
                >
                  <Text
                    style={[
                      styles.tabText,
                      activeExplorerField === 'delivery' ? styles.tabTextActiveDelivery : null,
                    ]}
                  >
                    📍 Destino (B) {isValidCoord(deliveryLocation) ? '✓' : ''}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* PARADAS INTERMEDIAS INTUITIVAS (SIN PERDER EL CÁLCULO) */}
              <View style={{ marginBottom: 10 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '800', color: '#475569' }}>
                    🛑 Paradas intermedias ({stops.length}/3)
                  </Text>
                  {stops.length < 3 && (
                    <TouchableOpacity
                      style={styles.addStopChipBtn}
                      onPress={() => {
                        const baseCoord = targetCoords || initialCoords;
                        const newIndex = stops.length;
                        const newStop = {
                          latitude: baseCoord.latitude,
                          longitude: baseCoord.longitude,
                          address:
                            address && !address.includes('Mueve el mapa')
                              ? address
                              : `Parada ${newIndex + 1} (mueve el mapa)`,
                        };
                        setStops((prev) => [...prev, newStop]);
                        setActiveStopIndex(newIndex);
                        setActiveExplorerField('stop');
                        setSearchQuery('');
                      }}
                    >
                      <Ionicons name="add-circle" size={15} color="#6200EE" />
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#6200EE' }}>
                        + Elegir parada
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {stops.length > 0 && (
                  <View style={{ gap: 6 }}>
                    {stops.map((st, idx) => {
                      const isEditingThisStop =
                        activeExplorerField === 'stop' && activeStopIndex === idx;
                      return (
                        <View
                          key={`stop-row-${idx}`}
                          style={[
                            styles.stopItemRow,
                            isEditingThisStop && styles.stopItemRowActive,
                          ]}
                        >
                          <TouchableOpacity
                            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}
                            onPress={() => {
                              setActiveStopIndex(idx);
                              setActiveExplorerField('stop');
                              setSearchQuery('');
                              setAddress(st.address || `Parada ${idx + 1}`);
                              setTargetCoords({ latitude: st.latitude, longitude: st.longitude });
                              animateCameraSafely(st, 0.007);
                            }}
                          >
                            <View style={styles.stopIndexBadge}>
                              <Text style={{ color: '#FFF', fontSize: 10, fontWeight: '800' }}>
                                P{idx + 1}
                              </Text>
                            </View>
                            <Text
                              style={{ flex: 1, fontSize: 12, color: '#1E293B', fontWeight: '600' }}
                              numberOfLines={1}
                            >
                              {st.address || `Ubicación Parada ${idx + 1}`}
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            onPress={() => {
                              setStops((prev) => prev.filter((_, i) => i !== idx));
                              if (activeExplorerField === 'stop') {
                                setActiveExplorerField('delivery');
                              }
                            }}
                            style={{ paddingLeft: 8, paddingVertical: 2 }}
                          >
                            <Ionicons name="close-circle" size={18} color="#EF4444" />
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>

              {/* DIRECCIÓN ACTIVA EN EL PIN */}
              <View style={styles.activeAddressBar}>
                <Ionicons
                  name="pin"
                  size={16}
                  color={activeExplorerField === 'delivery' ? '#D97706' : '#6200EE'}
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.activeAddressBarText} numberOfLines={1}>
                  {activeExplorerField === 'pickup'
                    ? pickupLocation?.address || address
                    : activeExplorerField === 'stop'
                    ? stops[activeStopIndex]?.address || address
                    : deliveryLocation?.address || address}
                </Text>
                {!isValidCoord(deliveryLocation) && activeExplorerField === 'delivery' && targetCoords ? (
                  <TouchableOpacity
                    style={styles.quickPinHereBtn}
                    onPress={async () => {
                      const lbl = await reverseGeocodeLabel(targetCoords.latitude, targetCoords.longitude);
                      setDeliveryLocation({ ...targetCoords, address: lbl });
                      setAddress(lbl);
                    }}
                  >
                    <Text style={styles.quickPinHereText}>Fijar aquí</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              {/* DESCRIPCIÓN RÁPIDA EN IGO FAVOR DESDE LA PRIMERA PANTALLA */}
              {isFavorOnly && (
                <View style={{ marginBottom: 10 }}>
                  <Text style={[styles.selectorLabel, { color: '#6200EE', marginBottom: 4 }]}>
                    📝 ¿Qué es el paquete o qué debemos buscar? *
                  </Text>
                  <TextInput
                    style={[styles.favorDescriptionInput, { marginBottom: 0, minHeight: 46 }]}
                    placeholder="Ej: Buscar en tal parte un pedido, o decir qué es el paquete..."
                    placeholderTextColor="#94A3B8"
                    value={favorDescription}
                    onChangeText={setFavorDescription}
                  />
                </View>
              )}

              {/* SI MOTO TAXI > 10 KM MOSTRAR ALERTA Y BOTÓN WHATSAPP DIRECTO */}
              {isMotoTaxiOverLimit ? (
                <View style={styles.overLimitWarningBox}>
                  <Text style={styles.overLimitWarningTitle}>
                    ⚠️ Más de {maxMotoTaxiKm} km ({currentDistanceKm.toFixed(2)} km)
                  </Text>
                  <Text style={styles.overLimitWarningText}>
                    Moto Taxi en app aplica hasta {maxMotoTaxiKm} km. Para distancias mayores te atendemos por WhatsApp:
                  </Text>
                  <TouchableOpacity
                    style={[styles.whatsappBtn, { backgroundColor: '#25D366', marginTop: 8, height: 46 }]}
                    onPress={handleOpenMotoTaxiOverLimitWhatsApp}
                  >
                    <Ionicons name="logo-whatsapp" size={19} color="#FFF" style={{ marginRight: 8 }} />
                    <Text style={styles.whatsappBtnText}>
                      Solicitar Moto Taxi (+{maxMotoTaxiKm} km) por WhatsApp
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor:
                        isValidCoord(pickupLocation) && isValidCoord(deliveryLocation)
                          ? isTaxiService
                            ? '#EDB422'
                            : '#6200EE'
                          : '#CBD5E1',
                    },
                  ]}
                  onPress={async () => {
                    let orig = pickupLocation;
                    let dest = deliveryLocation;

                    if (!isValidCoord(orig) && targetCoords && activeExplorerField === 'pickup') {
                      const lbl = await reverseGeocodeLabel(targetCoords.latitude, targetCoords.longitude);
                      orig = { ...targetCoords, address: lbl };
                      setPickupLocation(orig);
                    }
                    if (!isValidCoord(dest) && targetCoords && activeExplorerField === 'delivery') {
                      const lbl = await reverseGeocodeLabel(targetCoords.latitude, targetCoords.longitude);
                      dest = { ...targetCoords, address: lbl };
                      setDeliveryLocation(dest);
                    }

                    if (!isValidCoord(orig)) {
                      setActiveExplorerField('pickup');
                      Alert.alert('Falta el Origen (A)', 'Selecciona el punto de recogida.');
                      return;
                    }
                    if (!isValidCoord(dest)) {
                      setActiveExplorerField('delivery');
                      Alert.alert('Falta el Destino (B)', 'Mueve el mapa o busca en el buscador tu destino.');
                      return;
                    }

                    await executeRouteCalculation(orig, dest, undefined, stops);
                    setActiveMode('route');
                    setActiveEditing(null);
                  }}
                >
                  <Text
                    style={[
                      styles.actionBtnText,
                      {
                        color:
                          isValidCoord(pickupLocation) && isValidCoord(deliveryLocation)
                            ? isTaxiService
                              ? '#0F0330'
                              : '#FFF'
                            : '#475569',
                      },
                    ]}
                  >
                    {isValidCoord(pickupLocation) && isValidCoord(deliveryLocation) && routeQuote
                      ? isMotoTaxi
                        ? `🏍️ Continuar Moto Taxi • $${(routeQuote.deliveryFee || 0).toFixed(2)}`
                        : isCarTaxi
                        ? `🚕 Continuar IGO Taxi • $${(routeQuote.deliveryFee || 0).toFixed(2)}`
                        : `⚡ Revisar y Pagar IGO Favor • $${(routeQuote.deliveryFee || 0).toFixed(2)}`
                      : '📍 Fijar Destino (B) y Calcular Tarifa'}
                  </Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          ) : (
            <>
              <View style={{ marginBottom: 12, alignItems: 'center' }}>
                <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1A1A1A' }}>
                  Confirma tu dirección en Ciudad Ojeda
                </Text>
                <Text style={{ fontSize: 13, color: '#666' }}>
                  Arrastra el mapa o usa tu GPS para fijar el punto exacto
                </Text>
              </View>

              <TouchableOpacity
                style={styles.currentLocationCta}
                onPress={handleUseCurrentLocation}
                disabled={loadingAddress}
              >
                <Ionicons name="locate" size={18} color="#6528FF" style={{ marginRight: 6 }} />
                <Text style={styles.currentLocationCtaText}>
                  {loadingAddress ? 'Buscando GPS...' : '📍 Usar mi ubicación actual (GPS)'}
                </Text>
              </TouchableOpacity>

              <Text style={styles.addressLabel} numberOfLines={2}>
                {address}
              </Text>

              {!activeEditing && (
                <View style={styles.saveAddressContainer}>
                  <Ionicons name="bookmark-outline" size={18} color="#666" style={{ marginRight: 8 }} />
                  <TextInput
                    placeholder="Ej: Casa, Trabajo, Local (Opcional)"
                    placeholderTextColor="#999"
                    style={styles.saveAddressInput}
                    value={addressLabelInput}
                    onChangeText={setAddressLabelInput}
                  />
                </View>
              )}

              {activeEditing ? (
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#FFDB58' }]}
                  onPress={() => handleConfirmSelection(false)}
                  disabled={loadingAddress}
                >
                  <Text style={styles.actionBtnText}>Confirmar Nuevo Destino y Recalcular</Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.actionButtonsRow}>
                  <TouchableOpacity
                    style={[styles.actionBtn, { flex: 0.48, backgroundColor: '#F1F5F9' }]}
                    onPress={() => handleConfirmSelection(false)}
                    disabled={loadingAddress}
                  >
                    <Text style={[styles.actionBtnText, { color: '#334155' }]}>Solo usar hoy</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, { flex: 0.48, backgroundColor: '#FFDB58' }]}
                    onPress={() => handleConfirmSelection(true)}
                    disabled={loadingAddress}
                  >
                    <Text style={styles.actionBtnText}>Guardar y Usar</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}
        </View>
      ) : null}

      {/* Modal de Pago Móvil para Tiendas e IGO Favor */}
      {!isTaxiService && (
        <StorePaymentModal
          visible={showStorePaymentModal}
          onClose={() => setShowStorePaymentModal(false)}
          onOrderFinished={handleOrderSuccessFinished}
          business={isFavorService ? null : businesses.find((b) => b.id === currentBusinessId)}
          totalAmountUsd={
            isFavorService
              ? routeQuote?.deliveryFee || 0
              : cartSubtotal + (routeQuote?.deliveryFee || 0)
          }
          totalAmountBs={
            (isFavorService
              ? routeQuote?.deliveryFee || 0
              : cartSubtotal + (routeQuote?.deliveryFee || 0)) * bcvRate
          }
          bcvRate={bcvRate}
          onSubmitOrder={handleSubmitStoreOrder}
        />
      )}

      {/* Modal de Confirmación para IGO Moto Taxi e IGO Taxi Carro */}
      <Modal
        visible={showTaxiModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowTaxiModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {taxiSuccessData ? (
              <View style={{ alignItems: 'center', padding: 20 }}>
                <Ionicons name="checkmark-circle" size={64} color="#10B981" />
                <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#1A1A1A', marginTop: 10 }}>
                  {isMotoTaxi ? '¡Moto Taxi Solicitado!' : '¡Taxi Solicitado!'}
                </Text>
                <Text style={{ fontSize: 14, color: '#64748B', textAlign: 'center', marginTop: 8 }}>
                  Carrera #{String(taxiSuccessData.orderId || taxiSuccessData.orderNumber || '').padStart(4, '0')}{' '}
                  registrada con éxito.
                </Text>
                <Text
                  style={{
                    fontSize: 14,
                    color: '#334155',
                    fontWeight: '600',
                    textAlign: 'center',
                    marginTop: 12,
                  }}
                >
                  {isMotoTaxi
                    ? '🏍️ Pago directo al motorizado al finalizar tu viaje.'
                    : '🚕 Pago directo al conductor al finalizar tu viaje.'}
                </Text>

                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#EDB422', marginTop: 25, width: '100%' }]}
                  onPress={handleOrderSuccessFinished}
                >
                  <Text style={[styles.actionBtnText, { color: '#000' }]}>Entendido / Volver al Inicio</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ padding: 20 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 15,
                  }}
                >
                  <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#1A1A1A' }}>
                    {isMotoTaxi ? '🏍️ Confirmar IGO Moto Taxi' : '🚕 Confirmar IGO Taxi'}
                  </Text>
                  <TouchableOpacity onPress={() => setShowTaxiModal(false)}>
                    <Ionicons name="close" size={24} color="#64748B" />
                  </TouchableOpacity>
                </View>

                <View
                  style={{
                    backgroundColor: '#FFF8E1',
                    padding: 14,
                    borderRadius: 12,
                    marginBottom: 15,
                    borderWidth: 1,
                    borderColor: '#EDB422',
                  }}
                >
                  <Text style={{ fontSize: 13, color: '#B45309', fontWeight: 'bold', marginBottom: 4 }}>
                    💵 MODALIDAD DE PAGO ({isMotoTaxi ? 'VEHÍCULO: MOTO' : 'VEHÍCULO: CARRO'}):
                  </Text>
                  <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A1A1A' }}>
                    {isMotoTaxi ? 'Pago directo al motorizado' : 'Pago directo al conductor'}
                  </Text>
                  <Text style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                    Pagas en efectivo o pago móvil directamente al llegar a tu destino.
                  </Text>
                </View>

                <View style={{ backgroundColor: '#F8FAFC', padding: 14, borderRadius: 12, marginBottom: 15 }}>
                  <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 4 }}>
                    📍 <Text style={{ fontWeight: 'bold' }}>Origen:</Text> {pickupLocation?.address || 'Punto A'}
                  </Text>
                  {stops.map((st, idx) => (
                    <Text key={`taxi-stop-${idx}`} style={{ fontSize: 12, color: '#6200EE', marginBottom: 4 }}>
                      🛑 <Text style={{ fontWeight: 'bold' }}>Parada {idx + 1}:</Text> {st.address}
                    </Text>
                  ))}
                  <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 6 }}>
                    🏁 <Text style={{ fontWeight: 'bold' }}>Destino:</Text> {deliveryLocation?.address || 'Punto B'}
                  </Text>
                  <Text style={{ fontSize: 12, color: '#475569', fontWeight: '600', marginBottom: 6 }}>
                    📏 Distancia: {routeQuote?.distance || '0.00 km'}
                  </Text>
                  <View style={{ height: 1, backgroundColor: '#E2E8F0', marginVertical: 6 }} />
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 14, color: '#334155', fontWeight: 'bold' }}>Tarifa estimada:</Text>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={{ fontSize: 18, fontWeight: 'bold', color: '#10B981' }}>
                        ${parseFloat(routeQuote?.deliveryFee || 0).toFixed(2)}
                      </Text>
                      <Text style={{ fontSize: 12, color: '#64748B' }}>
                        Bs. {((routeQuote?.deliveryFee || 0) * bcvRate).toFixed(2)} (BCV: {bcvRate.toFixed(2)})
                      </Text>
                    </View>
                  </View>
                </View>

                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#EDB422', width: '100%' }]}
                  disabled={isSubmittingOrder}
                  onPress={handleSubmitTaxiOrder}
                >
                  {isSubmittingOrder ? (
                    <ActivityIndicator color="#000" />
                  ) : (
                    <Text style={[styles.actionBtnText, { color: '#000', fontSize: 16 }]}>
                      {isMotoTaxi ? '🏍️ Confirmar y Pedir Moto Taxi' : '🚖 Confirmar y Pedir Taxi'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

export default MapScreen;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFF' },
  map: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  searchContainer: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 112 : 92,
    left: 15,
    right: 15,
    zIndex: 10,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'white',
    paddingHorizontal: 14,
    height: 48,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    elevation: 6,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#1A1A1A', fontWeight: '500' },
  resultsList: {
    backgroundColor: 'white',
    borderRadius: 12,
    marginTop: 5,
    maxHeight: 190,
    elevation: 6,
    overflow: 'hidden',
  },
  resultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  resultText: { flex: 1, fontSize: 13, color: '#334155' },
  backFloatingBtn: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 54 : 34,
    left: 15,
    backgroundColor: 'white',
    width: 46,
    height: 46,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    elevation: 6,
    zIndex: 20,
  },
  serviceTopPill: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 60 : 40,
    alignSelf: 'center',
    backgroundColor: 'rgba(15, 3, 48, 0.9)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    zIndex: 18,
  },
  serviceTopPillText: {
    color: '#FFDB58',
    fontSize: 12,
    fontWeight: '800',
  },
  myLocationFloatingBtn: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 54 : 34,
    right: 15,
    backgroundColor: 'white',
    width: 46,
    height: 46,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.15,
    elevation: 6,
    zIndex: 20,
  },
  markerFixed: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pinWrapper: { alignItems: 'center', justifyContent: 'center', marginBottom: 62 },
  pinBadgeLabel: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
    marginBottom: 2,
  },
  pinBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  pinIcon: { shadowColor: '#000', shadowRadius: 4, shadowOpacity: 0.25 },
  baseDot: {
    width: 6,
    height: 4,
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderRadius: 3,
    marginTop: -2,
  },
  bottomSheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'white',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    paddingBottom: Platform.OS === 'ios' ? 32 : 24,
    elevation: 15,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 10,
  },
  routeSheet: {
    position: 'absolute',
    bottom: 14,
    left: 14,
    right: 14,
    backgroundColor: 'white',
    borderRadius: 24,
    padding: 18,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 12,
  },
  routeSheetTitle: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  recalcSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F3E8FF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  recalcSmallText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6200EE',
  },
  routeInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
    paddingBottom: 10,
  },
  distanceLabel: { fontSize: 12, color: '#64748B' },
  distanceValue: { fontSize: 17, fontWeight: 'bold', color: '#1A1A1A' },
  priceLabel: { fontSize: 12, color: '#64748B' },
  priceValue: { fontSize: 21, fontWeight: 'bold', color: '#27AE60' },
  editButtonsContainer: { flexDirection: 'row', justifyContent: 'space-between' },
  editBtnMini: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    height: 40,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  editBtnText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  whatsappBtn: {
    backgroundColor: '#25D366',
    height: 50,
    borderRadius: 14,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  whatsappBtnText: { color: 'white', fontSize: 14, fontWeight: 'bold' },
  addressLabel: {
    fontSize: 14,
    color: '#1A1A1A',
    fontWeight: '600',
    marginBottom: 12,
    textAlign: 'center',
  },
  actionBtn: {
    backgroundColor: '#FFDB58',
    height: 48,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionBtnText: { fontSize: 14, fontWeight: '800', color: '#1A1A1A' },
  tabsContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
    backgroundColor: '#F1F5F9',
    padding: 4,
    borderRadius: 12,
  },
  tabButton: { flex: 0.49, paddingVertical: 9, alignItems: 'center', borderRadius: 10 },
  tabActivePickup: { backgroundColor: '#6200EE' },
  tabActiveDelivery: { backgroundColor: '#EDB422' },
  tabText: { fontSize: 12, fontWeight: '700', color: '#64748B' },
  tabTextActive: { color: '#FFF' },
  tabTextActiveDelivery: { color: '#0F0330', fontWeight: '800' },
  liveQuoteBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  liveQuoteTopLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#6200EE',
    textTransform: 'uppercase',
  },
  liveQuoteDistanceText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  liveQuoteHintText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  liveQuotePriceUsd: {
    fontSize: 19,
    fontWeight: '900',
    color: '#10B981',
  },
  liveQuotePriceBs: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  addStopChipBtn: {
    backgroundColor: '#F3E8FF',
    borderWidth: 1,
    borderColor: '#6200EE',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stopItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  stopItemRowActive: {
    backgroundColor: '#F3E8FF',
    borderColor: '#6200EE',
  },
  stopIndexBadge: {
    backgroundColor: '#6200EE',
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  activeAddressBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  activeAddressBarText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#1E293B',
  },
  quickPinHereBtn: {
    backgroundColor: '#EDB422',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    marginLeft: 6,
  },
  quickPinHereText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F0330',
  },
  compactRouteBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
    gap: 3,
  },
  compactRouteLine: {
    fontSize: 12,
    color: '#334155',
  },
  inlineEditStopsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  inlineEditStopsText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6200EE',
  },
  templateChip: {
    backgroundColor: '#F3E8FF',
    borderWidth: 1,
    borderColor: '#D8B4FE',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginRight: 6,
  },
  templateChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6200EE',
  },
  favorDescriptionInput: {
    minHeight: 56,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#1A1A1A',
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: '#C4B5FD',
    textAlignVertical: 'top',
  },
  overLimitWarningBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 14,
    padding: 12,
  },
  overLimitWarningTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
  },
  overLimitWarningText: {
    fontSize: 12,
    color: '#78350F',
    lineHeight: 17,
    marginTop: 2,
  },
  saveAddressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 14,
  },
  saveAddressInput: { flex: 1, fontSize: 14, color: '#1A1A1A' },
  actionButtonsRow: { flexDirection: 'row', justifyContent: 'space-between' },
  businessMarkerWrapper: { alignItems: 'center', justifyContent: 'center' },
  businessMarkerBubble: {
    backgroundColor: 'white',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#EDB422',
    marginBottom: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 1.5,
    elevation: 2,
  },
  businessMarkerText: { fontSize: 9, fontWeight: 'bold', color: '#1A1A1A' },
  businessMarkerPin: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 3,
  },
  currentLocationCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F3E8FF',
    borderWidth: 1.5,
    borderColor: '#6528FF',
    paddingVertical: 10,
    borderRadius: 12,
    marginBottom: 10,
  },
  currentLocationCtaText: {
    color: '#6528FF',
    fontWeight: 'bold',
    fontSize: 14,
  },
  selectorLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    textTransform: 'uppercase',
    marginBottom: 6,
    marginTop: 4,
  },
  selectorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  selectorChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  selectorChipActive: {
    backgroundColor: '#FFF8E1',
    borderColor: '#EDB422',
  },
  selectorChipText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  selectorChipTextActive: {
    color: '#B45309',
    fontWeight: '800',
  },
  packageValueInput: {
    height: 40,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#1A1A1A',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  insuranceContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  insuranceContainerActive: {
    backgroundColor: '#E8F5E9',
    borderColor: '#4CAF50',
  },
  insuranceLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  insuranceText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  insuranceTextActive: {
    color: '#2E7D32',
    fontWeight: '700',
  },
  insuranceSwitch: {
    width: 42,
    height: 24,
    borderRadius: 12,
    padding: 2,
    justifyContent: 'center',
  },
  insuranceSwitchOn: {
    backgroundColor: '#4CAF50',
  },
  insuranceSwitchOff: {
    backgroundColor: '#CBD5E1',
  },
  insuranceSwitchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  insuranceSwitchKnobOn: {
    alignSelf: 'flex-end',
  },
  insuranceSwitchKnobOff: {
    alignSelf: 'flex-start',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
    elevation: 8,
  },
});
