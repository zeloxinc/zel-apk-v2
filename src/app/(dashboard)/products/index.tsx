import { View } from "react-native";
import { MobilePageHeader } from "@/components/header";
import { ProductsScreen } from "@/components/products/products-screen";
import { useCurrentStaff } from "@/lib/hooks/use-current-staff";

export default function ProductsRoute() {
  // The real shop of the signed-in staff member (this used to read mock-data)
  const { staff, loading } = useCurrentStaff();

  return (
    <View className="flex-1">
      <MobilePageHeader title="Products" />
      {!loading && staff.shopId ? <ProductsScreen shopId={staff.shopId} /> : null}
    </View>
  );
}