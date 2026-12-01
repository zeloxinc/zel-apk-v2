import { useEffect, useState } from "react";
import { Modal, View, Text, Pressable } from "react-native";
import { useRouter } from "expo-router";
import { Receipt, Settings, LogOut } from "lucide-react-native";
import { BoringAvatar } from "../boring-avatar";
import { db, getDatabase } from "@/lib/sqlite/db";
import { getPendingSyncCount } from "@/lib/sqlite/sync";
import { useCurrentStaff } from "@/lib/hooks/use-current-staff";
import { useSignOutFlow } from "@/lib/hooks/use-sign-out-flow";

const BRANDING_PALETTE = ["#f00065", "#fa9f43", "#f9fad2", "#262324", "#b3dbc8"];

interface Props {
  open: boolean;
  onClose: () => void;
}

function MenuRow({
  icon,
  label,
  onPress,
  destructive,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  destructive?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: "#f4f4f5" }}
      className="flex-row items-center gap-3 px-4 h-14 rounded-xl border border-neutral-200 bg-white"
    >
      {icon}
      <Text
        className={`text-[15px] font-secondary ${destructive ? "text-red-600" : "text-neutral-900"}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Account sheet opened from the avatar in the POS header (cashiers have no other menu there). */
export function PosAccountMenu({ open, onClose }: Props) {
  const router = useRouter();
  const { staff } = useCurrentStaff();
  const { confirmSignOut } = useSignOutFlow();
  const [shopName, setShopName] = useState("");
  const [pending, setPending] = useState(0);

  useEffect(() => {
    if (!open || !staff.shopId) return;
    let cancelled = false;

    (async () => {
      try {
        const shop = await db.selectFirst<{ shop_name: string }>(
          "SELECT shop_name FROM shops WHERE shop_id = ? LIMIT 1",
          [staff.shopId]
        );
        const count = await getPendingSyncCount(await getDatabase());
        if (!cancelled) {
          setShopName(shop?.shop_name ?? "");
          setPending(count);
        }
      } catch {
        // the menu still works without these two lines
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, staff.shopId]);

  const go = (path: string) => {
    onClose();
    router.push(path as any);
  };

  const logout = () => {
    onClose();
    // let the sheet finish closing first; an Alert opened over a closing Modal can fail on iOS
    setTimeout(confirmSignOut, 250);
  };

  const roleLabel = staff.role === "owner" ? "Owner" : staff.role === "manager" ? "Admin" : "Cashier";

  return (
    <Modal visible={open} animationType="slide" transparent onRequestClose={onClose}>
      <View className="flex-1 justify-end">
        <Pressable className="absolute inset-0 bg-black/40" onPress={onClose} />

        <View className="bg-white rounded-t-2xl px-5 pt-4 pb-8 gap-4">
          <View className="self-center w-10 h-1 rounded-full bg-neutral-200" />

          <View className="flex-row items-center gap-3">
            <View className="rounded-full overflow-hidden border border-neutral-200 bg-white size-14 items-center justify-center">
              <BoringAvatar size={52} name={staff.name} colors={BRANDING_PALETTE} />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-lg font-heading text-neutral-900" numberOfLines={1}>
                {staff.name}
              </Text>
              <Text className="text-xs font-primary text-neutral-500" numberOfLines={1}>
                {roleLabel}
                {shopName ? ` · ${shopName}` : ""}
              </Text>
            </View>
          </View>

          {pending > 0 && (
            <Text className="text-xs font-primary text-amber-700">
              {pending} item{pending === 1 ? "" : "s"} waiting to upload. It uploads automatically
              when you are online.
            </Text>
          )}

          <View className="gap-2.5">
            <MenuRow
              icon={<Receipt size={18} color="#171717" />}
              label="My sales"
              onPress={() => go("/sales")}
            />
            <MenuRow
              icon={<Settings size={18} color="#171717" />}
              label="Profile & settings"
              onPress={() => go("/settings")}
            />
            <MenuRow
              icon={<LogOut size={18} color="#dc2626" />}
              label="Log out"
              onPress={logout}
              destructive
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}