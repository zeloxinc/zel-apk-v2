import { useCallback, useEffect, useRef, useState } from "react";
import { db, getDatabase } from "@/lib/sqlite/db";
import { getActiveStaff, normalizeRole, type StaffRole } from "@/lib/sqlite/session";
import { executeTwoWaySync } from "@/lib/sqlite/sync";
import { listStaffInvites, type StaffInvite } from "@/lib/staff/staff-actions";

export interface StaffMember {
  staff_id: string;
  staff_user_id: string;
  full_name: string;
  phone: string | null;
  role: StaffRole;
  role_name: string;
  is_active: boolean;
  is_me: boolean;
}

interface RawMember {
  staff_id: string;
  staff_user_id: string;
  staff_is_active: number;
  role_name: string | null;
  profile_full_name: string | null;
  profile_phone_number: string | null;
}

const ROLE_ORDER: Record<StaffRole, number> = { owner: 0, manager: 1, cashier: 2 };

/**
 * Everyone in the active shop, read from the phone (works offline).
 * The list is filled by the normal sync, so a person who just joined shows up after
 * `refresh()` (a full sync) or the next automatic sync.
 */
export function useStaffList() {
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [me, setMe] = useState<{ staffId: string; shopId: string; role: StaffRole } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const loadedOnce = useRef(false);

  const reload = useCallback(async () => {
    if (!loadedOnce.current) setLoading(true);
    try {
      const active = await getActiveStaff();
      if (!active) {
        setMembers([]);
        setMe(null);
        return;
      }

      const rows = await db.selectAll<RawMember>(
        `SELECT s.staff_id, s.staff_user_id, s.staff_is_active,
                COALESCE(sr.role_name,
                         CASE s.staff_role_id WHEN 1 THEN 'Owner' WHEN 2 THEN 'Admin' ELSE 'Cashier' END
                ) AS role_name,
                sp.profile_full_name, sp.profile_phone_number
           FROM staff s
           LEFT JOIN staff_profiles sp ON sp.profile_user_id = s.staff_user_id
           LEFT JOIN staff_roles sr ON sr.role_id = s.staff_role_id
          WHERE s.staff_shop_id = ?`,
        [active.staff_shop_id]
      );

      const list: StaffMember[] = rows.map((r) => ({
        staff_id: r.staff_id,
        staff_user_id: r.staff_user_id,
        full_name: r.profile_full_name || "Unnamed",
        phone: r.profile_phone_number,
        role: normalizeRole(r.role_name),
        role_name: r.role_name ?? "Cashier",
        is_active: r.staff_is_active !== 0,
        is_me: r.staff_user_id === active.staff_user_id,
      }));

      // Active first, then owner > admin > cashier, then by name
      list.sort(
        (a, b) =>
          Number(b.is_active) - Number(a.is_active) ||
          ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
          a.full_name.localeCompare(b.full_name)
      );

      setMembers(list);
      setMe({ staffId: active.staff_id, shopId: active.staff_shop_id, role: active.role });
    } catch (error) {
      console.error("Failed to load staff list:", error);
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  /** Full sync (upload, then download), then re-read the list. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const result = await executeTwoWaySync(await getDatabase());
      if (result.error) setRefreshError("Could not reach the server. Showing the last saved list.");
      await reload();
    } finally {
      setRefreshing(false);
    }
  }, [reload]);

  return { members, me, loading, refreshing, refreshError, reload, refresh };
}

/** Active invite codes of the shop (needs internet; owner/admin only). */
export function useStaffInvites(shopId: string | null, enabled: boolean) {
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!shopId || !enabled) return;
    setLoading(true);
    setError(null);
    try {
      setInvites(await listStaffInvites(shopId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load invites.");
    } finally {
      setLoading(false);
    }
  }, [shopId, enabled]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { invites, loading, error, reload, setInvites };
}