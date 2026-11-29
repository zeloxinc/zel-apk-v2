import { View } from "react-native";
import { Redirect, Slot, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { MobileNav } from "../../components/navigation/MobileNav";
import { TabletNav } from "../../components/navigation/TabletNav";
import { useCurrentStaff } from "@/lib/hooks/use-current-staff";
import { useAutoSync } from "@/lib/hooks/use-auto-sync";
import { canAccess, homeFor } from "@/lib/navigation/permissions";
import { navRoleFor } from "@/lib/navigation/role-navigation";

const HIDDEN_NAV_ROUTES = ["/sales/pos"];

export default function DashboardLayout() {
  const pathname = usePathname();
  const { staff, loading, found } = useCurrentStaff();

  // Upload sales in the background and refresh data when the app comes back
  useAutoSync(!loading && found);

  // Wait for the role before showing anything, otherwise a cashier would see
  // the owner screens for a moment.
  if (loading) return <View className="flex-1 bg-background" />;

  // Nobody is signed in to a shop on this phone
  if (!found) return <Redirect href="/(auth)/login" />;

  // Route guard: a cashier can't reach owner screens by deep link or typed route either
  if (!canAccess(staff.role, pathname)) {
    return <Redirect href={homeFor(staff.role) as any} />;
  }

  const navRole = navRoleFor(staff.role);
  const hideNav = HIDDEN_NAV_ROUTES.some((route) => pathname.startsWith(route));

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" hidden={false} />
      <View className="flex-1 bg-background">
        {!hideNav && <TabletNav role={navRole} />}
        <Slot />
        {!hideNav && <MobileNav role={navRole} />}
      </View>
    </SafeAreaProvider>
  );
}