import React, { useEffect, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, Alert, ActivityIndicator } from "react-native";
import { WifiOff, LogOut } from "lucide-react-native";
import { router } from "expo-router";
import { supabase } from "@/lib/db/supabase";
import { db } from "@/lib/sqlite/db";
import { getActiveStaff, type ActiveStaff } from "@/lib/sqlite/session";
import { signOut } from "@/lib/hooks/sign-out";
import { updateMyProfile } from "@/lib/staff/staff-actions";

interface ProfileDetails {
  staff: ActiveStaff;
  shopName: string;
  email: string;
  phone: string; // digits after +254, e.g. "712345678"
}

function AvatarCircle({ name, size = 48 }: { name: string; size?: number }) {
  const initials = name
    ? name
        .split(" ")
        .map((w) => w[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "U";
  const hue = (name || "U").split("").reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: `hsl(${hue}, 45%, 78%)`,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: size * 0.33, fontWeight: "700", color: `hsl(${hue}, 45%, 28%)` }}>
        {initials}
      </Text>
    </View>
  );
}

interface FieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  error?: boolean;
  keyboardType?: "default" | "email-address" | "phone-pad";
  prefix?: string;
}

function Field({ label, value, onChange, placeholder, disabled, error, keyboardType = "default", prefix }: FieldProps) {
  return (
    <View className="gap-1.5">
      <Text className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground font-secondary">
        {label}
      </Text>
      <View
        className={`flex-row items-center h-11 rounded-xl border px-3.5 ${
          error ? "border-destructive bg-destructive/5" : "border-border bg-card"
        } ${disabled ? "opacity-50" : ""}`}
      >
        {prefix && (
          <Text className="text-sm font-semibold text-muted-foreground mr-1.5 font-secondary">
            {prefix}
          </Text>
        )}
        <TextInput
          value={value}
          onChangeText={onChange}
          editable={!disabled}
          placeholder={placeholder}
          placeholderTextColor="#9ca3af"
          keyboardType={keyboardType}
          className="flex-1 text-sm text-foreground font-primary"
          style={{ paddingVertical: 0 }}
        />
      </View>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between py-2">
      <Text className="text-xs text-muted-foreground font-primary">{label}</Text>
      <Text className="text-xs text-foreground font-secondary flex-shrink ml-4" numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

interface UserSettingsProps {
  isOnline?: boolean;
}

// No ScrollView in here on purpose: this component lives inside the settings page's own
// ScrollView (a nested vertical ScrollView would not size or scroll correctly).
export function UserSettings({ isOnline = true }: UserSettingsProps) {
  const [details, setDetails] = useState<ProfileDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [nameInput, setNameInput] = useState("");
  const [phoneInput, setPhoneInput] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      setLoading(true);
      try {
        const staff = await getActiveStaff();
        if (!staff) return;

        const profile = await db.selectFirst<{ profile_phone_number: string | null }>(
          "SELECT profile_phone_number FROM staff_profiles WHERE profile_user_id = ? LIMIT 1",
          [staff.staff_user_id]
        );
        const shop = await db.selectFirst<{ shop_name: string }>(
          "SELECT shop_name FROM shops WHERE shop_id = ? LIMIT 1",
          [staff.staff_shop_id]
        );
        const {
          data: { session },
        } = await supabase.auth.getSession();

        const phone = (profile?.profile_phone_number || "").replace(/^\+254/, "");

        if (!cancelled) {
          setDetails({
            staff,
            shopName: shop?.shop_name ?? "",
            email: session?.user?.email ?? "",
            phone,
          });
          setNameInput(staff.full_name);
          setPhoneInput(phone);
        }
      } catch (error) {
        console.error("Failed to load user profile:", error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadProfile();
    return () => {
      cancelled = true;
    };
  }, []);

  const isPhoneValid = !phoneInput || /^[17]\d{8}$/.test(phoneInput.trim());
  const isNameValid = nameInput.trim().length > 0;
  const isFormDirty = details
    ? nameInput.trim() !== details.staff.full_name || phoneInput.trim() !== details.phone
    : false;
  const isSaveDisabled = !isFormDirty || !isPhoneValid || !isNameValid || saving || !isOnline || !details;

  const handleSave = async () => {
    if (isSaveDisabled || !details) return;
    setSaving(true);
    try {
      const phone = phoneInput.trim() ? `+254${phoneInput.trim()}` : null;
      await updateMyProfile(details.staff.staff_user_id, {
        fullName: nameInput.trim(),
        phone,
      });

      setDetails({
        ...details,
        staff: { ...details.staff, full_name: nameInput.trim() },
        phone: phoneInput.trim(),
      });
      Alert.alert("Profile Updated", "Your details have been saved.");
    } catch (error) {
      Alert.alert(
        "Could not update profile",
        error instanceof Error ? error.message : "Something went wrong."
      );
    } finally {
      setSaving(false);
    }
  };

  const attemptSignOut = async (force: boolean) => {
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
            { text: "Log Out Anyway", style: "destructive", onPress: () => attemptSignOut(true) },
          ]
        );
      } else {
        Alert.alert("Sign out failed", "Could not complete the sign out. Please try again.");
      }
    }
  };

  const handleLogout = () => {
    Alert.alert(
      "Log Out",
      "Your unsent sales and changes are uploaded first. Then this phone's data is cleared.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Log Out", style: "destructive", onPress: () => attemptSignOut(false) },
      ]
    );
  };

  if (loading) {
    return (
      <View className="items-center justify-center py-12">
        <ActivityIndicator size="small" color="#111827" />
      </View>
    );
  }

  if (!details) {
    return (
      <View className="items-center justify-center py-12 px-4">
        <Text className="text-sm font-semibold text-muted-foreground font-secondary text-center">
          No signed-in profile found on this phone.
        </Text>
      </View>
    );
  }

  const { staff } = details;

  return (
    <View className="px-4 pb-4">
      {!isOnline && (
        <View className="flex-row items-center gap-2.5 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 mb-5">
          <WifiOff size={16} color="#92400e" />
          <Text className="text-xs font-semibold text-amber-900 font-secondary flex-1">
            Profile updates require an active connection.
          </Text>
        </View>
      )}

      <View className="flex-row items-center gap-4 p-4 rounded-2xl bg-card border border-border mb-4">
        <AvatarCircle name={staff.full_name} size={56} />
        <View className="flex-1 min-w-0">
          <Text className="text-base text-foreground font-heading" numberOfLines={1}>
            {staff.full_name || "Unnamed"}
          </Text>
          <Text className="text-xs text-muted-foreground font-primary mt-0.5" numberOfLines={1}>
            {details.shopName || "My Shop"}
          </Text>
          <View className="mt-2 self-start bg-primary rounded-md px-2.5 py-0.5">
            <Text className="text-[11px] text-primary-foreground font-heading tracking-wide">
              {staff.role_name.toUpperCase()}
            </Text>
          </View>
        </View>
      </View>

      <View className="rounded-2xl bg-card border border-border px-4 mb-5">
        <InfoRow label="Email" value={details.email || "Not available"} />
        <View className="h-px bg-border" />
        <InfoRow label="Phone" value={details.phone ? `+254${details.phone}` : "Not set"} />
        <View className="h-px bg-border" />
        <InfoRow label="Shop" value={details.shopName || "-"} />
      </View>

      <View className="gap-4">
        <Field
          label="Display Full Name"
          value={nameInput}
          onChange={setNameInput}
          placeholder="Enter full name"
          disabled={!isOnline}
        />

        <View>
          <Field
            label="Contact Number (Optional)"
            value={phoneInput}
            onChange={(t) => setPhoneInput(t.replace(/\D/g, "").slice(0, 9))}
            placeholder="712345678"
            keyboardType="phone-pad"
            disabled={!isOnline}
            error={!isPhoneValid}
            prefix="+254"
          />
          {!isPhoneValid && (
            <Text className="text-[11px] font-semibold text-destructive font-secondary mt-1.5">
              Must start with 1 or 7 and contain exactly 9 digits.
            </Text>
          )}
        </View>
      </View>

      <View className="flex-row gap-3 mt-5">
        <TouchableOpacity
          onPress={handleSave}
          disabled={isSaveDisabled}
          activeOpacity={0.8}
          className={`flex-1 h-11 rounded-xl items-center justify-center ${
            isSaveDisabled ? "bg-muted" : "bg-primary"
          }`}
        >
          {saving ? (
            <ActivityIndicator color="#ffffff" size="small" />
          ) : (
            <Text
              className={`text-sm font-semibold font-secondary ${
                isSaveDisabled ? "text-muted-foreground" : "text-primary-foreground"
              }`}
            >
              Update Profile
            </Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleLogout}
          activeOpacity={0.8}
          className="flex-row items-center gap-2 px-5 h-11 rounded-xl border border-border bg-card"
        >
          <LogOut size={15} color="#ef4444" />
          <Text className="text-sm font-semibold text-destructive font-secondary">Logout</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}