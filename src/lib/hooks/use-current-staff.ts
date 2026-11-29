import { useEffect, useState } from "react";
import { getActiveStaff, type StaffRole } from "@/lib/sqlite/session";

export type { StaffRole };

export interface CurrentStaff {
  id: string;
  name: string;
  role: StaffRole;
  shopId: string;
  userId: string;
}

const EMPTY_STAFF: CurrentStaff = {
  id: "",
  name: "Shop User",
  role: "cashier", // least privilege until the real role is known
  shopId: "",
  userId: "",
};

export function useCurrentStaff() {
  const [staff, setStaff] = useState<CurrentStaff>(EMPTY_STAFF);
  const [loading, setLoading] = useState(true);
  // false = nobody is signed in to a shop on this phone
  const [found, setFound] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const active = await getActiveStaff();
        if (cancelled) return;

        if (active) {
          setStaff({
            id: active.staff_id,
            name: active.full_name || "Shop User",
            role: active.role,
            shopId: active.staff_shop_id,
            userId: active.staff_user_id,
          });
          setFound(true);
        } else {
          setFound(false);
        }
      } catch (error) {
        console.error("Failed to load current staff from SQLite:", error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return { staff, loading, found };
}