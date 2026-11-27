import { supabase } from "@/lib/db/supabase";
import { db } from "@/lib/sqlite/db";

export type AuthTargetRoute = "/" | "/(auth)/login" | "/(auth)/choose-path";

interface ActiveShopRow {
  staff_shop_id: string;
}

interface SettingRow {
  value: string | null;
}

export async function checkAuthStatus(): Promise<AuthTargetRoute> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.user) {
      return "/(auth)/login";
    }

    const userId = session.user.id;

    // 1. Confirm user profile exists locally for this authenticated user
    const profile = await db.selectFirst<{ profile_user_id: string }>(
      `SELECT profile_user_id FROM staff_profiles WHERE profile_user_id = ? LIMIT 1`,
      [userId]
    );

    if (!profile) {
      return "/(auth)/choose-path";
    }

    // 2. Check if there is a preferred active_shop_id in settings that matches an active staff row
    const savedShopSetting = await db.selectFirst<SettingRow>(
      `SELECT value FROM settings WHERE key = 'active_shop_id' LIMIT 1`
    );

    const activeStaffRows = await db.selectAll<ActiveShopRow>(
      `SELECT staff_shop_id FROM staff WHERE staff_user_id = ? AND staff_is_active = 1`,
      [userId]
    );

    if (activeStaffRows.length === 0) {
      return "/(auth)/choose-path";
    }

    const preferredShopId = savedShopSetting?.value?.trim();
    const hasPreferredShop =
      preferredShopId &&
      activeStaffRows.some((row) => row.staff_shop_id === preferredShopId);

    const resolvedShopId = hasPreferredShop
      ? preferredShopId
      : activeStaffRows[0].staff_shop_id;

    if (resolvedShopId && resolvedShopId.trim().length > 0) {
      return "/";
    }

    return "/(auth)/choose-path";
  } catch (error) {
    console.error("[checkAuthStatus] Error reading local auth state:", error);
    return "/(auth)/login";
  }
}