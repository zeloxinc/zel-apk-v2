import { randomUUID } from "expo-crypto";
import { db } from "@/lib/sqlite/db";
import { canManageProducts, getActiveStaff } from "@/lib/sqlite/session";

/** What the product form hands over for one variant. */
export interface InventoryVariantInput {
  variant_id: string;
  variant_product_type_id: string;
  variant_shop_id: string;
  variant_name: string;
  variant_sku: string;
  variant_buying_price: number;
  variant_selling_price: number;
  variant_unit_measure: string;
  variant_current_stock: number;
}

async function requireProductManager(shopId: string) {
  const staff = await getActiveStaff();
  if (!staff) throw new Error("Your session has expired. Please log in again.");
  if (staff.staff_shop_id !== shopId) {
    throw new Error("This product belongs to a different shop than the one you are signed in to.");
  }
  if (!canManageProducts(staff.role)) {
    throw new Error("You don't have permission to change products.");
  }
  return staff;
}

/**
 * Saves a product and its variants to SQLite (synced = 0, uploaded later).
 * Everything happens in one transaction; any failure throws and saves nothing.
 *
 *  - Removed variants are SOFT deleted (variant_is_active = 0). A hard delete would fail
 *    for any variant that has ever been sold (sale_items point at it).
 *  - Stock of an EXISTING variant is never overwritten: a change is saved as a stock
 *    adjustment (+/- difference), so it combines correctly with sales made elsewhere.
 */
export async function saveProductWithVariants(data: {
  product_id: string;
  shop_id: string;
  product_name: string;
  variants: InventoryVariantInput[];
  deletedVariantIds: string[];
}): Promise<void> {
  const staff = await requireProductManager(data.shop_id);

  if (!data.product_name.trim()) throw new Error("Product name is required.");
  if (data.variants.length === 0) throw new Error("A product needs at least one variant.");

  await db.transaction(async (tx) => {
    await tx.runAsync(
      `INSERT INTO product_types (
         product_type_id, product_type_shop_id, product_type_name, product_type_is_active, synced
       ) VALUES (?, ?, ?, 1, 0)
       ON CONFLICT(product_type_id) DO UPDATE SET
         product_type_name = excluded.product_type_name,
         product_type_is_active = 1,
         synced = 0;`,
      [data.product_id, data.shop_id, data.product_name.trim()]
    );

    for (const v of data.variants) {
      const newStock = Math.max(0, Math.trunc(Number(v.variant_current_stock) || 0));

      const existing = await tx.getFirstAsync<{ variant_current_stock: number }>(
        "SELECT variant_current_stock FROM product_variants WHERE variant_id = ? AND variant_shop_id = ?",
        [v.variant_id, data.shop_id]
      );

      if (!existing) {
        // Brand-new variant: the stock typed in is its opening stock.
        await tx.runAsync(
          `INSERT INTO product_variants (
             variant_id, variant_product_type_id, variant_shop_id, variant_sku, variant_name,
             variant_unit_measure, variant_buying_price, variant_selling_price,
             variant_current_stock, variant_is_active, synced
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
          [
            v.variant_id,
            data.product_id,
            data.shop_id,
            v.variant_sku,
            v.variant_name,
            v.variant_unit_measure,
            v.variant_buying_price,
            v.variant_selling_price,
            newStock,
          ]
        );
        continue;
      }

      // Existing variant: update the details, NOT the stock column.
      await tx.runAsync(
        `UPDATE product_variants
            SET variant_product_type_id = ?,
                variant_sku = ?,
                variant_name = ?,
                variant_unit_measure = ?,
                variant_buying_price = ?,
                variant_selling_price = ?,
                variant_is_active = 1,
                synced = 0
          WHERE variant_id = ? AND variant_shop_id = ?`,
        [
          data.product_id,
          v.variant_sku,
          v.variant_name,
          v.variant_unit_measure,
          v.variant_buying_price,
          v.variant_selling_price,
          v.variant_id,
          data.shop_id,
        ]
      );

      const delta = newStock - Number(existing.variant_current_stock);
      if (delta !== 0) {
        await tx.runAsync(
          `INSERT INTO stock_adjustments (
             adjustment_id, adjustment_shop_id, adjustment_variant_id, adjustment_delta,
             adjustment_reason, adjustment_staff_id, adjustment_created_at, synced
           ) VALUES (?, ?, ?, ?, 'edit', ?, ?, 0)`,
          [randomUUID(), data.shop_id, v.variant_id, delta, staff.staff_id, new Date().toISOString()]
        );
        await tx.runAsync(
          "UPDATE product_variants SET variant_current_stock = ? WHERE variant_id = ?",
          [newStock, v.variant_id]
        );
      }
    }

    for (const variantId of data.deletedVariantIds) {
      await tx.runAsync(
        `UPDATE product_variants
            SET variant_is_active = 0, synced = 0
          WHERE variant_id = ? AND variant_shop_id = ?`,
        [variantId, data.shop_id]
      );
    }
  });
}

/**
 * Removes a product from the catalogue (soft delete). Past sales keep working because
 * the rows stay in the database; they are just hidden everywhere and marked inactive on
 * the server at the next sync.
 */
export async function deleteProduct(productId: string, shopId: string): Promise<void> {
  await requireProductManager(shopId);

  await db.transaction(async (tx) => {
    await tx.runAsync(
      `UPDATE product_variants
          SET variant_is_active = 0, synced = 0
        WHERE variant_product_type_id = ? AND variant_shop_id = ?`,
      [productId, shopId]
    );
    await tx.runAsync(
      `UPDATE product_types
          SET product_type_is_active = 0, synced = 0
        WHERE product_type_id = ? AND product_type_shop_id = ?`,
      [productId, shopId]
    );
  });
}