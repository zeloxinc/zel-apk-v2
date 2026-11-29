import * as SQLite from "expo-sqlite";

export interface PendingStock {
  /** units sold on this phone whose receipt has not reached the server yet */
  sales: number;
  /** manual stock changes on this phone not uploaded yet (can be negative) */
  adjustments: number;
}

/**
 * Stock effects that exist on this phone but not on the server yet.
 *   local stock = server stock - pending sales + pending adjustments
 * Receipts with synced <= 0 count (0 = waiting, -1 = rejected but the goods were
 * physically sold). Adjustments rejected by the server (synced = -1) do not count.
 */
export async function getPendingStock(
  db: SQLite.SQLiteDatabase
): Promise<Map<string, PendingStock>> {
  const map = new Map<string, PendingStock>();
  const entry = (id: string): PendingStock => {
    let e = map.get(id);
    if (!e) {
      e = { sales: 0, adjustments: 0 };
      map.set(id, e);
    }
    return e;
  };

  const sales = await db.getAllAsync<{ variant_id: string; qty: number }>(
    `SELECT i.sale_item_variant_id AS variant_id, SUM(i.sale_item_quantity) AS qty
       FROM sale_items i
       JOIN sale_receipts r ON r.receipt_id = i.sale_item_receipt_id
      WHERE r.synced <= 0 AND i.sale_item_variant_id IS NOT NULL
      GROUP BY i.sale_item_variant_id`
  );
  for (const s of sales) entry(s.variant_id).sales = Number(s.qty) || 0;

  const adjustments = await db.getAllAsync<{ variant_id: string; delta: number }>(
    `SELECT adjustment_variant_id AS variant_id, SUM(adjustment_delta) AS delta
       FROM stock_adjustments
      WHERE synced = 0
      GROUP BY adjustment_variant_id`
  );
  for (const a of adjustments) entry(a.variant_id).adjustments = Number(a.delta) || 0;

  return map;
}

/** What the stock on this phone should read, given the server's number. */
export function expectedLocalStock(serverStock: number, pending?: PendingStock): number {
  return Math.max(0, Math.trunc(serverStock) - (pending?.sales ?? 0) + (pending?.adjustments ?? 0));
}

/**
 * Errors with a SQLSTATE code are answers from the database (the row is bad,
 * retrying will not help). Network failures have no code and must be retried
 * later, so callers should rethrow those.
 */
export function isPermanentError(error: { code?: string | null } | null | undefined): boolean {
  const code = error?.code ?? "";
  return /^(22|23|42|P0)/.test(code);
}