import * as SQLite from "expo-sqlite";
import { SupabaseClient } from "@supabase/supabase-js";
import { LocalSaleItem, LocalSaleReceipt } from "../db";
import { isPermanentError } from "./shared";

/**
 * Uploads receipts through the record_sale RPC: receipt + items + stock deduction
 * happen in ONE server transaction, and a receipt that was already recorded is
 * ignored, so retries are always safe.
 *
 * Receipts the server rejected earlier (synced = -1) are retried on every sync,
 * because the usual cause (a variant that had not been uploaded yet) fixes itself.
 */
export async function uplinkSales(
  supabase: SupabaseClient,
  db: SQLite.SQLiteDatabase
): Promise<{ uploaded: number; hasValidationFailure: boolean }> {
  let uploaded = 0;
  let hasValidationFailure = false;

  const receipts = await db.getAllAsync<LocalSaleReceipt>(
    "SELECT * FROM sale_receipts WHERE synced IN (0, -1) ORDER BY receipt_created_at ASC"
  );

  for (const receipt of receipts) {
    const items = await db.getAllAsync<LocalSaleItem>(
      "SELECT * FROM sale_items WHERE sale_item_receipt_id = ?",
      [receipt.receipt_id]
    );

    const { error } = await supabase.rpc("record_sale", {
      p_receipt: {
        receipt_id: receipt.receipt_id,
        receipt_shop_id: receipt.receipt_shop_id,
        receipt_staff_id: receipt.receipt_staff_id,
        receipt_total_amount: receipt.receipt_total_amount,
        receipt_payment_method_id: receipt.receipt_payment_method_id,
        receipt_created_at: receipt.receipt_created_at,
      },
      p_items: items.map((i) => ({
        sale_item_id: i.sale_item_id,
        sale_item_variant_id: i.sale_item_variant_id,
        sale_item_quantity: i.sale_item_quantity,
        sale_item_unit_price: i.sale_item_unit_price,
      })),
    });

    if (error) {
      if (isPermanentError(error)) {
        console.warn(`[Sync] receipt ${receipt.receipt_id} rejected:`, error.message);
        await db.runAsync("UPDATE sale_receipts SET synced = -1 WHERE receipt_id = ?", [
          receipt.receipt_id,
        ]);
        hasValidationFailure = true;
        continue;
      }
      throw error; // network problem: stop and retry on the next sync
    }

    // true = recorded now, false = the server already had it. Either way it is safe.
    await db.runAsync("UPDATE sale_receipts SET synced = 1 WHERE receipt_id = ?", [
      receipt.receipt_id,
    ]);
    uploaded++;
  }

  return { uploaded, hasValidationFailure };
}