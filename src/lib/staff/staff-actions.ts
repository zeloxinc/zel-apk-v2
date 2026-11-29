import { supabase } from "@/lib/db/supabase";
import { db } from "@/lib/sqlite/db";

/**
 * Staff changes are ONLINE-only on purpose: they decide who may enter the shop, so the
 * server (not this phone) is the authority. Each action calls a Supabase function that
 * checks the caller's role, then the local copy is updated so the screen reacts at once.
 */

export interface StaffInvite {
  invite_id: string;
  invite_code: string;
  expires_at: string;
  created_at?: string;
}

// Local role ids (fixed lookup table): 1 = Owner, 2 = Admin, 3 = Cashier
const LOCAL_ROLE_IDS = { Admin: 2, Cashier: 3 } as const;

type PgError = { message: string; code?: string | null };

/** A readable message. Failures without a SQLSTATE code are almost always no connection. */
function toError(error: PgError): Error {
  if (!error.code && /network|fetch|timeout|internet/i.test(error.message)) {
    return new Error("No internet connection. Staff changes need to be made online.");
  }
  return new Error(error.message || "Something went wrong.");
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  let result: { data: unknown; error: PgError | null };
  try {
    result = await supabase.rpc(fn, args);
  } catch (err) {
    // supabase-js normally returns errors, but a dropped connection can throw
    throw toError({ message: err instanceof Error ? err.message : String(err) });
  }
  if (result.error) throw toError(result.error);
  return result.data as T;
}

export async function createStaffInvite(shopId: string): Promise<StaffInvite> {
  return rpc<StaffInvite>("create_staff_invite", { p_shop_id: shopId });
}

export async function listStaffInvites(shopId: string): Promise<StaffInvite[]> {
  const rows = await rpc<StaffInvite[] | null>("list_staff_invites", { p_shop_id: shopId });
  return rows ?? [];
}

export async function revokeStaffInvite(inviteId: string): Promise<void> {
  await rpc<boolean>("revoke_staff_invite", { p_invite_id: inviteId });
}

export async function setStaffActive(staffId: string, active: boolean): Promise<void> {
  await rpc<boolean>("set_staff_active", { p_staff_id: staffId, p_active: active });
  await db.run("UPDATE staff SET staff_is_active = ? WHERE staff_id = ?", [active ? 1 : 0, staffId]);
}

export async function setStaffRole(staffId: string, roleName: "Admin" | "Cashier"): Promise<void> {
  await rpc<boolean>("set_staff_role", { p_staff_id: staffId, p_role_name: roleName });
  await db.run("UPDATE staff SET staff_role_id = ? WHERE staff_id = ?", [
    LOCAL_ROLE_IDS[roleName],
    staffId,
  ]);
}

/**
 * Updates the signed-in user's own name and phone on the server, then locally.
 * (The old screen only changed a local table that did not exist, so nothing was saved.)
 * `phone` is the full "+254..." number, or null to clear it.
 */
export async function updateMyProfile(
  userId: string,
  values: { fullName: string; phone: string | null }
): Promise<void> {
  const { data, error } = await supabase
    .from("staff_profiles")
    .update({
      profile_full_name: values.fullName,
      profile_phone_number: values.phone,
    })
    .eq("profile_user_id", userId)
    .select("profile_user_id");

  if (error) throw toError(error);
  if (!data || data.length === 0) {
    throw new Error("Your profile could not be updated on the server.");
  }

  await db.run(
    `UPDATE staff_profiles
        SET profile_full_name = ?, profile_phone_number = ?
      WHERE profile_user_id = ?`,
    [values.fullName, values.phone, userId]
  );

  // Keep the sign-up details in step (they are used if the profile is ever re-created)
  supabase.auth
    .updateUser({ data: { full_name: values.fullName, phone_number: values.phone } })
    .catch(() => {});
}