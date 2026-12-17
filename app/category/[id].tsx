import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  Image,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';

import { useFavoritesStore } from '@/presentation/store/useFavoriteStore';
import { useBusinesses } from '@/presentation/hooks/useBusiness';
import { Business } from '@/core/entities/bussines.entity';
import { useCartStore } from '@/presentation/store/useCartStore';
import { useThemeStore } from '@/presentation/store/useThemeStore';
import {
  isBusinessOpenNow,
  getBusinessStatusText,
} from '@/presentation/utils/businessSchedule';

const normalizeText = (val?: string) =>
  (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

const CATEGORY_SYNONYM_GROUPS: string[][] = [
  [
    'restaurante',
    'restaurantes',
    'comida',
    'comidas',
    'comida rapida',
    'hamburguesa',
    'hamburguesas',
    'pizza',
    'pizzeria',
    'sushi',
    'pollo',
    'arepera',
    'arepas',
    'empanadas',
    'cafe',
    'cafeteria',
    'parrilla',
    'asados',
    'gastronomia',
  ],
  ['supermercado', 'supermercados', 'mercado', 'bodega', 'viveres', 'abasto', 'minimarket'],
  ['farmacia', 'farmacias', 'salud', 'medicina', 'drogueria'],
  ['licoreria', 'licorerias', 'licores', 'bebidas', 'bodegon'],
  ['panaderia', 'panaderias', 'reposteria', 'pasteleria', 'dulces'],
  ['ferreteria', 'ferreterias', 'herramientas'],
  ['mascotas', 'veterinaria', 'petshop'],
];

const NON_FOOD_KEYWORDS = [
  'farmacia',
  'drogueria',
  'ferreteria',
  'licoreria',
  'veterinaria',
  'repuesto',
  'autolavado',
];

const matchesCategory = (
  business: Business,
  targetCategoryId?: string,
  targetCategoryName?: string
): boolean => {
  if (business.isActive === false) return false;

  const bizCatId = business.categoryId || business.category?.id;
  if (targetCategoryId && bizCatId && bizCatId === targetCategoryId) {
    return true;
  }

  const normTarget = normalizeText(
    targetCategoryName || (targetCategoryId || '').replace(/^cat-/, '')
  );
  const normBizCat = normalizeText(business.category?.name);
  const normBizName = normalizeText(business.name);
  const normBizDesc = normalizeText(business.description);

  if (!normTarget) return true;

  if (normBizCat && (normBizCat === normTarget || normBizCat.includes(normTarget) || normTarget.includes(normBizCat))) {
    return true;
  }

  const matchingGroup = CATEGORY_SYNONYM_GROUPS.find((group) =>
    group.some((kw) => normTarget === kw || normTarget.includes(kw))
  );

  if (matchingGroup) {
    if (normBizCat && matchingGroup.some((kw) => normBizCat.includes(kw))) {
      return true;
    }

    // Si es Restaurantes y un comercio de comida fue creado sin categoría UUID asignada, incluirlo salvo que sea explícitamente otra rama
    const isRestaurantGroup = matchingGroup.includes('restaurantes');
    if (isRestaurantGroup && !normBizCat) {
      const looksNonFood = NON_FOOD_KEYWORDS.some(
        (kw) => normBizName.includes(kw) || normBizDesc.includes(kw)
      );
      if (!looksNonFood) {
        return true;
      }
    }
  }

  return false;
};

export default function CategoryScreen() {
  const router = useRouter();
  const { colors, isDark } = useThemeStore();
  const totalItems = useCartStore((state) =>
    state.items.reduce((total, item) => total + item.quantity, 0)
  );

  const { id, name } = useLocalSearchParams();
  const categoryId = Array.isArray(id) ? id[0] : id;
  const categoryName = Array.isArray(name) ? name[0] : name;

  const { data: businesses, isLoading, refetch, isRefetching } = useBusinesses();
  const favorites = useFavoritesStore((state) => state.favorites);
  const toggleFavorite = useFavoritesStore((state) => state.toggleFavorite);

  const [searchText, setSearchText] = useState('');
  const [onlyOpenFilter, setOnlyOpenFilter] = useState(false);

  // Todos los comercios pertenecientes a esta categoría (ordenados: Abiertos primero, Oficiales primero)
  const categoryBusinesses = useMemo(() => {
    if (!businesses) return [];

    return businesses
      .filter((b) => matchesCategory(b, categoryId, categoryName))
      .sort((a, b) => {
        const aOpen = isBusinessOpenNow(a) ? 1 : 0;
        const bOpen = isBusinessOpenNow(b) ? 1 : 0;
        if (aOpen !== bOpen) return bOpen - aOpen;

        if (a.isOfficialStore && !b.isOfficialStore) return -1;
        if (!a.isOfficialStore && b.isOfficialStore) return 1;
        return 0;
      });
  }, [businesses, categoryId, categoryName]);

  const openCount = useMemo(
    () => categoryBusinesses.filter((b) => isBusinessOpenNow(b)).length,
    [categoryBusinesses]
  );
  const closedCount = categoryBusinesses.length - openCount;

  const filteredBusinesses = useMemo(() => {
    let list = categoryBusinesses;
    if (onlyOpenFilter) {
      list = list.filter((b) => isBusinessOpenNow(b));
    }
    if (searchText.trim()) {
      const q = normalizeText(searchText);
      list = list.filter((b) => normalizeText(b.name).includes(q));
    }
    return list;
  }, [categoryBusinesses, onlyOpenFilter, searchText]);

  const StoreCard = ({ item, isFav }: { item: Business; isFav: boolean }) => {
    const imageSource =
      item.images && item.images.length > 0
        ? { uri: item.images[0].url }
        : require('../../assets/images/adaptive-icon.png');

    const isStoreOpen = isBusinessOpenNow(item);
    const statusLabel = getBusinessStatusText(item);

    return (
      <TouchableOpacity
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: isStoreOpen ? colors.cardBorder : '#F59E0B',
            borderWidth: 1,
            opacity: isStoreOpen ? 1 : 0.9,
          },
        ]}
        activeOpacity={0.9}
        onPress={() => router.push({ pathname: '/business/[id]', params: { id: item.id } })}
      >
        <View style={styles.cardImageWrapper}>
          <Image source={imageSource} style={styles.cardImage} resizeMode="cover" />
          {!isStoreOpen && (
            <View style={styles.closedImageOverlay}>
              <View style={styles.closedPillBadge}>
                <Ionicons name="lock-closed" size={11} color="#FFDB58" />
                <Text style={styles.closedPillText}>CERRADO</Text>
              </View>
            </View>
          )}
        </View>

        <TouchableOpacity
          style={styles.favButton}
          onPress={(e) => {
            e.stopPropagation();
            toggleFavorite(item.id);
          }}
        >
          <Ionicons
            name={isFav ? 'star' : 'star-outline'}
            size={20}
            color={isFav ? '#EDB422' : colors.textMuted}
          />
        </TouchableOpacity>

        <View style={styles.cardInfo}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 24 }}>
            <Text style={[styles.cardTitle, { color: colors.text }]} numberOfLines={1}>
              {item.name}
            </Text>
            {item.isOfficialStore && (
              <Ionicons name="checkmark-circle" size={15} color="#10B981" />
            )}
          </View>

          {/* Estado Abierto / Cerrado con Horario Real */}
          <View style={styles.scheduleRow}>
            <Ionicons
              name={isStoreOpen ? 'checkmark-circle' : 'lock-closed'}
              size={13}
              color={isStoreOpen ? '#10B981' : '#D97706'}
            />
            <Text
              style={[
                styles.scheduleText,
                { color: isStoreOpen ? '#10B981' : '#D97706' },
              ]}
              numberOfLines={1}
            >
              {statusLabel}
            </Text>
          </View>

          <View style={styles.cardMeta}>
            <Ionicons name="star" size={12} color="#FFD700" />
            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
              {item.rating ? Number(item.rating).toFixed(1) : 'Nuevo'}
              {item.reviewsCount && item.reviewsCount > 0 ? ` (${item.reviewsCount})` : ''}
              {item.freeDeliveryAbove && Number(item.freeDeliveryAbove) > 0
                ? ` • Envío Gratis > $${item.freeDeliveryAbove}`
                : ' • Envío IGO'}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  if (isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color="#FFDB58" />
      </View>
    );
  }

  return (
    <View style={[styles.mainContainer, { backgroundColor: colors.background }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {/* Header con Título de la Categoría */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[
            styles.iconBtn,
            { backgroundColor: colors.card, borderColor: colors.cardBorder, borderWidth: 1 },
          ]}
        >
          <Ionicons name="chevron-back-outline" size={24} color={colors.text} />
        </TouchableOpacity>

        <Text style={[styles.headerTitle, { color: colors.text }]}>
          {categoryName || 'Restaurantes'}
        </Text>

        <TouchableOpacity
          style={[
            styles.iconBtn,
            { backgroundColor: colors.card, borderColor: colors.cardBorder, borderWidth: 1 },
          ]}
          onPress={() => router.push('/cart/cart')}
        >
          <Ionicons name="cart-outline" size={24} color={colors.text} />
          {totalItems > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{totalItems > 99 ? '99+' : totalItems}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* BUSCADOR */}
      <View
        style={[
          styles.searchContainer,
          { backgroundColor: colors.card, borderColor: colors.cardBorder, borderWidth: 1 },
        ]}
      >
        <Ionicons name="search" size={20} color={colors.textMuted} style={{ marginRight: 10 }} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          placeholder={`Buscar en ${categoryName || 'Restaurantes'}...`}
          placeholderTextColor={colors.textMuted}
          value={searchText}
          onChangeText={setSearchText}
        />
        {searchText.length > 0 && (
          <TouchableOpacity onPress={() => setSearchText('')}>
            <Ionicons name="close-circle" size={20} color={colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      {/* AVISO INMEDIATO AL ENTRAR EN RESTAURANTES / CATEGORÍA CUANDO HAY TIENDAS CERRADAS */}
      {categoryBusinesses.length > 0 && closedCount > 0 && (
        <View
          style={[
            styles.closedCategoryBanner,
            {
              backgroundColor:
                openCount === 0
                  ? isDark
                    ? 'rgba(245, 158, 11, 0.18)'
                    : '#FFFBEB'
                  : isDark
                  ? 'rgba(16, 185, 129, 0.12)'
                  : '#F8FAFC',
              borderColor: openCount === 0 ? '#F59E0B' : colors.cardBorder,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
            <View
              style={[
                styles.closedBannerIconBox,
                { backgroundColor: openCount === 0 ? '#FEF3C7' : '#DCFCE7' },
              ]}
            >
              <Ionicons
                name={openCount === 0 ? 'lock-closed' : 'time'}
                size={18}
                color={openCount === 0 ? '#D97706' : '#059669'}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.closedBannerTitle,
                  { color: openCount === 0 ? (isDark ? '#FCD34D' : '#92400E') : colors.text },
                ]}
              >
                {openCount === 0
                  ? `Locales de ${categoryName || 'Restaurantes'} cerrados en este momento`
                  : `${openCount} ${openCount === 1 ? 'local abierto' : 'locales abiertos'} • ${closedCount} ${
                      closedCount === 1 ? 'cerrado' : 'cerrados'
                    }`}
              </Text>
              <Text
                style={[
                  styles.closedBannerSubtitle,
                  {
                    color:
                      openCount === 0
                        ? isDark
                          ? '#FDE68A'
                          : '#B45309'
                        : colors.textMuted,
                  },
                ]}
              >
                {openCount === 0
                  ? 'Todos los comercios de esta sección están fuera de su horario de atención. Puedes revisar sus menús y horarios de apertura abajo.'
                  : 'Los comercios abiertos aparecen primero. Los locales cerrados indican su horario de atención.'}
              </Text>

              {openCount > 0 && (
                <View style={styles.filterChipsRow}>
                  <TouchableOpacity
                    style={[
                      styles.filterChip,
                      !onlyOpenFilter && styles.filterChipActive,
                    ]}
                    onPress={() => setOnlyOpenFilter(false)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        !onlyOpenFilter && styles.filterChipTextActive,
                      ]}
                    >
                      Todos ({categoryBusinesses.length})
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.filterChip,
                      onlyOpenFilter && styles.filterChipActiveGreen,
                    ]}
                    onPress={() => setOnlyOpenFilter(true)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        onlyOpenFilter && styles.filterChipTextActiveGreen,
                      ]}
                    >
                      🟢 Solo Abiertos ({openCount})
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>
        </View>
      )}

      {/* LISTA DE RESULTADOS */}
      <FlatList
        data={filteredBusinesses}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        onRefresh={refetch}
        refreshing={isRefetching}
        contentContainerStyle={{ paddingBottom: 40, paddingHorizontal: 20 }}
        renderItem={({ item }) => (
          <View style={{ marginBottom: 15 }}>
            <StoreCard item={item} isFav={favorites.includes(item.id)} />
          </View>
        )}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="storefront-outline" size={50} color={colors.textMuted} />
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              {onlyOpenFilter
                ? `No hay locales abiertos ahora mismo en ${categoryName || 'esta categoría'}.`
                : `No encontramos locales en ${categoryName || 'esta categoría'} por el momento.`}
            </Text>
            {onlyOpenFilter ? (
              <TouchableOpacity
                style={styles.clearFilterBtn}
                onPress={() => setOnlyOpenFilter(false)}
              >
                <Text style={styles.clearFilterBtnText}>Ver también locales cerrados</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={styles.clearFilterBtn} onPress={() => refetch()}>
                <Text style={styles.clearFilterBtnText}>Actualizar lista</Text>
              </TouchableOpacity>
            )}
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  mainContainer: { flex: 1, backgroundColor: '#F2F4F7' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 50,
    paddingHorizontal: 20,
    marginBottom: 14,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#1a1a1a',
    textTransform: 'capitalize',
  },
  iconBtn: {
    backgroundColor: 'white',
    padding: 10,
    borderRadius: 25,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    elevation: 3,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'white',
    paddingHorizontal: 15,
    height: 48,
    marginHorizontal: 20,
    marginBottom: 12,
    borderRadius: 15,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 3,
  },
  searchInput: { flex: 1, fontSize: 15, color: '#333' },
  closedCategoryBanner: {
    marginHorizontal: 20,
    marginBottom: 14,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.2,
  },
  closedBannerIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 2,
  },
  closedBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  closedBannerSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  filterChipsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: '#E2E8F0',
  },
  filterChipActive: {
    backgroundColor: '#0F0330',
  },
  filterChipActiveGreen: {
    backgroundColor: '#10B981',
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  filterChipTextActive: {
    color: '#FFDB58',
  },
  filterChipTextActiveGreen: {
    color: '#FFFFFF',
  },
  card: {
    backgroundColor: 'white',
    borderRadius: 16,
    flexDirection: 'row',
    padding: 10,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardImageWrapper: {
    width: 90,
    height: 90,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  cardImage: { width: '100%', height: '100%', backgroundColor: '#eee' },
  closedImageOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(15, 3, 48, 0.56)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closedPillBadge: {
    backgroundColor: '#0F0330',
    borderWidth: 1,
    borderColor: '#FFDB58',
    borderRadius: 12,
    paddingHorizontal: 7,
    paddingVertical: 3,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  closedPillText: {
    color: '#FFDB58',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  cardInfo: { flex: 1, marginLeft: 14, justifyContent: 'center' },
  cardTitle: { fontSize: 16, fontWeight: 'bold', color: '#333' },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    marginBottom: 4,
  },
  scheduleText: {
    fontSize: 11,
    fontWeight: '700',
    flex: 1,
  },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { fontSize: 12, color: '#666', fontWeight: '500' },
  favButton: { position: 'absolute', top: 10, right: 10, padding: 5, zIndex: 10 },
  emptyContainer: { alignItems: 'center', marginTop: 50, paddingHorizontal: 20 },
  emptyText: { textAlign: 'center', marginTop: 10, color: '#888', fontSize: 15 },
  clearFilterBtn: {
    marginTop: 14,
    backgroundColor: '#FFDB58',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
  },
  clearFilterBtnText: {
    color: '#0F0330',
    fontWeight: '800',
    fontSize: 13,
  },
  badge: {
    position: 'absolute',
    top: -6,
    right: -6,
    backgroundColor: '#FF3B30',
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: '#FFF',
  },
  badgeText: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: 'bold',
  },
});
