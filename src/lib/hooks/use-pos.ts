import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { db, getDatabase } from "@/lib/sqlite/db";
import { getActiveStaff } from "@/lib/sqlite/session";
import { executeUplinkOnly } from "@/lib/sqlite/sync";

const LOW_STOCK_THRESHOLD = 5;
const UNCATEGORIZED = "Other";

export interface Variant {
  variant_id: string;
  variant_product_type_id: string;
  variant_shop_id: string;
  variant_name: string;
  variant_sku: string;
  variant_current_stock: number;
  variant_min_stock_level: number | null;
  variant_selling_price: number;
  variant_unit_measure: string;
  product_name: string;
  category_name: string | null;
  sold_count: number;
}

export interface CartItem {
  variant: Variant;
  productName: string;
  quantity: number;
}

export interface CompletedSale {
  total: number;
}

/** Errors with a message that is safe and useful to show to the cashier. */
class SaleError extends Error {}

export function usePos() {
  const [variants, setVariants] = useState<Variant[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [paymentMethod, setPaymentMethod] = useState("1");
  const [completedSale, setCompletedSale] = useState<CompletedSale | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [saleError, setSaleError] = useState<string | null>(null);
  const savingRef = useRef(false); // blocks double taps before React re-renders

  const loadVariants = useCallback(async () => {
    try {
      const staff = await getActiveStaff();
      if (!staff) {
        setVariants([]);
        return;
      }

      // Real products of the active shop only, best sellers first.
      const rows = await db.selectAll<Variant>(
        `SELECT v.variant_id, v.variant_product_type_id, v.variant_shop_id, v.variant_name,
                COALESCE(v.variant_sku, '') AS variant_sku,
                v.variant_current_stock, v.variant_min_stock_level,
                v.variant_selling_price, COALESCE(v.variant_unit_measure, '') AS variant_unit_measure,
                p.product_type_name AS product_name,
                c.category_name AS category_name,
                COALESCE(f.sold, 0) AS sold_count
           FROM product_variants v
           JOIN product_types p ON p.product_type_id = v.variant_product_type_id
           LEFT JOIN categories c ON c.category_id = p.product_type_category_id
           LEFT JOIN (
             SELECT sale_item_variant_id AS vid, SUM(sale_item_quantity) AS sold
               FROM sale_items GROUP BY sale_item_variant_id
           ) f ON f.vid = v.variant_id
          WHERE v.variant_shop_id = ?
            AND v.variant_is_active = 1
            AND p.product_type_is_active = 1
          ORDER BY sold_count DESC, v.variant_name COLLATE NOCASE ASC`,
        [staff.staff_shop_id]
      );
      setVariants(rows);
    } catch (err) {
      console.error("Failed to fetch variants from SQLite:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVariants();
  }, [loadVariants]);

  // Categories come from the shop's real data
  const categories = useMemo(() => {
    const names = new Set<string>();
    let hasUncategorized = false;
    for (const v of variants) {
      if (v.category_name) names.add(v.category_name);
      else hasUncategorized = true;
    }
    const sorted = Array.from(names).sort((a, b) => a.localeCompare(b));
    return ["All", ...sorted, ...(hasUncategorized && sorted.length > 0 ? [UNCATEGORIZED] : [])];
  }, [variants]);

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    if (val.trim() !== "") setSelectedCategory("All");
  };

  const handleCategorySelect = (category: string) => {
    setSelectedCategory(category);
    setSearchQuery("");
  };

  const cartQuantitiesMap = useMemo(() => {
    const map = new Map<string, number>();
    cart.forEach((item) => map.set(item.variant.variant_id, item.quantity));
    return map;
  }, [cart]);

  // Already sorted by sales frequency by the query
  const filteredAndSortedVariants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return variants.filter((v) => {
      if (selectedCategory !== "All") {
        return selectedCategory === UNCATEGORIZED
          ? !v.category_name
          : v.category_name === selectedCategory;
      }
      if (q) {
        return (
          v.product_name.toLowerCase().includes(q) ||
          v.variant_name.toLowerCase().includes(q) ||
          v.variant_sku.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [variants, selectedCategory, searchQuery]);

  const addToCart = (variant: Variant) => {
    if (variant.variant_current_stock <= 0) return;

    setCart((prev) => {
      const idx = prev.findIndex((i) => i.variant.variant_id === variant.variant_id);

      if (idx > -1) {
        const currentQty = prev[idx].quantity;
        if (currentQty >= variant.variant_current_stock) return prev;
        const updated = [...prev];
        updated[idx] = { ...updated[idx], quantity: currentQty + 1 };
        return updated;
      }

      return [...prev, { variant, productName: variant.product_name, quantity: 1 }];
    });
  };

  const updateQuantity = (variantId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.variant.variant_id !== variantId) return item;
          const nextQty = item.quantity + delta;
          if (nextQty > item.variant.variant_current_stock) return item;
          return { ...item, quantity: nextQty };
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const cartTotalItems = cart.reduce((acc, i) => acc + i.quantity, 0);
  const cartSubtotal = cart.reduce(
    (acc, i) => acc + i.variant.variant_selling_price * i.quantity,
    0
  );

  /** Returns true when the sale was saved. Never throws; the reason is in `saleError`. */
  const completeSale = async (): Promise<boolean> => {
    if (savingRef.current || cart.length === 0) return false;

    savingRef.current = true;
    setIsSaving(true);
    setSaleError(null);

    const items = cart; // snapshot: the cart state may change while we save
    const total = items.reduce((acc, i) => acc + i.variant.variant_selling_price * i.quantity, 0);

    try {
      const staff = await getActiveStaff();
      if (!staff) throw new SaleError("Your session has expired. Please log in again.");

      const receiptId = randomUUID();
      const createdAt = new Date().toISOString();

      await db.transaction(async (tx) => {
        // 1. Re-check stock against the database (the screen's copy can be stale)
        for (const item of items) {
          const row = await tx.getFirstAsync<{
            variant_current_stock: number;
            variant_is_active: number;
          }>(
            `SELECT variant_current_stock, variant_is_active
               FROM product_variants WHERE variant_id = ? AND variant_shop_id = ?`,
            [item.variant.variant_id, staff.staff_shop_id]
          );

          if (!row || row.variant_is_active === 0) {
            throw new SaleError(`${item.variant.variant_name} is no longer available.`);
          }
          if (row.variant_current_stock < item.quantity) {
            throw new SaleError(
              `Only ${row.variant_current_stock} left of ${item.variant.variant_name}.`
            );
          }
        }

        // 2. Receipt (waiting to be uploaded)
        await tx.runAsync(
          `INSERT INTO sale_receipts (
             receipt_id, receipt_shop_id, receipt_staff_id, receipt_total_amount,
             receipt_payment_method_id, receipt_created_at, synced
           ) VALUES (?, ?, ?, ?, ?, ?, 0)`,
          [
            receiptId,
            staff.staff_shop_id,
            staff.staff_id,
            total,
            parseInt(paymentMethod, 10),
            createdAt,
          ]
        );

        // 3. Items + local stock. The server deducts stock itself when the receipt
        //    uploads, so the variant row is NOT marked as changed here.
        for (const item of items) {
          await tx.runAsync(
            `INSERT INTO sale_items (
               sale_item_id, sale_item_receipt_id, sale_item_variant_id,
               sale_item_quantity, sale_item_unit_price
             ) VALUES (?, ?, ?, ?, ?)`,
            [
              randomUUID(),
              receiptId,
              item.variant.variant_id,
              item.quantity,
              item.variant.variant_selling_price,
            ]
          );

          await tx.runAsync(
            `UPDATE product_variants
                SET variant_current_stock = variant_current_stock - ?
              WHERE variant_id = ?`,
            [item.quantity, item.variant.variant_id]
          );
        }
      });

      setCompletedSale({ total });
      setCart([]);
      setSearchQuery("");
      setSelectedCategory("All");
      await loadVariants(); // fresh stock from the database

      // Upload in the background. If the phone is offline this quietly retries later.
      getDatabase()
        .then((database) => executeUplinkOnly(database))
        .catch(() => {});

      return true;
    } catch (err) {
      console.error("Error saving sale to SQLite:", err);
      setSaleError(
        err instanceof SaleError ? err.message : "Could not save the sale. Please try again."
      );
      // The cart may hold outdated numbers: refresh so the cashier sees the real stock.
      await loadVariants();
      return false;
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  return {
    loading,
    searchQuery,
    selectedCategory,
    categories,
    variantCount: variants.length,
    cart,
    paymentMethod,
    completedSale,
    isSaving,
    saleError,
    clearSaleError: () => setSaleError(null),
    cartQuantitiesMap,
    filteredAndSortedVariants,
    cartTotalItems,
    cartSubtotal,
    setPaymentMethod,
    handleSearchChange,
    handleCategorySelect,
    addToCart,
    updateQuantity,
    completeSale,
    resetSale: () => setCompletedSale(null),
    lowStockThreshold: LOW_STOCK_THRESHOLD,
  };
}