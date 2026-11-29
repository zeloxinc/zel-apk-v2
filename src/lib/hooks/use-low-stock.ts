import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { db } from "@/lib/sqlite/db";
import { canManageProducts, getActiveStaff } from "@/lib/sqlite/session";

// Used for the progress bar on the low-stock screen.
// Whether an item is "low" is decided per variant by variant_min_stock_level.
const DEFAULT_THRESHOLD = 5;

export interface LowStockItem {
  variant_id: string;
  variant_name: string;
  variant_sku: string | null;
  variant_current_stock: number;
  variant_min_stock_level: number;
  variant_selling_price: number;
  variant_unit_measure: string;
  parent_product_name: string;
}

export function useLowStockItems() {
  const [items, setItems] = useState<LowStockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const loadedOnce = useRef(false);

  const load = useCallback(async () => {
    if (!loadedOnce.current) setLoading(true);
    try {
      const staff = await getActiveStaff();
      if (!staff) {
        setItems([]);
        return;
      }

      const rows = await db.selectAll<LowStockItem>(
        `SELECT v.variant_id, v.variant_name, v.variant_sku, v.variant_current_stock,
                COALESCE(v.variant_min_stock_level, ?) AS variant_min_stock_level,
                v.variant_selling_price,
                COALESCE(v.variant_unit_measure, '') AS variant_unit_measure,
                p.product_type_name AS parent_product_name
           FROM product_variants v
           JOIN product_types p ON p.product_type_id = v.variant_product_type_id
          WHERE v.variant_shop_id = ?
            AND v.variant_is_active = 1
            AND p.product_type_is_active = 1
            AND v.variant_current_stock <= COALESCE(v.variant_min_stock_level, ?)
          ORDER BY v.variant_current_stock ASC, v.variant_name COLLATE NOCASE ASC`,
        [DEFAULT_THRESHOLD, staff.staff_shop_id, DEFAULT_THRESHOLD]
      );
      setItems(rows);
    } catch (error) {
      console.error("Failed to load low stock items:", error);
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * Adds `quantityToAdd` units (a restock). Saved as a stock adjustment, so it
   * combines correctly with sales made on other phones when it uploads.
   */
  const updateStock = useCallback(
    async (variantId: string, quantityToAdd: number) => {
      const qty = Math.trunc(quantityToAdd);
      if (!Number.isFinite(qty) || qty <= 0) return;

      try {
        const staff = await getActiveStaff();
        if (!staff || !canManageProducts(staff.role)) {
          console.warn("Restock blocked: not allowed for this role.");
          return;
        }

        await db.transaction(async (tx) => {
          const updated = await tx.runAsync(
            `UPDATE product_variants
                SET variant_current_stock = variant_current_stock + ?
              WHERE variant_id = ? AND variant_shop_id = ?`,
            [qty, variantId, staff.staff_shop_id]
          );
          if (updated.changes === 0) return;

          await tx.runAsync(
            `INSERT INTO stock_adjustments (
               adjustment_id, adjustment_shop_id, adjustment_variant_id, adjustment_delta,
               adjustment_reason, adjustment_staff_id, adjustment_created_at, synced
             ) VALUES (?, ?, ?, ?, 'restock', ?, ?, 0)`,
            [randomUUID(), staff.staff_shop_id, variantId, qty, staff.staff_id, new Date().toISOString()]
          );
        });

        await load();
      } catch (error) {
        console.error("Failed to update stock:", error);
      }
    },
    [load]
  );

  return { items, loading, updateStock, threshold: DEFAULT_THRESHOLD, reload: load };
}

export function useLowStockMetrics(items: LowStockItem[]) {
  return useMemo(() => {
    const outOfStockCount = items.filter((i) => i.variant_current_stock === 0).length;
    return {
      outOfStockCount,
      lowStockCount: items.length - outOfStockCount,
      totalAlerts: items.length,
    };
  }, [items]);
}