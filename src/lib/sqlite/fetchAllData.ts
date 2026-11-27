// import * as SQLite from "expo-sqlite";
// import { supabase } from "@/lib/db/supabase";
// import { getDatabase } from "@/lib/sqlite/db";

// const RECEIPT_BATCH_SIZE = 200;

// export async function seedLocalDatabase(
//   userId: string,
//   initialShopId: string | null = null,
//   dbInstance?: SQLite.SQLiteDatabase
// ): Promise<string | null> {
//   const db = dbInstance ?? (await getDatabase());

//   // 1. Clear local tables before seeding (Using normalized tables)
//   await db.execAsync(`
//     DELETE FROM shops;
//     DELETE FROM staff_profiles;
//     DELETE FROM staff;
//     DELETE FROM product_types;
//     DELETE FROM product_variants;
//     DELETE FROM sale_receipts;
//     DELETE FROM sale_items;
//     DELETE FROM deletions_outbox;
//   `);

//   // 2. Fetch staff profile & staff mapping from Supabase
//   const { data: profileData, error: profileError } = await supabase
//     .from("staff_profiles")
//     .select(`
//       profile_user_id,
//       profile_full_name,
//       staff (
//         staff_id,
//         staff_shop_id,
//         staff_is_active,
//         staff_roles (
//           role_name
//         )
//       )
//     `)
//     .eq("profile_user_id", userId);

//   let resolvedShopId: string | null = initialShopId;

//   if (!profileError && profileData && profileData.length > 0) {
//     const profile = profileData[0];

//     // Insert into staff_profiles locally
//     await db.runAsync(
//       `INSERT INTO staff_profiles (profile_user_id, profile_full_name)
//        VALUES (?, ?)
//        ON CONFLICT(profile_user_id) DO UPDATE SET profile_full_name = excluded.profile_full_name;`,
//       profile.profile_user_id,
//       profile.profile_full_name
//     );

//     const rawStaff = profile.staff;
//     const staffList: any[] = Array.isArray(rawStaff)
//       ? rawStaff.filter(Boolean)
//       : rawStaff
//       ? [rawStaff]
//       : [];

//     const activeStaff = initialShopId
//       ? staffList.find((s: any) => s?.staff_shop_id === initialShopId) ?? staffList[0]
//       : staffList[0];

//     resolvedShopId = initialShopId ?? activeStaff?.staff_shop_id ?? null;

//     if (activeStaff) {
//       const rawRoles = activeStaff.staff_roles;
//       const resolvedRole: string = Array.isArray(rawRoles)
//         ? rawRoles[0]?.role_name
//         : (rawRoles as any)?.role_name ?? "Cashier";

//       // Insert into local staff table
//       await db.runAsync(
//         `INSERT INTO staff (staff_id, staff_shop_id, staff_user_id, staff_role, staff_is_active)
//          VALUES (?, ?, ?, ?, ?)
//          ON CONFLICT(staff_id) DO UPDATE SET
//            staff_shop_id = excluded.staff_shop_id,
//            staff_user_id = excluded.staff_user_id,
//            staff_role = excluded.staff_role,
//            staff_is_active = excluded.staff_is_active;`,
//         activeStaff.staff_id,
//         resolvedShopId,
//         profile.profile_user_id,
//         resolvedRole,
//         activeStaff.staff_is_active ?? true
//       );
//     }
//   }

//   // If no shop is attached to this profile, stop here and return null
//   if (!resolvedShopId) {
//     return null;
//   }

//   // 3. Fetch shop details
//   const { data: shopData, error: shopError } = await supabase
//     .from("shops")
//     .select("*")
//     .eq("shop_id", resolvedShopId)
//     .single();

//   if (!shopError && shopData) {
//     await db.runAsync(
//       `INSERT INTO shops (shop_id, shop_name) VALUES (?, ?)
//        ON CONFLICT(shop_id) DO UPDATE SET shop_name = excluded.shop_name;`,
//       shopData.shop_id,
//       shopData.shop_name
//     );
//   }

//   // 4. Fetch product types (Corrected table & columns)
//   const { data: productTypesData, error: prodError } = await supabase
//     .from("product_types")
//     .select("*")
//     .eq("product_type_shop_id", resolvedShopId);

