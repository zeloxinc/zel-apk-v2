import * as SQLite from "expo-sqlite";
import { supabase } from "@/lib/db/supabase";
import { getDatabase, runExclusive, wipeAllTables } from "@/lib/sqlite/db";
import { expectedLocalStock, getPendingStock, type PendingStock } from "@/lib/sqlite/syncmodules/shared";

type Row = Record<string, any>;

const PAGE_SIZE = 1000; // PostgREST returns at most 1000 rows per request

const toInt = (v: unknown) => (v === false ? 0 : 1);

/* =====================================================================
 * Supabase helpers. Every one of them THROWS on error, so a failed fetch
 * can never look like "this shop has no data".
 * ===================================================================== */

async function fetchAllRows(
  table: string,
  filterColumn: string,
  filterValue: string,
  orderColumn: string
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .eq(filterColumn, filterValue)
      .order(orderColumn, { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(`Failed to fetch ${table}: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

// sale_items has no shop column, so filter through its receipt (inner join).
async function fetchSaleItems(shopId: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("sale_items")
      .select("*, sale_receipts!inner(receipt_shop_id)")
      .eq("sale_receipts.receipt_shop_id", shopId)
      .order("sale_item_id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(`Failed to fetch sale_items: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

// Returns the user's profile; creates it from auth metadata if it is missing.
async function ensureProfile(userId: string): Promise<Row> {
  const { data: existing, error } = await supabase
    .from("staff_profiles")
    .select("*")
    .eq("profile_user_id", userId)
    .maybeSingle();

  if (error) throw new Error(`Failed to fetch profile: ${error.message}`);
  if (existing) return existing;

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const meta = session?.user?.user_metadata ?? {};

  const { data: created, error: upsertError } = await supabase
    .from("staff_profiles")
    .upsert({
      profile_user_id: userId,
      profile_full_name: meta.full_name ?? session?.user?.email ?? "Unnamed",
      profile_phone_number: meta.phone_number ?? null,
    })
    .select("*")
    .single();

  if (upsertError || !created) {
    throw new Error(`Failed to create profile: ${upsertError?.message ?? "unknown error"}`);
  }
  return created;
}

/* =====================================================================
 * SQLite helpers
 * ===================================================================== */

async function getSetting(db: SQLite.SQLiteDatabase, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string | null }>(
    "SELECT value FROM settings WHERE key = ? LIMIT 1",
    [key]
  );
  return row?.value?.trim() || null;
}

async function setSetting(db: SQLite.SQLiteDatabase, key: string, value: string) {
  await db.runAsync("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", [key, value]);
}

// PRAGMA foreign_keys is a no-op inside a transaction, so toggle it outside.
// We insert in FK-safe order anyway; this only tolerates rows that point at
// staff/profiles the current user is not allowed to read (cashier case).
async function withForeignKeysOff(db: SQLite.SQLiteDatabase, fn: () => Promise<void>) {
  await db.execAsync("PRAGMA foreign_keys = OFF;");
  try {
    await fn();
  } finally {
    await db.execAsync("PRAGMA foreign_keys = ON;");
  }
}

async function deleteMissing(
  db: SQLite.SQLiteDatabase,
  table: string,
  shopColumn: string,
  idColumn: string,
  shopId: string,
  keepIds: string[]
) {
  if (keepIds.length === 0) {
    await db.runAsync(`DELETE FROM ${table} WHERE ${shopColumn} = ?`, [shopId]);
    return;
  }
  const marks = keepIds.map(() => "?").join(",");
  await db.runAsync(
    `DELETE FROM ${table} WHERE ${shopColumn} = ? AND ${idColumn} NOT IN (${marks})`,
    [shopId, ...keepIds]
  );
}

/* =====================================================================
 * Writers (all upserts)
 * Rows with synced = 0 are local edits that have not been pushed yet, so
 * the DO UPDATE ... WHERE synced <> 0 guard never overwrites them.
 * ===================================================================== */

async function writeProfiles(db: SQLite.SQLiteDatabase, profiles: Row[]) {
  for (const p of profiles) {
    await db.runAsync(
      `INSERT INTO staff_profiles (profile_user_id, profile_full_name, profile_phone_number)
       VALUES (?, ?, ?)
       ON CONFLICT(profile_user_id) DO UPDATE SET
         profile_full_name = excluded.profile_full_name,
         profile_phone_number = excluded.profile_phone_number;`,
      [p.profile_user_id, p.profile_full_name ?? "", p.profile_phone_number ?? null]
    );
  }
}

async function writeShop(db: SQLite.SQLiteDatabase, s: Row) {
  await db.runAsync(
    `INSERT INTO shops (
       shop_id, shop_name, shop_business_email, shop_phone_number,
       shop_location_street, shop_location_city, shop_location_county,
       shop_location_country, shop_logo_url, shop_tax_pin, shop_created_at, shop_is_active
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(shop_id) DO UPDATE SET
       shop_name = excluded.shop_name,
       shop_business_email = excluded.shop_business_email,
       shop_phone_number = excluded.shop_phone_number,
       shop_location_street = excluded.shop_location_street,
       shop_location_city = excluded.shop_location_city,
       shop_location_county = excluded.shop_location_county,
       shop_location_country = excluded.shop_location_country,
       shop_logo_url = excluded.shop_logo_url,
       shop_tax_pin = excluded.shop_tax_pin,
       shop_is_active = excluded.shop_is_active;`,
    [
      s.shop_id,
      s.shop_name,
      s.shop_business_email ?? null,
      s.shop_phone_number ?? null,
      s.shop_location_street ?? null,
      s.shop_location_city ?? null,
      s.shop_location_county ?? null,
      s.shop_location_country ?? "Kenya",
      s.shop_logo_url ?? null,
      s.shop_tax_pin ?? null,
      s.shop_created_at ?? new Date().toISOString(),
      toInt(s.shop_is_active),
    ]
  );
}

async function writeStaff(db: SQLite.SQLiteDatabase, shopId: string, rows: Row[]) {
  for (const s of rows) {
    await db.runAsync(
      `INSERT INTO staff (staff_id, staff_shop_id, staff_user_id, staff_role_id, staff_is_active, staff_created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(staff_id) DO UPDATE SET
         staff_shop_id = excluded.staff_shop_id,
         staff_user_id = excluded.staff_user_id,
         staff_role_id = excluded.staff_role_id,
         staff_is_active = excluded.staff_is_active;`,
      [
        s.staff_id,
        s.staff_shop_id,
        s.staff_user_id,
        Number(s.staff_role_id ?? 3),
        toInt(s.staff_is_active),
        s.staff_created_at ?? new Date().toISOString(),
      ]
    );
  }
  await deleteMissing(db, "staff", "staff_shop_id", "staff_id", shopId, rows.map((r) => r.staff_id));
}

async function writeCategories(db: SQLite.SQLiteDatabase, shopId: string, rows: Row[]) {
  // Parents first, so self-referencing category_parent_id is always satisfied.
  const byId = new Map(rows.map((r) => [r.category_id, r]));
  const ordered: Row[] = [];
  const seen = new Set<string>();
  const visit = (r: Row) => {
    if (seen.has(r.category_id)) return;
    seen.add(r.category_id);
    const parent = r.category_parent_id ? byId.get(r.category_parent_id) : undefined;
    if (parent) visit(parent);
    ordered.push(r);
  };
  rows.forEach(visit);

  for (const c of ordered) {
    await db.runAsync(
      `INSERT INTO categories (category_id, category_shop_id, category_name, category_description, category_parent_id)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(category_id) DO UPDATE SET
         category_shop_id = excluded.category_shop_id,
         category_name = excluded.category_name,
         category_description = excluded.category_description,
         category_parent_id = excluded.category_parent_id;`,
      [c.category_id, c.category_shop_id, c.category_name, c.category_description ?? null, c.category_parent_id ?? null]
    );
  }
  await deleteMissing(db, "categories", "category_shop_id", "category_id", shopId, rows.map((r) => r.category_id));
}

async function writeProductTypes(db: SQLite.SQLiteDatabase, rows: Row[]) {
  for (const pt of rows) {
    await db.runAsync(
      `INSERT INTO product_types (
         product_type_id, product_type_shop_id, product_type_category_id,
         product_type_name, product_type_brand, product_type_image_url,
         product_type_is_active, product_type_created_at, synced
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(product_type_id) DO UPDATE SET
         product_type_shop_id = excluded.product_type_shop_id,
         product_type_category_id = excluded.product_type_category_id,
         product_type_name = excluded.product_type_name,
         product_type_brand = excluded.product_type_brand,
         product_type_image_url = excluded.product_type_image_url,
         product_type_is_active = excluded.product_type_is_active,
         synced = 1
       WHERE product_types.synced <> 0;`,
      [
        pt.product_type_id,
        pt.product_type_shop_id,
        pt.product_type_category_id ?? null,
        pt.product_type_name,
        pt.product_type_brand ?? null,
        pt.product_type_image_url ?? null,
        toInt(pt.product_type_is_active),
        pt.product_type_created_at ?? new Date().toISOString(),
      ]
    );
  }
}

async function writeVariants(
  db: SQLite.SQLiteDatabase,
  rows: Row[],
  pending: Map<string, PendingStock>
) {
  for (const v of rows) {
    // The server number does not include sales/adjustments still waiting on this phone.
    const stock = expectedLocalStock(Number(v.variant_current_stock || 0), pending.get(v.variant_id));
    await db.runAsync(
      `INSERT INTO product_variants (
         variant_id, variant_product_type_id, variant_shop_id, variant_sku,
         variant_name, variant_unit_measure, variant_buying_price,
         variant_selling_price, variant_current_stock, variant_min_stock_level,
         variant_is_active, synced
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(variant_id) DO UPDATE SET
         variant_product_type_id = excluded.variant_product_type_id,
         variant_shop_id = excluded.variant_shop_id,
         variant_sku = excluded.variant_sku,
         variant_name = excluded.variant_name,
         variant_unit_measure = excluded.variant_unit_measure,
         variant_buying_price = excluded.variant_buying_price,
         variant_selling_price = excluded.variant_selling_price,
         variant_current_stock = excluded.variant_current_stock,
         variant_min_stock_level = excluded.variant_min_stock_level,
         variant_is_active = excluded.variant_is_active,
         synced = 1
       WHERE product_variants.synced <> 0;`,
      [
        v.variant_id,
        v.variant_product_type_id,
        v.variant_shop_id,
        v.variant_sku ?? "",
        v.variant_name ?? "",
        v.variant_unit_measure ?? "Per Piece",
        Number(v.variant_buying_price || 0),
        Number(v.variant_selling_price || 0),
        stock,
        Number(v.variant_min_stock_level ?? 5),
        toInt(v.variant_is_active),
      ]
    );
  }
}

async function writeReceipts(db: SQLite.SQLiteDatabase, rows: Row[]) {
  for (const r of rows) {
    await db.runAsync(
      `INSERT INTO sale_receipts (
         receipt_id, receipt_shop_id, receipt_staff_id,
         receipt_total_amount, receipt_payment_method_id, receipt_created_at, synced
       ) VALUES (?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(receipt_id) DO UPDATE SET
         receipt_shop_id = excluded.receipt_shop_id,
         receipt_staff_id = excluded.receipt_staff_id,
         receipt_total_amount = excluded.receipt_total_amount,
         receipt_payment_method_id = excluded.receipt_payment_method_id,
         receipt_created_at = excluded.receipt_created_at,
         synced = 1
       WHERE sale_receipts.synced <> 0;`,
      [
        r.receipt_id,
        r.receipt_shop_id,
        r.receipt_staff_id ?? null,
        Number(r.receipt_total_amount || 0),
        Number(r.receipt_payment_method_id || 1),
        r.receipt_created_at,
      ]
    );
  }
}

async function writeSaleItems(db: SQLite.SQLiteDatabase, rows: Row[]) {
  for (const i of rows) {
    await db.runAsync(
      `INSERT INTO sale_items (
         sale_item_id, sale_item_receipt_id, sale_item_variant_id,
         sale_item_quantity, sale_item_unit_price
       ) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(sale_item_id) DO UPDATE SET
         sale_item_receipt_id = excluded.sale_item_receipt_id,
         sale_item_variant_id = excluded.sale_item_variant_id,
         sale_item_quantity = excluded.sale_item_quantity,
         sale_item_unit_price = excluded.sale_item_unit_price;`,
      [
        i.sale_item_id,
        i.sale_item_receipt_id,
        i.sale_item_variant_id ?? null,
        Number(i.sale_item_quantity || 0),
        Number(i.sale_item_unit_price || 0),
      ]
    );
  }
}

/* =====================================================================
 * Public API
 *
 * Phase 1: fetch everything from Supabase (nothing local is touched).
 * Phase 2: write everything to SQLite in ONE transaction.
 * If phase 1 fails, the old local data is still intact and the error is thrown.
 *
 * Returns the active shop id, or null if the user belongs to no shop.
 * Throws if anything fails, so callers must try/catch.
 * ===================================================================== */

export async function seedLocalDatabase(
  userId: string,
  initialShopId: string | null = null,
  dbInstance?: SQLite.SQLiteDatabase,
  stats?: { downloaded: number }
): Promise<string | null> {
  const db = dbInstance ?? (await getDatabase());

  /* ---------------- Phase 1: fetch ---------------- */

  const profile = await ensureProfile(userId);

  const { data: memberships, error: membershipError } = await supabase
    .from("staff")
    .select("*")
    .eq("staff_user_id", userId);
  if (membershipError) {
    throw new Error(`Failed to fetch staff memberships: ${membershipError.message}`);
  }
  const active = (memberships ?? []).filter((s) => s.staff_is_active !== false);

  const previousUser = await getSetting(db, "current_user_id");
  const previousShop = await getSetting(db, "active_shop_id");
  const userChanged = !!previousUser && previousUser !== userId;

  let mine: Row | undefined;
  if (initialShopId) {
    mine = active.find((s) => s.staff_shop_id === initialShopId);
    if (!mine) throw new Error("Your membership for this shop was not found.");
  } else {
    mine = (previousShop ? active.find((s) => s.staff_shop_id === previousShop) : undefined) ?? active[0];
  }

  // User belongs to no shop: keep profile + user id only.
  if (!mine) {
    await runExclusive(() =>
      withForeignKeysOff(db, () =>
        db.withTransactionAsync(async () => {
          if (userChanged) await wipeAllTables(db);
          await writeProfiles(db, [profile]);
          await setSetting(db, "current_user_id", userId);
          await db.runAsync("DELETE FROM settings WHERE key = 'active_shop_id'");
        })
      )
    );
    return null;
  }

  const myStaff: Row = mine;
  const shopId = myStaff.staff_shop_id as string;

  const [shopRes, categories, productTypes, variants, receipts, saleItems, shopStaff] =
    await Promise.all([
      supabase.from("shops").select("*").eq("shop_id", shopId).single(),
      fetchAllRows("categories", "category_shop_id", shopId, "category_id"),
      fetchAllRows("product_types", "product_type_shop_id", shopId, "product_type_id"),
      fetchAllRows("product_variants", "variant_shop_id", shopId, "variant_id"),
      fetchAllRows("sale_receipts", "receipt_shop_id", shopId, "receipt_id"),
      fetchSaleItems(shopId),
      fetchAllRows("staff", "staff_shop_id", shopId, "staff_id"),
    ]);

  if (shopRes.error || !shopRes.data) {
    throw new Error(`Failed to fetch shop: ${shopRes.error?.message ?? "not found"}`);
  }
  const shopRow: Row = shopRes.data;

  // RLS may only expose the user's own staff row (cashier). Always include it.
  if (!shopStaff.some((s) => s.staff_id === myStaff.staff_id)) shopStaff.push(myStaff);

  // Profiles of everybody we can see in this shop (own profile always included).
  const profilesById = new Map<string, Row>([[profile.profile_user_id, profile]]);
  const staffUserIds = Array.from(new Set(shopStaff.map((s) => s.staff_user_id as string)));
  const { data: otherProfiles, error: profilesError } = await supabase
    .from("staff_profiles")
    .select("*")
    .in("profile_user_id", staffUserIds);
  if (profilesError) throw new Error(`Failed to fetch staff profiles: ${profilesError.message}`);
  for (const p of otherProfiles ?? []) profilesById.set(p.profile_user_id, p);

  if (stats) {
    stats.downloaded =
      categories.length + productTypes.length + variants.length + receipts.length + saleItems.length;
  }

  /* ---------------- Phase 2: write (single transaction) ---------------- */

  await runExclusive(() =>
    withForeignKeysOff(db, () =>
    db.withTransactionAsync(async () => {
      if (userChanged) await wipeAllTables(db);

      // Read pending local stock effects INSIDE the lock, right before writing.
      const pending = await getPendingStock(db);

      // Mark this shop's already-synced rows as stale (2). Anything the server
      // still has is revived to 1 by the upserts; whatever stays 2 was deleted
      // on the server and is removed below. Rows with synced = 0 are never touched.
      await db.runAsync(
        "UPDATE product_types SET synced = 2 WHERE synced = 1 AND product_type_shop_id = ?",
        [shopId]
      );
      await db.runAsync(
        "UPDATE product_variants SET synced = 2 WHERE synced = 1 AND variant_shop_id = ?",
        [shopId]
      );
      await db.runAsync(
        "UPDATE sale_receipts SET synced = 2 WHERE synced = 1 AND receipt_shop_id = ?",
        [shopId]
      );

      // Parents before children.
      await writeProfiles(db, Array.from(profilesById.values()));
      await writeShop(db, shopRow);
      await writeStaff(db, shopId, shopStaff);
      await writeCategories(db, shopId, categories);
      await writeProductTypes(db, productTypes);
      await writeVariants(db, variants, pending);
      await writeReceipts(db, receipts);
      await writeSaleItems(db, saleItems);

      // Remove rows the server no longer has.
      await db.runAsync(
        `DELETE FROM sale_items WHERE sale_item_receipt_id IN
           (SELECT receipt_id FROM sale_receipts WHERE synced = 2 AND receipt_shop_id = ?)`,
        [shopId]
      );
      await db.runAsync("DELETE FROM sale_receipts WHERE synced = 2 AND receipt_shop_id = ?", [shopId]);
      await db.runAsync("DELETE FROM product_variants WHERE synced = 2 AND variant_shop_id = ?", [shopId]);
      await db.runAsync("DELETE FROM product_types WHERE synced = 2 AND product_type_shop_id = ?", [shopId]);

      await setSetting(db, "current_user_id", userId);
      await setSetting(db, "active_shop_id", shopId);
    })
    )
  );

  return shopId;
}