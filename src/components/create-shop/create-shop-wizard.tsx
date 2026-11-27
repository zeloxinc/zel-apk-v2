import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Text } from "@/components/ui/text";
import { StepShopName } from "./step-shop-name";
import { StepContact } from "./step-contact";
import { StepLocation } from "./step-location";
import { StepSampleProducts } from "./step-sample-products";
import { CreateShopLoading } from "./create-shop-loading";

import { supabase } from "@/lib/db/supabase";
import { db,  } from "@/lib/sqlite/db";
import { seedLocalDatabase } from "@/lib/sqlite/fetchAllData";

type WizardStep = 1 | 2 | 3 | 4;

export function CreateShopWizard() {
  const router = useRouter();

  const [step, setStep] = useState<WizardStep>(1);
  const [shopName, setShopName] = useState("");
  const [phone, setPhone] = useState("");
  const [businessEmail, setBusinessEmail] = useState("");
  const [county, setCounty] = useState("");
  const [city, setCity] = useState("");
  const [street, setStreet] = useState("");
  const [loadSamples, setLoadSamples] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadStep, setLoadStep] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const bump = (n: WizardStep) => setStep(n);

  async function handleCreate() {
      setIsLoading(true);
      setError(null);
  
      try {
        const { data: authData, error: authError } = await supabase.auth.getUser();
        let userId = authData?.user?.id ?? null;
  
        if (!userId) {
          const localProfile = await db.selectFirst<{ profile_user_id: string }>(
            "SELECT profile_user_id FROM staff_profiles LIMIT 1"
          );
          userId = localProfile?.profile_user_id ?? null;
        }
  
        if (authError || !userId) {
          // todo db.execAsync note defined in types
          await db.execAsync(`
            DELETE FROM sale_items;
            DELETE FROM sale_receipts;
            DELETE FROM product_variants;
            DELETE FROM product_types;
            DELETE FROM categories;
            DELETE FROM staff;
            DELETE FROM shops;
            DELETE FROM staff_profiles;
            DELETE FROM settings;
            DELETE FROM deletions_outbox;
          `);
          router.replace("/(auth)/login");
          throw new Error("User session not found. Please log in again.");
        }
  
        // Step 0: Create shop on Supabase
        setLoadStep(0);
        const { data: shopData, error: shopError } = await supabase
          .from("shops")
          .insert({
            shop_name: shopName.trim(),
            shop_phone_number: phone.trim() || null,
            shop_business_email: businessEmail.trim().toLowerCase() || null,
            shop_location_county: county.trim() || null,
            shop_location_city: city.trim() || null,
            shop_location_street: street.trim() || null,
            shop_location_country: "Kenya",
          })
          .select("shop_id")
          .single();
  
        if (shopError || !shopData) {
          throw new Error(shopError?.message || "Failed to create shop in Supabase.");
        }
  
        const newShopId = shopData.shop_id;
  
        // Step 1: Assign user as Owner in Supabase staff table
        setLoadStep(1);
        const { data: roleData } = await supabase
          .from("staff_roles")
          .select("role_id")
          .eq("role_name", "Owner")
          .single();
  
        const ownerRoleId = roleData?.role_id ?? 1;
  
        const { error: staffError } = await supabase.from("staff").insert({
          staff_shop_id: newShopId,
          staff_user_id: userId,
          staff_role_id: ownerRoleId,
          staff_is_active: true,
        });
  
        if (staffError) {
          throw new Error(`Failed to assign shop owner: ${staffError.message}`);
        }
  
        // Step 2: Seed Supabase sample data if requested
        setLoadStep(2);
        if (loadSamples) {
          const { error: rpcError } = await supabase.rpc(
            "load_sample_products_for_shop",
            { target_shop_id: newShopId }
          );
  
          if (rpcError) {
            console.error("RPC Error seeding sample products:", rpcError);
            throw new Error(`Failed to seed sample products: ${rpcError.message}`);
          }
        }
  
        await new Promise((r) => setTimeout(r, 300));
  
        // Step 3: Fetch all newly created data (including samples) into local SQLite
        setLoadStep(3);
        await seedLocalDatabase(userId, newShopId);
  
        // Navigate to the dashboard replacing the stack so user can't navigate back
        router.replace("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
        setIsLoading(false);
      }
  }
  
  if (isLoading) return <CreateShopLoading currentStep={loadStep} />;

  return (
    <View className="flex-1 bg-white">
      {error && (
        <View className="px-6 pt-4">
          <Text className="text-[13px] text-red-500 font-secondary">{error}</Text>
        </View>
      )}

      {step === 1 && (
        <StepShopName shopName={shopName} setShopName={setShopName} onNext={() => bump(2)} />
      )}
      {step === 2 && (
        <StepContact
          phone={phone}
          setPhone={setPhone}
          businessEmail={businessEmail}
          setBusinessEmail={setBusinessEmail}
          onNext={() => bump(3)}
        />
      )}
      {step === 3 && (
        <StepLocation
          county={county}
          setCounty={setCounty}
          city={city}
          setCity={setCity}
          street={street}
          setStreet={setStreet}
          onNext={() => bump(4)}
        />
      )}
      {step === 4 && (
        <StepSampleProducts
          loadSamples={loadSamples}
          setLoadSamples={setLoadSamples}
          onSubmit={handleCreate}
          isLoading={isLoading}
        />
      )}
    </View>
  );
}