//   if (!prodError && productTypesData && productTypesData.length > 0) {
//     await db.withTransactionAsync(async () => {
//       for (const pt of productTypesData) {
//         await db.runAsync(
//           `INSERT INTO product_types (product_type_id, product_type_shop_id, product_type_name, product_type_is_active, synced) 
//            VALUES (?, ?, ?, 1, 1)
//            ON CONFLICT(product_type_id) DO UPDATE SET
//              product_type_shop_id = excluded.product_type_shop_id,
//              product_type_name = excluded.product_type_name,
//              product_type_is_active = 1,
//              synced = 1;`,
//           pt.product_type_id,
//           pt.product_type_shop_id,
//           pt.product_type_name
//         );
//       }
//     });
//   }

//   // 5. Fetch product variants (Corrected table target)
//   const { data: variantData, error: variantError } = await supabase
//     .from("product_variants")
//     .select("*")
//     .eq("variant_shop_id", resolvedShopId);

//   if (!variantError && variantData && variantData.length > 0) {
//     await db.withTransactionAsync(async () => {
//       for (const item of variantData) {
//         await db.runAsync(
//           `INSERT INTO product_variants (
//              variant_id, variant_product_type_id, variant_shop_id, variant_name, 
//              variant_sku, variant_buying_price, variant_selling_price, 
//              variant_current_stock, variant_unit_measure, variant_is_active, synced
//            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
//            ON CONFLICT(variant_id) DO UPDATE SET
//              variant_product_type_id = excluded.variant_product_type_id,
//              variant_shop_id = excluded.variant_shop_id,
//              variant_name = excluded.variant_name,
//              variant_sku = excluded.variant_sku,
//              variant_buying_price = excluded.variant_buying_price,
//              variant_selling_price = excluded.variant_selling_price,
//              variant_current_stock = excluded.variant_current_stock,
//              variant_unit_measure = excluded.variant_unit_measure,
//              variant_is_active = 1,
//              synced = 1;`,
//           item.variant_id,
//           item.variant_product_type_id,
//           item.variant_shop_id,
//           item.variant_name,
//           item.variant_sku || "",
//           Number(item.variant_buying_price || 0),
//           Number(item.variant_selling_price || 0),
//           Number(item.variant_current_stock || 0),
//           item.variant_unit_measure || "Kgs"
//         );
//       }
//     });
//   }

//   // 6. Fetch sale receipts & sale items
//   const { data: receiptsData, error: recError } = await supabase
//     .from("sale_receipts")
//     .select("*")
//     .eq("receipt_shop_id", resolvedShopId);

//   if (!recError && receiptsData && receiptsData.length > 0) {
//     await db.withTransactionAsync(async () => {
//       for (const r of receiptsData) {
//         await db.runAsync(
//           `INSERT INTO sale_receipts (
//              receipt_id, receipt_shop_id, receipt_staff_id, 
//              receipt_total_amount, receipt_payment_method_id, receipt_created_at, synced
//            ) VALUES (?, ?, ?, ?, ?, ?, 1)
//            ON CONFLICT(receipt_id) DO UPDATE SET
//              receipt_shop_id = excluded.receipt_shop_id,
//              receipt_staff_id = excluded.receipt_staff_id,
//              receipt_total_amount = excluded.receipt_total_amount,
//              receipt_payment_method_id = excluded.receipt_payment_method_id,
//              receipt_created_at = excluded.receipt_created_at,
//              synced = 1;`,
//           r.receipt_id,
//           r.receipt_shop_id,
//           r.receipt_staff_id,
//           Number(r.receipt_total_amount || 0),
//           Number(r.receipt_payment_method_id || 1),
//           r.receipt_created_at
//         );
//       }
//     });

//     const receiptIds = receiptsData.map((r) => r.receipt_id);

//     if (receiptIds.length > 0) {
//       const allItems: any[] = [];

//       for (let i = 0; i < receiptIds.length; i += RECEIPT_BATCH_SIZE) {
//         const batch = receiptIds.slice(i, i + RECEIPT_BATCH_SIZE);

//         const { data: batchItems, error: batchError } = await supabase
//           .from("sale_items")
//           .select("*")
//           .in("sale_item_receipt_id", batch);

//         if (batchError) {
//           console.error(
//             `[seedLocalDatabase] Failed to fetch sale_items batch ${i}–${i + RECEIPT_BATCH_SIZE}:`,
//             batchError
//           );
//           continue;
//         }

//         if (batchItems) allItems.push(...batchItems);
//       }

