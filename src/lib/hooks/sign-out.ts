import { supabase } from "@/lib/db/supabase";
import { getDatabase, runExclusive, wipeAllTables } from "@/lib/sqlite/db";
import { executeTwoWaySync, getPendingSyncCount } from "@/lib/sqlite/sync";

interface SignOutOptions {
  /** Sign out even if some data could not be uploaded. That data is LOST. */
  force?: boolean;
}

/**
 * Signs the user out and clears this phone's local data.
 *
 * Existing calls such as signOut(db) or signOut(db, { force: true }) keep working;
 * the first argument is ignored (the real database is used), because the old code
 * handed a query helper to a function that needs the raw SQLite connection.
 *
 * Errors you can catch:
 *   SYNC_PHASE_FAILED / SYNC_VALIDATION_FAILED : something is still unsent. Ask the user,
 *                                                then retry with { force: true } to discard it.
 *   DB_PURGE_PHASE_FAILED                      : local cleanup failed.
 */
export async function signOut(_legacyDb?: unknown, options: SignOutOptions = { force: false }) {
  const database = await getDatabase();
  let uploaded = 0;
  let downloaded = 0;

  if (!options.force) {
    // 1. Push everything this phone has that the server does not
    const result = await executeTwoWaySync(database);
    uploaded = result.uploaded;
    downloaded = result.downloaded;

    // 2. Do not delete the local database while unsent sales or edits remain
    const pending = await getPendingSyncCount(database);
    if (pending > 0) {
      console.error(`[SignOut] ${pending} unsent record(s) remain. Sign-out cancelled.`);
      throw new Error(result.error ? "SYNC_PHASE_FAILED" : "SYNC_VALIDATION_FAILED");
    }
  }

  // 3. End the cloud session (a failure here must not trap the user)
  try {
    const { error } = await supabase.auth.signOut();
    if (error) console.error("Supabase rejected the sign-out request:", error);
  } catch (err) {
    console.error("Remote sign-out failed:", err);
  }

  // 4. Clear user data but KEEP staff_roles and payment_methods. They are fixed lookup
  //    tables that are only created at app start, so wiping them would turn every next
  //    login in the same app session into a role-less user.
  try {
    await runExclusive(async () => {
      await database.execAsync("PRAGMA foreign_keys = OFF;");
      try {
        await wipeAllTables(database);
      } finally {
        await database.execAsync("PRAGMA foreign_keys = ON;");
      }
    });
    await database.execAsync("VACUUM;");
  } catch (dbError) {
    console.error("SQLite cache purge failed:", dbError);
    throw new Error("DB_PURGE_PHASE_FAILED");
  }

  return { uploaded, downloaded };
}