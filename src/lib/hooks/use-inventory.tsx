import { useCallback, useEffect, useRef, useState } from "react";
import { db, LocalVariant } from "@/lib/sqlite/db";
import { getActiveShopId } from "@/lib/sqlite/session";
import type { InventoryVariantInput } from "@/lib/hooks/saveProductWithVariants";

export type { InventoryVariantInput };
export interface InventoryVariant extends LocalVariant {}

export interface ProductWithVariants {
  product_id: string;
  product_name: string;
  variants: LocalVariant[];
  totalStock: number;
}

export interface TopSellingProduct {
  product_id: string;
  product_name: string;
  sold: number;
}

/**
 * Catalogue of the ACTIVE shop. Soft-deleted products and variants are hidden.
 * Pass a shopId, or leave it out to use the shop of the signed-in staff member.
 */
export function useInventory(shopIdParam?: string) {
  const [catalog, setCatalog] = useState<ProductWithVariants[]>([]);
  const [topSelling, setTopSelling] = useState<TopSellingProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const loadedOnce = useRef(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      // Only show the skeleton on the very first load, not on every reload.
      if (!loadedOnce.current) setLoading(true);

      try {
        const shopId = shopIdParam || (await getActiveShopId());
        if (!shopId) {
          if (!cancelled) {
            setCatalog([]);
            setTopSelling([]);
          }
          return;
        }

        const products = await db.selectAll<{ product_id: string; product_name: string }>(
          `SELECT product_type_id AS product_id, product_type_name AS product_name
             FROM product_types
            WHERE product_type_shop_id = ? AND product_type_is_active = 1
            ORDER BY product_type_name COLLATE NOCASE ASC`,
          [shopId]
        );

        const variants = await db.selectAll<LocalVariant>(
          `SELECT * FROM product_variants
            WHERE variant_shop_id = ? AND variant_is_active = 1
            ORDER BY variant_name COLLATE NOCASE ASC`,
          [shopId]
        );

        const byProduct = new Map<string, LocalVariant[]>();
        for (const v of variants) {
          const list = byProduct.get(v.variant_product_type_id);
          if (list) list.push(v);
          else byProduct.set(v.variant_product_type_id, [v]);
        }

        const grouped: ProductWithVariants[] = products.map((p) => {
          const list = byProduct.get(p.product_id) ?? [];
          return {
            product_id: p.product_id,
            product_name: p.product_name,
            variants: list,
            totalStock: list.reduce((sum, v) => sum + (v.variant_current_stock || 0), 0),
          };
        });

        const top = await db.selectAll<TopSellingProduct>(
          `SELECT p.product_type_id AS product_id,
                  p.product_type_name AS product_name,
                  COALESCE(SUM(si.sale_item_quantity), 0) AS sold
             FROM sale_items si
             JOIN product_variants v ON si.sale_item_variant_id = v.variant_id
             JOIN product_types p ON v.variant_product_type_id = p.product_type_id
            WHERE v.variant_shop_id = ? AND p.product_type_is_active = 1
            GROUP BY p.product_type_id, p.product_type_name
            ORDER BY sold DESC
            LIMIT 5`,
          [shopId]
        );

        if (!cancelled) {
          setCatalog(grouped);
          setTopSelling(top);
        }
      } catch (error) {
        console.error("Failed to load inventory from SQLite:", error);
      } finally {
        if (!cancelled) {
          loadedOnce.current = true;
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey, shopIdParam]);

  const reload = useCallback(() => setRefreshKey((k) => k + 1), []);

  return { catalog, loading, topSelling, reload };
}

// NOTE: saveProductToOfflineDb was removed. It duplicated saveProductWithVariants
// (which now handles soft delete and stock adjustments). Import that one instead.