//       if (allItems.length > 0) {
//         await db.withTransactionAsync(async () => {
//           for (const i of allItems) {
//             await db.runAsync(
//               `INSERT INTO sale_items (
//                  sale_item_id, sale_item_receipt_id, sale_item_variant_id, 
//                  sale_item_quantity, sale_item_unit_price
//                ) VALUES (?, ?, ?, ?, ?)
//                ON CONFLICT(sale_item_id) DO UPDATE SET
//                  sale_item_receipt_id = excluded.sale_item_receipt_id,
//                  sale_item_variant_id = excluded.sale_item_variant_id,
//                  sale_item_quantity = excluded.sale_item_quantity,
//                  sale_item_unit_price = excluded.sale_item_unit_price;`,
//               i.sale_item_id,
//               i.sale_item_receipt_id,
//               i.sale_item_variant_id,
//               Number(i.sale_item_quantity || 0),
//               Number(i.sale_item_unit_price || 0)
//             );
//           }
//         });
//       }
//     }
//   }

//   return resolvedShopId;
// }



export async function seedLocalDatabase(
  userId: string,
  initialShopId: string | null = null,
  dbInstance?: SQLite.SQLiteDatabase
): Promise<string | null> {
  const db = dbInstance ?? (await getDatabase());

  // 1. Clear local tables in FK-safe order (children before parents)
  await db.execAsync(`
    DELETE FROM sale_items;
    DELETE FROM sale_receipts;
    DELETE FROM product_variants;
    DELETE FROM product_types;
    DELETE FROM categories;
    DELETE FROM staff;
    DELETE FROM shops;
    DELETE FROM staff_profiles;
    DELETE FROM deletions_outbox;
  `);

  // 2. Fetch staff profile & active staff memberships from Supabase
  const { data: profileData, error: profileError } = await supabase
    .from("staff_profiles")
    .select(`
      profile_user_id,
      profile_full_name,
      profile_phone_number,
      staff (
        staff_id,
        staff_shop_id,
        staff_role_id,
        staff_is_active,
        staff_created_at
      )
    `)
    .eq("profile_user_id", userId)
    .single();

  let resolvedShopId: string | null = initialShopId;

  if (!profileError && profileData) {
    await db.runAsync(
      `INSERT INTO staff_profiles (profile_user_id, profile_full_name, profile_phone_number)
       VALUES (?, ?, ?)
       ON CONFLICT(profile_user_id) DO UPDATE SET
         profile_full_name = excluded.profile_full_name,
         profile_phone_number = excluded.profile_phone_number;`,
      profileData.profile_user_id,
      profileData.profile_full_name,
      profileData.profile_phone_number ?? null
    );

    const rawStaff = profileData.staff;
    const staffList: any[] = Array.isArray(rawStaff)
      ? rawStaff.filter(Boolean)
      : rawStaff
      ? [rawStaff]
      : [];

    const activeStaff = initialShopId
      ? staffList.find((s: any) => s?.staff_shop_id === initialShopId && s?.staff_is_active !== false) ??
        staffList.find((s: any) => s?.staff_is_active !== false) ??
        staffList[0]
      : staffList.find((s: any) => s?.staff_is_active !== false) ?? staffList[0];

    resolvedShopId = initialShopId ?? activeStaff?.staff_shop_id ?? null;

    if (activeStaff && resolvedShopId) {
      await db.runAsync(
        `INSERT INTO staff (staff_id, staff_shop_id, staff_user_id, staff_role_id, staff_is_active, staff_created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(staff_id) DO UPDATE SET
           staff_shop_id = excluded.staff_shop_id,
           staff_user_id = excluded.staff_user_id,
           staff_role_id = excluded.staff_role_id,
           staff_is_active = excluded.staff_is_active;`,
        activeStaff.staff_id,
        resolvedShopId,
        profileData.profile_user_id,
        Number(activeStaff.staff_role_id ?? 3),
        activeStaff.staff_is_active === false ? 0 : 1,
        activeStaff.staff_created_at ?? new Date().toISOString()
      );
    }
  }

  // Persist current user & active shop in local settings
  await db.runAsync(
    `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?);`,
    "current_user_id",
    userId
  );

  if (resolvedShopId) {
    await db.runAsync(
      `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?);`,
      "active_shop_id",
      resolvedShopId
    );
  } else {
    return null;
  }

  // 3. Fetch & save shop details
  const { data: shopData, error: shopError } = await supabase
    .from("shops")
    .select("*")
    .eq("shop_id", resolvedShopId)
    .single();

  if (!shopError && shopData) {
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
      shopData.shop_id,
      shopData.shop_name,
      shopData.shop_business_email ?? null,
      shopData.shop_phone_number ?? null,
      shopData.shop_location_street ?? null,
      shopData.shop_location_city ?? null,
      shopData.shop_location_county ?? null,
      shopData.shop_location_country ?? "Kenya",
      shopData.shop_logo_url ?? null,
      shopData.shop_tax_pin ?? null,
      shopData.shop_created_at ?? new Date().toISOString(),
      shopData.shop_is_active === false ? 0 : 1
    );
  }

  // 4. Fetch & save categories
  const { data: categoriesData, error: catError } = await supabase
    .from("categories")
    .select("*")
    .eq("category_shop_id", resolvedShopId);

  if (!catError && categoriesData && categoriesData.length > 0) {
    await db.withTransactionAsync(async () => {
      for (const cat of categoriesData) {
        await db.runAsync(
          `INSERT INTO categories (
             category_id, category_shop_id, category_name, category_description, category_parent_id
           ) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(category_id) DO UPDATE SET
             category_shop_id = excluded.category_shop_id,
             category_name = excluded.category_name,
             category_description = excluded.category_description,
             category_parent_id = excluded.category_parent_id;`,
          cat.category_id,
          cat.category_shop_id,
          cat.category_name,
          cat.category_description ?? null,
          cat.category_parent_id ?? null
        );
      }
    });
  }

  // 5. Fetch & save product types
  const { data: productTypesData, error: prodError } = await supabase
    .from("product_types")
    .select("*")
    .eq("product_type_shop_id", resolvedShopId);

  if (!prodError && productTypesData && productTypesData.length > 0) {
    await db.withTransactionAsync(async () => {
      for (const pt of productTypesData) {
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
             synced = 1;`,
          pt.product_type_id,
          pt.product_type_shop_id,
          pt.product_type_category_id ?? null,
          pt.product_type_name,
          pt.product_type_brand ?? null,
          pt.product_type_image_url ?? null,
          pt.product_type_is_active === false ? 0 : 1,
          pt.product_type_created_at ?? new Date().toISOString()
        );
      }
    });
  }

  // 6. Fetch & save product variants
  const { data: variantData, error: variantError } = await supabase
    .from("product_variants")
    .select("*")
    .eq("variant_shop_id", resolvedShopId);

  if (!variantError && variantData && variantData.length > 0) {
    await db.withTransactionAsync(async () => {
      for (const item of variantData) {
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
             synced = 1;`,
          item.variant_id,
          item.variant_product_type_id,
          item.variant_shop_id,
          item.variant_sku ?? "",
          item.variant_name ?? "",
          item.variant_unit_measure ?? "Per Piece",
          Number(item.variant_buying_price || 0),
          Number(item.variant_selling_price || 0),
          Number(item.variant_current_stock || 0),
          Number(item.variant_min_stock_level ?? 5),
          item.variant_is_active === false ? 0 : 1
        );
      }
    });
  }

  // 7. Fetch & save sale receipts & sale items in batches
  const { data: receiptsData, error: recError } = await supabase
    .from("sale_receipts")
    .select("*")
    .eq("receipt_shop_id", resolvedShopId);

  if (!recError && receiptsData && receiptsData.length > 0) {
    await db.withTransactionAsync(async () => {
      for (const r of receiptsData) {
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
             synced = 1;`,
          r.receipt_id,
          r.receipt_shop_id,
          r.receipt_staff_id ?? null,
          Number(r.receipt_total_amount || 0),
          Number(r.receipt_payment_method_id || 1),
          r.receipt_created_at
        );
      }
    });

    const receiptIds = receiptsData.map((r) => r.receipt_id);
    const allItems: any[] = [];

    for (let i = 0; i < receiptIds.length; i += RECEIPT_BATCH_SIZE) {
      const batch = receiptIds.slice(i, i + RECEIPT_BATCH_SIZE);
      const { data: batchItems, error: batchError } = await supabase
        .from("sale_items")
        .select("*")
        .in("sale_item_receipt_id", batch);

      if (batchError) {
        console.error(
          `[seedLocalDatabase] Failed to fetch sale_items batch ${i}–${i + RECEIPT_BATCH_SIZE}:`,
          batchError
        );
        continue;
      }

      if (batchItems) allItems.push(...batchItems);
    }

    if (allItems.length > 0) {
      await db.withTransactionAsync(async () => {
        for (const item of allItems) {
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
            item.sale_item_id,
            item.sale_item_receipt_id,
            item.sale_item_variant_id ?? null,
            Number(item.sale_item_quantity || 0),
            Number(item.sale_item_unit_price || 0)
          );
        }
      });
    }
  }

  return resolvedShopId;
}