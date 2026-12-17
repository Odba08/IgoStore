import React, { useState, useMemo } from 'react';
import { 
  View, Text, TextInput, TouchableOpacity, StyleSheet, 
  ScrollView, ActivityIndicator, FlatList, Image 
} from 'react-native';
import { useRouter } from "expo-router";
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';

// ✅ CORRECCIÓN 1: Usar Alias (@) y nombres corregidos
import { useBusinesses } from '@/presentation/hooks/useBusiness'; 

import { useFavoritesStore } from '@/presentation/store/useFavoriteStore';
import { useCartStore } from '@/presentation/store/useCartStore';
import { Business } from '@/core/entities/bussines.entity';
import { BusinessCardSkeleton } from '@/presentation/components/shared/Skeleton';
import { useThemeStore } from '@/presentation/store/useThemeStore';
import {
  isBusinessOpenNow,
  getBusinessStatusText,
} from '@/presentation/utils/businessSchedule';

export default function Productos() {
  const router = useRouter();
  const { colors, isDark } = useThemeStore();
  const totalItems = useCartStore(state => state.items.reduce((total, item) => total + item.quantity, 0));
  // 1. DATA
  const { data: businesses, isLoading } = useBusinesses();
  
  // 2. STORE GLOBAL (Favoritos)
  const favorites = useFavoritesStore(state => state.favorites);
  const toggleFavorite = useFavoritesStore(state => state.toggleFavorite);

  // 3. ESTADO LOCAL (Buscador)
  const [searchText, setSearchText] = useState('');

  // 4. FILTRADO (Buscador, Abiertas primero y Tienda Oficial al principio)
  const filteredBusinesses = useMemo(() => {
    if (!businesses) return [];
    let list = businesses.filter(b => b.isActive !== false);
    if (searchText) {
      list = list.filter(b => 
        b.name.toLowerCase().includes(searchText.toLowerCase())
      );
    }
    return list.sort((a, b) => {
      const aOpen = isBusinessOpenNow(a) ? 1 : 0;
      const bOpen = isBusinessOpenNow(b) ? 1 : 0;
      if (aOpen !== bOpen) return bOpen - aOpen;
      if (a.isOfficialStore && !b.isOfficialStore) return -1;
      if (!a.isOfficialStore && b.isOfficialStore) return 1;
      return 0;
    });
  }, [businesses, searchText]);

  const openStoresCount = useMemo(
    () => filteredBusinesses.filter((b) => isBusinessOpenNow(b)).length,
    [filteredBusinesses]
  );
  const closedStoresCount = filteredBusinesses.length - openStoresCount;

  // 5. FILTRADO (Favoritos)
  const favoriteBusinesses = useMemo(() => {
    if (!businesses) return [];
    return businesses.filter(b => favorites.includes(b.id));
  }, [businesses, favorites]);


  // --- SUB-COMPONENTES ---

  const StoreCard = ({ item, isFav }: { item: Business, isFav: boolean }) => {
    // Aseguramos que haya imagen, sino ponemos placeholder
    const imageSource = item.images.length > 0 
      ? { uri: item.images[0].url } 
      : require('../../../../assets/images/adaptive-icon.png');
    const isStoreOpen = isBusinessOpenNow(item);
    const statusLabel = getBusinessStatusText(item);

    return (
      <TouchableOpacity 
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: isStoreOpen ? colors.cardBorder : '#F59E0B',
            borderWidth: !isStoreOpen || isDark ? 1 : 0,
            opacity: isStoreOpen ? 1 : 0.9,
          },
        ]} 
        activeOpacity={0.9}
        onPress={() => router.push({ pathname: "/business/[id]", params: { id: item.id }})}
      >
        <View style={{ width: 80, height: 80, borderRadius: 12, overflow: 'hidden', position: 'relative' }}>
          <Image source={imageSource} style={[styles.cardImage, { backgroundColor: isDark ? '#231254' : '#eee' }]} resizeMode="cover" />
          {!isStoreOpen && (
            <View style={{ ...StyleSheet.absoluteFill, backgroundColor: 'rgba(15, 3, 48, 0.56)', justifyContent: 'center', alignItems: 'center' }}>
              <View style={{ backgroundColor: '#0F0330', borderWidth: 1, borderColor: '#FFDB58', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Ionicons name="lock-closed" size={10} color="#FFDB58" />
                <Text style={{ color: '#FFDB58', fontSize: 8, fontWeight: '800' }}>CERRADO</Text>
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
            name={isFav ? "star" : "star-outline"} 
            size={22} 
            color={isFav ? "#EDB422" : (isDark ? "#FFF" : "black")} 
          />
        </TouchableOpacity>

        <View style={styles.cardInfo}>
           <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', paddingRight: 24 }}>
             <Text style={[styles.cardTitle, { color: colors.text, marginBottom: 0 }]} numberOfLines={1}>{item.name}</Text>
             {item.isOfficialStore && (
               <View style={{ backgroundColor: '#FFF8E1', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: '#EDB422' }}>
                 <Text style={{ fontSize: 10, fontWeight: '800', color: '#B45309' }}>OFICIAL IGO</Text>
               </View>
             )}
           </View>
           <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginVertical: 3 }}>
             <Ionicons
               name={isStoreOpen ? 'checkmark-circle' : 'lock-closed'}
               size={12}
               color={isStoreOpen ? '#10B981' : '#D97706'}
             />
             <Text
               style={{ fontSize: 11, fontWeight: '700', color: isStoreOpen ? '#10B981' : '#D97706', flex: 1 }}
               numberOfLines={1}
             >
               {statusLabel}
             </Text>
           </View>
           <View style={styles.cardMeta}>
              <Ionicons name="star" size={14} color="#FFD700" />
              <Text style={[styles.metaText, { color: colors.textMuted }]}>
                {item.rating ? Number(item.rating).toFixed(1) : 'Nuevo'}
                {item.reviewsCount ? ` (${item.reviewsCount})` : ''}
                {item.freeDeliveryAbove ? ` • Envío Gratis > $${item.freeDeliveryAbove}` : ''}
              </Text>
           </View>
        </View>
      </TouchableOpacity>
    );
  };

  const FavCard = ({ item }: { item: Business }) => {
    const imageSource = item.images.length > 0 
      ? { uri: item.images[0].url } 
      : require('../../../../assets/images/adaptive-icon.png');

    return (
      <TouchableOpacity 
        style={styles.favCard}
        onPress={() => router.push({ pathname: "/business/[id]", params: { id: item.id }})}
      >
        <Image source={imageSource} style={styles.favImage} />
        <View style={styles.favOverlay} />
        
        <Text style={styles.favTitle} numberOfLines={1}>{item.name}</Text>
        
        <View style={styles.removeFavButton}>
            <TouchableOpacity onPress={() => toggleFavorite(item.id)}>
                <Ionicons name="star" size={18} color="#EDB422" />
            </TouchableOpacity>
        </View>
      </TouchableOpacity>
    );
  };

  if (isLoading) {
    return (
      <View style={[styles.mainContainer, { backgroundColor: colors.background }]}>
        <StatusBar style={isDark ? "light" : "dark"} />
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={[styles.iconBtn, { backgroundColor: colors.card, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
            <Ionicons name="chevron-back-outline" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={{ fontSize: 18, fontWeight: 'bold', color: colors.text, flex: 1, textAlign: 'center' }}>
            Tiendas
          </Text>
          <View style={{ width: 44 }} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <BusinessCardSkeleton />
          <BusinessCardSkeleton />
          <BusinessCardSkeleton />
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={[styles.mainContainer, { backgroundColor: colors.background }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      
      {/* HEADER SIMPLE */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={[styles.iconBtn, { backgroundColor: colors.card, borderWidth: isDark ? 1 : 0, borderColor: colors.cardBorder }]}>
           <Ionicons name='chevron-back-outline' size={24} color={colors.text} />
        </TouchableOpacity>

        <Text style={{ fontSize: 18, fontWeight: 'bold', color: colors.text, flex: 1, textAlign: 'center' }}>
          Tiendas
        </Text>

        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 140 }} showsVerticalScrollIndicator={false}>
        
        {/* BUSCADOR */}
        <View style={[styles.searchContainer, { backgroundColor: colors.card, borderColor: colors.cardBorder, borderWidth: 1 }]}>
            <Ionicons name="search" size={20} color={colors.textMuted} style={{marginRight: 10}} />
            <TextInput
                style={[styles.searchInput, { color: colors.text }]}
                placeholder='Buscar tiendas...'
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

        {/* AVISO GENERAL DE TIENDAS CERRADAS */}
        {filteredBusinesses.length > 0 && closedStoresCount > 0 && (
          <View
            style={{
              marginHorizontal: 20,
              marginBottom: 16,
              padding: 12,
              borderRadius: 14,
              backgroundColor: openStoresCount === 0 ? (isDark ? 'rgba(245, 158, 11, 0.18)' : '#FFFBEB') : (isDark ? 'rgba(16, 185, 129, 0.12)' : '#F8FAFC'),
              borderWidth: 1,
              borderColor: openStoresCount === 0 ? '#F59E0B' : colors.cardBorder,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Ionicons
              name={openStoresCount === 0 ? 'lock-closed' : 'time'}
              size={20}
              color={openStoresCount === 0 ? '#D97706' : '#10B981'}
            />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13, fontWeight: '800', color: openStoresCount === 0 ? (isDark ? '#FCD34D' : '#92400E') : colors.text }}>
                {openStoresCount === 0
                  ? 'Tiendas cerradas en este momento'
                  : `${openStoresCount} ${openStoresCount === 1 ? 'tienda abierta' : 'tiendas abiertas'} • ${closedStoresCount} ${closedStoresCount === 1 ? 'cerrada' : 'cerradas'}`}
              </Text>
              <Text style={{ fontSize: 12, color: openStoresCount === 0 ? (isDark ? '#FDE68A' : '#B45309') : colors.textMuted, marginTop: 2 }}>
                {openStoresCount === 0
                  ? 'Los comercios se encuentran fuera de horario de atención. Puedes explorar sus catálogos.'
                  : 'Las tiendas abiertas aparecen primero en la lista.'}
              </Text>
            </View>
          </View>
        )}

        {/* SECCIÓN FAVORITOS (Horizontal) */}
        {favoriteBusinesses.length > 0 && (
            <View style={styles.sectionContainer}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                    <Ionicons name="star" size={18} color="#FFC93C" style={{ marginRight: 6 }} />
                    <Text style={[styles.sectionTitle, { marginBottom: 0, color: colors.text }]}>Tus Favoritos</Text>
                </View>
                <FlatList 
                    horizontal
                    data={favoriteBusinesses}
                    keyExtractor={item => item.id}
                    showsHorizontalScrollIndicator={false}
                    renderItem={({ item }) => <FavCard item={item} />}
                    contentContainerStyle={{ paddingHorizontal: 20 }}
                />
            </View>
        )}

        {/* LISTA PRINCIPAL (Vertical) */}
        <View style={styles.sectionContainer}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
                {searchText ? `Resultados para "${searchText}"` : 'Todas las Tiendas'}
            </Text>
            
            {filteredBusinesses.length === 0 ? (
                <Text style={[styles.emptyText, { color: colors.textMuted }]}>No encontramos tiendas con ese nombre.</Text>
            ) : (
                filteredBusinesses.map((item) => (
                    <View key={item.id} style={{ marginHorizontal: 20, marginBottom: 15 }}>
                        <StoreCard 
                            item={item} 
                            isFav={favorites.includes(item.id)} 
                        />
                    </View>
                ))
            )}
        </View>

      </ScrollView>

      {/* FLOATING CART BUTTON */}
      {totalItems > 0 && (
        <TouchableOpacity 
          style={styles.floatingCartButton} 
          onPress={() => router.push('/cart/cart')}
        >
          <Ionicons name="cart" size={20} color="#000" style={{ marginRight: 8 }} />
          <Text style={styles.floatingCartText}>Sigue con tu compra ({totalItems})</Text>
          <Ionicons name="arrow-forward" size={16} color="#000" style={{ marginLeft: 8 }} />
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  mainContainer: { flex: 1, backgroundColor: '#F2F4F7' }, 
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    marginTop: 50, paddingHorizontal: 20, marginBottom: 10,
  },
  iconBtn: {
    backgroundColor: 'white', padding: 10, borderRadius: 25,
    shadowColor: '#000', shadowOpacity: 0.1, elevation: 3
  },
  searchContainer: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: "white",
    paddingHorizontal: 15, height: 50,
    marginHorizontal: 20, marginTop: 10, marginBottom: 20,
    borderRadius: 15,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05, shadowRadius: 5, elevation: 3
  },
  searchInput: { flex: 1, fontSize: 16, color: '#333' },
  sectionContainer: { marginBottom: 20 },
  sectionTitle: { fontSize: 20, fontWeight: "800", marginLeft: 20, marginBottom: 15, color: '#1a1a1a' },
  emptyText: { textAlign: 'center', marginTop: 20, color: '#888', fontStyle: 'italic' },
  card: {
    backgroundColor: 'white', borderRadius: 16,
    flexDirection: 'row', padding: 10, alignItems: 'center',
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05, shadowRadius: 8, elevation: 2
  },
  cardImage: { width: 80, height: 80, borderRadius: 12, backgroundColor: '#eee' },
  cardInfo: { flex: 1, marginLeft: 15 },
  cardTitle: { fontSize: 16, fontWeight: 'bold', color: '#333', marginBottom: 5 },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { fontSize: 12, color: '#666' },
  favButton: { position: 'absolute', top: 10, right: 10, padding: 5, zIndex: 10 },
  favCard: {
    width: 140, height: 180, marginRight: 15,
    borderRadius: 20, overflow: 'hidden', position: 'relative',
    backgroundColor: 'black'
  },
  favImage: { width: '100%', height: '100%', opacity: 0.7 },
  favOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.3)' },
  favTitle: {
    position: 'absolute', bottom: 15, left: 10, right: 10,
    color: 'white', fontWeight: 'bold', fontSize: 16, 
    textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4
  },
  removeFavButton: {
    position: 'absolute', top: 10, right: 10,
    backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 20, padding: 6
  },

  // --- FLOATING CART BUTTON ---
  floatingCartButton: {
    position: 'absolute',
    bottom: 30,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFDB58',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 25,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 5,
    elevation: 6,
    zIndex: 99
  },
  floatingCartText: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#000'
  }
});