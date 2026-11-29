import { db } from "@/lib/sqlite/db";

export type StaffRole = "owner" | "manager" | "cashier";

export interface ActiveStaff {
  staff_id: string;
  staff_shop_id: string;
  staff_user_id: string;
  role: StaffRole;
  role_name: string;
  full_name: string;
}

interface RawActiveStaff {
  staff_id: string;
  staff_shop_id: string;
  staff_user_id: string;
  role_name: string | null;
  profile_full_name: string | null;
}

/** Unknown or missing roles fall back to the LEAST privileged one. */
export function normalizeRole(roleName: string | null | undefined): StaffRole {
  const r = (roleName ?? "").trim().toLowerCase();
  if (r === "owner") return "owner";
  if (r === "admin" || r === "manager") return "manager";
  return "cashier";
}

/**
 * The staff row of the LOGGED-IN user in the ACTIVE shop.
 * Never use "first active staff row": the local staff table holds every
 * staff member of the shop, not only the current user.
 */
export async function getActiveStaff(): Promise<ActiveStaff | null> {
  const row = await db.selectFirst<RawActiveStaff>(
    `SELECT s.staff_id,
            s.staff_shop_id,
            s.staff_user_id,
            COALESCE(
              sr.role_name,
              CASE s.staff_role_id WHEN 1 THEN 'Owner' WHEN 2 THEN 'Admin' ELSE 'Cashier' END
            ) AS role_name,
            sp.profile_full_name
       FROM staff s
       JOIN settings cu ON cu.key = 'current_user_id' AND cu.value = s.staff_user_id
       JOIN settings sh ON sh.key = 'active_shop_id'  AND sh.value = s.staff_shop_id
       LEFT JOIN staff_roles sr ON sr.role_id = s.staff_role_id
       LEFT JOIN staff_profiles sp ON sp.profile_user_id = s.staff_user_id
      WHERE s.staff_is_active = 1
      LIMIT 1`
  );

  if (!row) return null;

  return {
    staff_id: row.staff_id,
    staff_shop_id: row.staff_shop_id,
    staff_user_id: row.staff_user_id,
    role: normalizeRole(row.role_name),
    role_name: row.role_name ?? "Cashier",
    full_name: row.profile_full_name ?? "",
  };
}

export async function getActiveShopId(): Promise<string | null> {
  return (await getActiveStaff())?.staff_shop_id ?? null;
}

export function canManageProducts(role: StaffRole): boolean {
  return role === "owner" || role === "manager";
}