import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Category } from "@entities/category.entity";
import { CategoryService } from "@/infrastructure/services/category.service";
import { useBusinesses } from "@/presentation/hooks/useBusiness";

const DEFAULT_CATEGORIES: Category[] = [
  { id: 'cat-restaurantes', name: 'Restaurantes' },
  { id: 'cat-supermercado', name: 'Supermercado' },
  { id: 'cat-farmacia', name: 'Farmacia' },
  { id: 'cat-licoreria', name: 'Licorería' },
];

const normalizeText = (val?: string) =>
  (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

export const useCategories = () => {
  const { data: businesses } = useBusinesses();

  const { data: fetchedCategories, isLoading } = useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: async () => {
      const list = await CategoryService.getCategories();
      if (!Array.isArray(list) || list.length === 0) {
        throw new Error('EMPTY_CATEGORIES');
      }
      return list;
    },
    staleTime: 60000,
    retry: 2,
    retryDelay: 2500,
  });

  const categories = useMemo(() => {
    const mergedMap = new Map<string, Category>();

    if (Array.isArray(fetchedCategories) && fetchedCategories.length > 0) {
      for (const cat of fetchedCategories) {
        if (cat?.id && cat?.name) {
          mergedMap.set(cat.id, cat);
        }
      }
    }

    // Extraer también categorías reales presentes en los comercios cargados
    if (Array.isArray(businesses)) {
      for (const biz of businesses) {
        if (biz?.category?.id && biz?.category?.name && !mergedMap.has(biz.category.id)) {
          mergedMap.set(biz.category.id, {
            id: biz.category.id,
            name: biz.category.name,
          });
        }
      }
    }

    // Si aún no hay categorías del servidor, usar las base por defecto
    if (mergedMap.size === 0) {
      return DEFAULT_CATEGORIES;
    }

    const list = Array.from(mergedMap.values());

    // Garantizar que "Restaurantes" siempre exista y aparezca de primero
    const existingRestIdx = list.findIndex((c) => {
      const n = normalizeText(c.name);
      return n === 'restaurantes' || n === 'restaurante';
    });

    if (existingRestIdx >= 0) {
      const restCat = { ...list[existingRestIdx], name: 'Restaurantes' };
      const others = list.filter((_, idx) => idx !== existingRestIdx);
      return [restCat, ...others];
    }

    const foodFallbackIdx = list.findIndex((c) => {
      const n = normalizeText(c.name);
      return n === 'comida' || n === 'comidas' || n === 'comida rapida';
    });

    if (foodFallbackIdx >= 0) {
      const restAlias: Category = {
        id: list[foodFallbackIdx].id,
        name: 'Restaurantes',
      };
      const others = list.filter((_, idx) => idx !== foodFallbackIdx);
      return [restAlias, ...others];
    }

    return [{ id: 'cat-restaurantes', name: 'Restaurantes' }, ...list];
  }, [fetchedCategories, businesses]);

  return {
    categories,
    isLoading: isLoading && categories.length === 0,
  };
};
