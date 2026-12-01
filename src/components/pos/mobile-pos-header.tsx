import { useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { X } from "lucide-react-native";
import { BoringAvatar } from "../boring-avatar";
import { useCurrentStaff } from "@/lib/hooks/use-current-staff";
import { PosAccountMenu } from "./pos-account-menu";

const BRANDING_PALETTE = ["#f00065", "#fa9f43", "#f9fad2", "#262324", "#b3dbc8"];

interface MobilePosHeaderProps {
  title?: string;
  /** Optional override. By default the avatar opens the account menu. */
  onAvatarClick?: () => void;
}

export function MobilePosHeader({ title = "POS", onAvatarClick }: MobilePosHeaderProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { staff, loading } = useCurrentStaff();
  const { name, role } = staff;
  const [menuOpen, setMenuOpen] = useState(false);

  const avatarScale = useSharedValue(1);
  const closeScale = useSharedValue(1);

  const avatarStyle = useAnimatedStyle(() => ({
    transform: [{ scale: avatarScale.value }],
  }));
  const closeStyle = useAnimatedStyle(() => ({
    transform: [{ scale: closeScale.value }],
  }));

  // Never negative on phones with a small status bar
  const paddingTop = Math.max(insets.top - 26, 0);

  // NOTE: this header is now shown on tablets too. The navigation bar is hidden on the POS
  // screen, so without it a tablet cashier had no way to log out or leave the POS.

  if (loading) {
    return (
      <View className="w-full z-40 border-b border-black/[0.06] bg-white" style={{ paddingTop }}>
        <View className="flex-row items-center justify-between px-4 h-14" />
      </View>
    );
  }

  // Owner and admin: an X back to the sales page. Cashier: an avatar that opens the account menu.
  const canLeavePos = role === "owner" || role === "manager";

  return (
    <View className="w-full z-40 border-b border-black/[0.06] bg-white" style={{ paddingTop }}>
      <View className="flex-row items-center justify-between px-4 h-14">
        <View className="flex-row items-center">
          <Text className="font-zelox text-base tracking-tight text-neutral-900">{title}</Text>
        </View>

        <View className="flex-row items-center gap-3">
          {canLeavePos ? (
            <TouchableOpacity
              onPress={() => router.push("/sales" as any)}
              activeOpacity={1}
              onPressIn={() => {
                closeScale.value = withSpring(0.97, { stiffness: 500 });
              }}
              onPressOut={() => {
                closeScale.value = withSpring(1, { stiffness: 500 });
              }}
              accessibilityRole="link"
              accessibilityLabel="Close POS and go back to sales"
            >
              <Animated.View
                style={closeStyle}
                className="rounded-full overflow-hidden border border-neutral-200/80 bg-white size-8 items-center justify-center"
              >
                <X size={16} color="#0a0a0a" strokeWidth={2.5} />
              </Animated.View>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={onAvatarClick ?? (() => setMenuOpen(true))}
              activeOpacity={1}
              onPressIn={() => {
                avatarScale.value = withSpring(0.97, { stiffness: 500 });
              }}
              onPressOut={() => {
                avatarScale.value = withSpring(1, { stiffness: 500 });
              }}
              accessibilityRole="button"
              accessibilityLabel="Account menu"
            >
              <Animated.View
                style={avatarStyle}
                className="rounded-full overflow-hidden border border-neutral-200/80 bg-white size-8 items-center justify-center"
              >
                <BoringAvatar size={28} name={name} colors={BRANDING_PALETTE} />
              </Animated.View>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <PosAccountMenu open={menuOpen} onClose={() => setMenuOpen(false)} />
    </View>
  );
}