import * as SQLite from "expo-sqlite";
import { supabase } from "@/lib/db/supabase";
import { getActiveStaff } from "@/lib/sqlite/session";
import { seedLocalDatabase } from "@/lib/sqlite/fetchAllData";
import { uplinkInventory } from "./syncmodules/uplinkInventory";
import { uplinkStockAdjustments } from "./syncmodules/uplinkStock";
import { uplinkSales } from "./syncmodules/uplinkSales";

export interface SyncResult {
  success: boolean;
  uploaded: number;
  downloaded: number;
  /** rows still waiting to be uploaded after this run */
  pending: number;
  error?: string;
}

/** Rows that exist only on this phone. Sign-out must not discard them. */
export async function getPendingSyncCount(db: SQLite.SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT
       (SELECT COUNT(*) FROM product_types    WHERE synced = 0) +
       (SELECT COUNT(*) FROM product_variants WHERE synced = 0) +
       (SELECT COUNT(*) FROM sale_receipts    WHERE synced <= 0) +
       (SELECT COUNT(*) FROM stock_adjustments WHERE synced = 0) +
       (SELECT COUNT(*) FROM deletions_outbox) AS n`
  );
  return Number(row?.n ?? 0);
}

// Syncs never overlap. A full sync asked for while an upload-only run is busy
// waits for it; asking for the same kind twice returns the run already in progress.
let tail: Promise<void> = Promise.resolve();
const active = new Map<"full" | "up", Promise<SyncResult>>();

function once(kind: "full" | "up", task: () => Promise<SyncResult>): Promise<SyncResult> {
  const existing = active.get(kind);
  if (existing) return existing;

  const run = tail.then(task);
  tail = run.then(
    () => undefined,
    () => undefined
  );
  const tracked = run.finally(() => {
    active.delete(kind);
  });
  active.set(kind, tracked);
  return tracked;
}

async function uploadAll(db: SQLite.SQLiteDatabase) {
  // Order matters: products before the stock changes and sales that point at them.
  const inventory = await uplinkInventory(supabase, db);
  const stock = await uplinkStockAdjustments(supabase, db);
  const sales = await uplinkSales(supabase, db);
  return {
    uploaded: inventory + stock + sales.uploaded,
    hasValidationFailure: sales.hasValidationFailure,
  };
}

/** Upload, then download. Used by the Settings button, app start and sign-out. */
export function executeTwoWaySync(db: SQLite.SQLiteDatabase): Promise<SyncResult> {
  return once("full", async () => {
    let uploaded = 0;
    const stats = { downloaded: 0 };

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const staff = await getActiveStaff();

      if (!session?.user || !staff) {
        console.warn("[Sync Stopped] No signed-in user / active shop.");
        return { success: false, uploaded: 0, downloaded: 0, pending: 0, error: "Not signed in" };
      }

      // 1. UP first: the server must know about local sales and stock changes
      //    before we read its numbers back.
      const up = await uploadAll(db);
      uploaded = up.uploaded;

      // 2. DOWN: refresh everything for this shop. The seed keeps rows with local
      //    changes and subtracts still-pending sales from the server stock.
      await seedLocalDatabase(staff.staff_user_id, staff.staff_shop_id, db, stats);

      const pending = await getPendingSyncCount(db);
      return {
        success: !up.hasValidationFailure && pending === 0,
        uploaded,
        downloaded: stats.downloaded,
        pending,
      };
    } catch (error) {
      console.error("[Sync Failure]", error);
      return {
        success: false,
        uploaded,
        downloaded: stats.downloaded,
        pending: await getPendingSyncCount(db).catch(() => -1),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

/** Cheap background upload (no download). Safe to call often. */
export function executeUplinkOnly(db: SQLite.SQLiteDatabase): Promise<SyncResult> {
  return once("up", async () => {
    try {
      if ((await getPendingSyncCount(db)) === 0) {
        return { success: true, uploaded: 0, downloaded: 0, pending: 0 };
      }
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user) {
        return { success: false, uploaded: 0, downloaded: 0, pending: 0, error: "Not signed in" };
      }

      const up = await uploadAll(db);
      const pending = await getPendingSyncCount(db);
      return {
        success: !up.hasValidationFailure && pending === 0,
        uploaded: up.uploaded,
        downloaded: 0,
        pending,
      };
    } catch (error) {
      return {
        success: false,
        uploaded: 0,
        downloaded: 0,
        pending: await getPendingSyncCount(db).catch(() => -1),
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}