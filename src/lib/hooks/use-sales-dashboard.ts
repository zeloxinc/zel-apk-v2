import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { db, LocalSaleReceipt, LocalSaleItem } from "@/lib/sqlite/db";
import { getActiveStaff } from "@/lib/sqlite/session";

export interface EnhancedSaleItem {
  variantName: string;
  quantity: number;
  unitPrice: number;
}

export interface EnhancedSaleReceipt {
  receipt_id: string;
  receipt_shop_id: string;
  receipt_staff_id: string;
  receipt_total_amount: number;
  receipt_payment_method_id: number;
  receipt_created_at: string;
  synced: number;
  staff_name: string;
  items: EnhancedSaleItem[];
}

interface RawReceiptRow extends LocalSaleReceipt {
  staff_name: string | null;
}

interface RawItemRow extends LocalSaleItem {
  variant_name: string | null;
}

// A cashier sees their own sales of the last 7 days (enough for "today" and "this week").
const CASHIER_WINDOW_DAYS = 7;

export function useSalesReceipts() {
  const [receipts, setReceipts] = useState<EnhancedSaleReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadedOnce = useRef(false);

  const fetchReceipts = useCallback(async () => {
    // Spinner only on the first load; later refreshes update the list in place.
    if (!loadedOnce.current) setLoading(true);
    setError(null);

    try {
      const staff = await getActiveStaff();
      if (!staff) {
        setReceipts([]);
        return;
      }

      // Same filter for receipts and items.
      let where = "r.receipt_shop_id = ?";
      const params: unknown[] = [staff.staff_shop_id];

      if (staff.role === "cashier") {
        const since = new Date();
        since.setDate(since.getDate() - CASHIER_WINDOW_DAYS);
        since.setHours(0, 0, 0, 0);
        where += " AND r.receipt_staff_id = ? AND r.receipt_created_at >= ?";
        params.push(staff.staff_id, since.toISOString());
      }

      const rawReceipts = await db.selectAll<RawReceiptRow>(
        `SELECT r.receipt_id, r.receipt_shop_id, r.receipt_staff_id, r.receipt_total_amount,
                r.receipt_payment_method_id, r.receipt_created_at, r.synced,
                COALESCE(sp.profile_full_name, 'Cashier') AS staff_name
           FROM sale_receipts r
           LEFT JOIN staff s ON r.receipt_staff_id = s.staff_id
           LEFT JOIN staff_profiles sp ON s.staff_user_id = sp.profile_user_id
          WHERE ${where}
          ORDER BY r.receipt_created_at DESC`,
        params
      );

      const rawItems = await db.selectAll<RawItemRow>(
        `SELECT i.sale_item_id, i.sale_item_receipt_id, i.sale_item_variant_id,
                i.sale_item_quantity, i.sale_item_unit_price,
                COALESCE(v.variant_name, 'Unknown item') AS variant_name
           FROM sale_items i
           JOIN sale_receipts r ON r.receipt_id = i.sale_item_receipt_id
           LEFT JOIN product_variants v ON i.sale_item_variant_id = v.variant_id
          WHERE ${where}`,
        params
      );

      const itemsByReceipt = new Map<string, EnhancedSaleItem[]>();
      for (const item of rawItems) {
        const list = itemsByReceipt.get(item.sale_item_receipt_id) ?? [];
        list.push({
          variantName: item.variant_name ?? "Unknown item",
          quantity: item.sale_item_quantity,
          unitPrice: item.sale_item_unit_price,
        });
        itemsByReceipt.set(item.sale_item_receipt_id, list);
      }

      setReceipts(
        rawReceipts.map((r) => ({
          ...r,
          staff_name: r.staff_name || "Cashier",
          items: itemsByReceipt.get(r.receipt_id) ?? [],
        }))
      );
    } catch (err) {
      console.error("[useSalesReceipts] Error querying SQLite:", err);
      setError(err instanceof Error ? err.message : "Failed to load receipts");
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchReceipts();
  }, [fetchReceipts]);

  return { receipts, loading, error, refetch: fetchReceipts };
}

// ============================================================================
// Helper hooks (dashboard stats and grouping)
// ============================================================================

export function useSalesDashboardStats(receipts: EnhancedSaleReceipt[]) {
  return useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0, 0, 0, 0);
    const startOfWeekTime = startOfWeek.getTime();

    let dailyTotal = 0;
    let weeklyTotal = 0;
    let totalSalesValue = 0;
    let pendingSyncCount = 0;

    receipts.forEach((r) => {
      const amt = r.receipt_total_amount;
      const rTime = new Date(r.receipt_created_at).getTime();

      totalSalesValue += amt;
      if (r.synced <= 0) pendingSyncCount++; // 0 = waiting, -1 = rejected by the server
      if (rTime >= startOfToday) dailyTotal += amt;
      if (rTime >= startOfWeekTime) weeklyTotal += amt;
    });

    return {
      dailyTotal,
      weeklyTotal,
      totalSalesValue,
      pendingSyncCount,
      totalOrders: receipts.length,
    };
  }, [receipts]);
}

export function useGroupedTransactions(receipts: EnhancedSaleReceipt[]) {
  return useMemo(() => {
    const groups: Record<string, Record<string, EnhancedSaleReceipt[]>> = {};

    receipts.forEach((r) => {
      const d = new Date(r.receipt_created_at);

      const monthKey = d.toLocaleString("en-US", { month: "long", year: "numeric" });
      const dayKey = d.toLocaleString("en-US", { weekday: "long", month: "long", day: "2-digit" });

      if (!groups[monthKey]) groups[monthKey] = {};
      if (!groups[monthKey][dayKey]) groups[monthKey][dayKey] = [];

      groups[monthKey][dayKey].push(r);
    });

    return groups;
  }, [receipts]);
}