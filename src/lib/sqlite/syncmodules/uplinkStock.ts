import * as SQLite from "expo-sqlite";
import { SupabaseClient } from "@supabase/supabase-js";
import { isPermanentError } from "./shared";

interface LocalAdjustment {
  adjustment_id: string;
  adjustment_variant_id: string;
  adjustment_delta: number;
  adjustment_reason: string | null;
  adjustment_staff_id: string | null;
  adjustment_created_at: string;
}

/**
 * Uploads restocks / stock corrections. The server applies each adjustment once
 * (by adjustment_id), so a retry after a lost response never double-counts.
 */
export async function uplinkStockAdjustments(
  supabase: SupabaseClient,
  db: SQLite.SQLiteDatabase
): Promise<number> {
  let uploaded = 0;

  const rows = await db.getAllAsync<LocalAdjustment>(
    "SELECT * FROM stock_adjustments WHERE synced = 0 ORDER BY adjustment_created_at ASC"
  );

  for (const a of rows) {
    const { error } = await supabase.rpc("apply_stock_adjustment", {
      p_adjustment_id: a.adjustment_id,
      p_variant_id: a.adjustment_variant_id,
      p_delta: a.adjustment_delta,
      p_reason: a.adjustment_reason,
      p_staff_id: a.adjustment_staff_id,
      p_created_at: a.adjustment_created_at,
    });

    if (error) {
      if (isPermanentError(error)) {
        // Rejected for good (not allowed, variant missing). Stop counting it locally.
        console.warn(`[Sync] stock adjustment ${a.adjustment_id} rejected:`, error.message);
        await db.runAsync("UPDATE stock_adjustments SET synced = -1 WHERE adjustment_id = ?", [
          a.adjustment_id,
        ]);
        continue;
      }
      throw error; // network problem: stop and retry on the next sync
    }

    await db.runAsync("UPDATE stock_adjustments SET synced = 1 WHERE adjustment_id = ?", [
      a.adjustment_id,
    ]);
    uploaded++;
  }

  return uploaded;
}