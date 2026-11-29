import * as SQLite from "expo-sqlite";
import { SupabaseClient } from "@supabase/supabase-js";
import { LocalDeletion } from "../db";
import { getPendingStock, isPermanentError } from "./shared";

interface LocalProductTypeRow {
  product_type_id: string;
  product_type_shop_id: string;
  product_type_category_id: string | null;
  product_type_name: string;
  product_type_brand: string | null;
  product_type_image_url: string | null;
  product_type_is_active: number;
}

interface LocalVariantRow {
  variant_id: string;
  variant_product_type_id: string;
  variant_shop_id: string;
  variant_sku: string | null;
  variant_name: string | null;
  variant_unit_measure: string | null;
  variant_buying_price: number;
  variant_selling_price: number;
  variant_current_stock: number;
  variant_min_stock_level: number | null;
  variant_is_active: number;
}

/**
 * Uploads product and variant changes. Returns how many rows were uploaded.
 * Network errors are thrown (the whole sync stops and retries later);
 * rows the database rejects are logged and skipped.
 */
export async function uplinkInventory(
  supabase: SupabaseClient,
  db: SQLite.SQLiteDatabase
): Promise<number> {
  let count = 0;

  // 0. Legacy deletions outbox. Deleting is now a soft delete (is_active = 0 + synced = 0),
  //    which keeps sales history valid, so old outbox rows are applied as soft deletes.
  const pendingDeletions = await db.getAllAsync<LocalDeletion>("SELECT * FROM deletions_outbox");
  for (const record of pendingDeletions) {
    const activeColumn =
      record.table_name === "product_types"
        ? "product_type_is_active"
        : record.table_name === "product_variants"
        ? "variant_is_active"
        : null;

    if (activeColumn) {
      const { error } = await supabase
        .from(record.table_name)
        .update({ [activeColumn]: false })
        .eq(record.column_name, record.id);
      if (error && !isPermanentError(error)) throw error;
    }
    await db.runAsync("DELETE FROM deletions_outbox WHERE id = ?", [record.id]);
  }

  // 1. Product types (parents first)
  const types = await db.getAllAsync<LocalProductTypeRow>(
    "SELECT * FROM product_types WHERE synced = 0"
  );

  for (const p of types) {
    const { error } = await supabase.from("product_types").upsert(
      {
        product_type_id: p.product_type_id,
        product_type_shop_id: p.product_type_shop_id,
        product_type_category_id: p.product_type_category_id,
        product_type_name: p.product_type_name,
        product_type_brand: p.product_type_brand,
        product_type_image_url: p.product_type_image_url,
        product_type_is_active: p.product_type_is_active !== 0,
      },
      { onConflict: "product_type_id" }
    );

    if (error) {
      if (!isPermanentError(error)) throw error;
      console.warn(`[Sync] product type ${p.product_type_id} rejected:`, error.message);
      continue;
    }
    await db.runAsync("UPDATE product_types SET synced = 1 WHERE product_type_id = ?", [
      p.product_type_id,
    ]);
    count++;
  }

  // 2. Variants
  //    Stock is NOT part of an update: sales and adjustments change it on the server.
  //    A brand-new variant is inserted once with the stock it had BEFORE this phone's
  //    pending sales/adjustments, because those are applied on top afterwards.
  const pending = await getPendingStock(db);
  const variants = await db.getAllAsync<LocalVariantRow>(
    "SELECT * FROM product_variants WHERE synced = 0"
  );

  for (const v of variants) {
    const p = pending.get(v.variant_id);
    const baselineStock = Math.max(
      0,
      Math.trunc(v.variant_current_stock) + (p?.sales ?? 0) - (p?.adjustments ?? 0)
    );

    const meta = {
      variant_id: v.variant_id,
      variant_product_type_id: v.variant_product_type_id,
      variant_shop_id: v.variant_shop_id,
      variant_sku: v.variant_sku,
      variant_name: v.variant_name,
      variant_unit_measure: v.variant_unit_measure,
      variant_buying_price: v.variant_buying_price,
      variant_selling_price: v.variant_selling_price,
      variant_min_stock_level: v.variant_min_stock_level ?? 5,
      variant_is_active: v.variant_is_active !== 0,
    };

    // (a) insert only when the variant does not exist yet (existing rows are left alone)
    const insert = await supabase
      .from("product_variants")
      .upsert(
        { ...meta, variant_current_stock: baselineStock },
        { onConflict: "variant_id", ignoreDuplicates: true }
      );

    if (insert.error) {
      if (!isPermanentError(insert.error)) throw insert.error;
      console.warn(`[Sync] variant ${v.variant_id} rejected:`, insert.error.message);
      continue;
    }

    // (b) update the details of an existing variant (stock column deliberately omitted)
    const update = await supabase
      .from("product_variants")
      .upsert(meta, { onConflict: "variant_id" });

    if (update.error) {
      if (!isPermanentError(update.error)) throw update.error;
      console.warn(`[Sync] variant ${v.variant_id} update rejected:`, update.error.message);
      continue;
    }

    await db.runAsync("UPDATE product_variants SET synced = 1 WHERE variant_id = ?", [v.variant_id]);
    count++;
  }

  return count;
}