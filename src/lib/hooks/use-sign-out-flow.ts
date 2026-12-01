import { Alert } from "react-native";
import { useRouter } from "expo-router";
import { signOut } from "@/lib/hooks/sign-out";

/**
 * The full log-out flow in one place (used by Settings and by the POS account menu):
 * confirm, upload unsent data, and if something could not be uploaded, warn before
 * discarding it. Call `confirmSignOut()` from a button.
 */
export function useSignOutFlow() {
  const router = useRouter();

  const attempt = async (force: boolean): Promise<void> => {
    try {
      await signOut(undefined, { force });
      router.replace("/(auth)/login");
    } catch (err) {
      const code = err instanceof Error ? err.message : "";

      if (!force && (code === "SYNC_PHASE_FAILED" || code === "SYNC_VALIDATION_FAILED")) {
        Alert.alert(
          "Some data has not been uploaded",
          code === "SYNC_PHASE_FAILED"
            ? "We could not reach the server. If you log out now, sales and changes that have not been uploaded will be lost."
            : "Some sales or changes were rejected by the server. If you log out now they will be lost.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Log Out Anyway", style: "destructive", onPress: () => attempt(true) },
          ]
        );
      } else {
        Alert.alert("Sign out failed", "Could not complete the sign out. Please try again.");
      }
    }
  };

  const confirmSignOut = () => {
    Alert.alert(
      "Log Out",
      "Your unsent sales and changes are uploaded first. Then this phone's data is cleared.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Log Out", style: "destructive", onPress: () => attempt(false) },
      ]
    );
  };

  return { confirmSignOut };
}