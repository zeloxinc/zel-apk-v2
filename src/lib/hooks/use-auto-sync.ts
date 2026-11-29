import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { getDatabase } from "@/lib/sqlite/db";
import { executeTwoWaySync, executeUplinkOnly } from "@/lib/sqlite/sync";

const UPLINK_EVERY_MS = 60 * 1000; // cheap: does nothing when nothing is waiting
const FULL_SYNC_MIN_GAP_MS = 5 * 60 * 1000; // full download at most every 5 minutes

/**
 * Keeps this phone in step with the server without the user pressing "Sync Data".
 * Offline attempts fail quietly and are retried on the next tick.
 * Mount it ONCE, in the dashboard layout, and only while a staff member is signed in.
 */
export function useAutoSync(enabled: boolean) {
  const lastFullSync = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const fullSync = async () => {
      if (Date.now() - lastFullSync.current < FULL_SYNC_MIN_GAP_MS) return;
      try {
        const result = await executeTwoWaySync(await getDatabase());
        if (result.success) lastFullSync.current = Date.now();
      } catch {
        // offline: try again later
      }
    };

    const uplink = async () => {
      try {
        await executeUplinkOnly(await getDatabase());
      } catch {
        // offline: try again later
      }
    };

    fullSync();
    const timer = setInterval(uplink, UPLINK_EVERY_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") fullSync();
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [enabled]);
}