import { supabase } from "@/lib/db/supabase";
import { db } from "@/lib/sqlite/db";
import { seedLocalDatabase } from "@/lib/sqlite/fetchAllData";

export type AuthTargetRoute = "/" | "/(auth)/login" | "/(auth)/choose-path";

interface SettingRow {
  value: string | null;
}

/**
 * Returns the active shop id from LOCAL data only (works offline), or null.
 * A shop only counts if BOTH the staff row and the shops row exist locally.
 */
async function resolveLocalShopId(userId: string): Promise<string | null> {
  const rows = await db.selectAll<{ staff_shop_id: string }>(
    `SELECT s.staff_shop_id
       FROM staff s
       JOIN shops sh ON sh.shop_id = s.staff_shop_id
      WHERE s.staff_user_id = ? AND s.staff_is_active = 1`,
    [userId]
  );
  if (rows.length === 0) return null;

  const saved = await db.selectFirst<SettingRow>(
    `SELECT value FROM settings WHERE key = 'active_shop_id' LIMIT 1`
  );
  const preferred = saved?.value?.trim();

  const resolved =
    preferred && rows.some((r) => r.staff_shop_id === preferred)
      ? preferred
      : rows[0].staff_shop_id;

  // Keep the setting consistent with what we resolved.
  if (resolved !== preferred) {
    await db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('active_shop_id', ?)`, [
      resolved,
    ]);
  }
  return resolved;
}

async function localProfileExists(userId: string): Promise<boolean> {
  const row = await db.selectFirst<{ profile_user_id: string }>(
    `SELECT profile_user_id FROM staff_profiles WHERE profile_user_id = ? LIMIT 1`,
    [userId]
  );
  return !!row;
}

export async function checkAuthStatus(): Promise<AuthTargetRoute> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.user) return "/(auth)/login";
    const userId = session.user.id;

    // 1. Normal case: local data is complete, no network needed.
    const localShopId = await resolveLocalShopId(userId);
    if (localShopId) return "/";

    // 2. Session exists but local data has no usable shop. This is either a brand-new
    //    account (no shop yet) or a wiped / half-seeded local DB. Ask the server
    //    before sending an existing owner to "Create a Shop" (that would duplicate it).
    try {
      const seededShopId = await seedLocalDatabase(userId);
      return seededShopId ? "/" : "/(auth)/choose-path";
    } catch (seedError) {
      console.warn("[checkAuthStatus] recovery seed failed (offline?):", seedError);
      // Offline: a known local profile means a legit new account, otherwise re-login.
      return (await localProfileExists(userId)) ? "/(auth)/choose-path" : "/(auth)/login";
    }
  } catch (error) {
    console.error("[checkAuthStatus] Error reading local auth state:", error);
    return "/(auth)/login";
  }
}