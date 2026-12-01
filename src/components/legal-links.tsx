import React from "react";
import { View, Text, TouchableOpacity, Alert, Linking } from "react-native";
import { ShieldCheck, Trash2 } from "lucide-react-native";
import { PRIVACY_POLICY_URL, SUPPORT_EMAIL } from "@/lib/legal";

async function openUrl(url: string) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert("Could not open the link", url);
  }
}

/** Inline text link, e.g. under the "Create account" button. Google requires the policy to be reachable in the app. */
export function PrivacyPolicyLink({ prefix }: { prefix?: string }) {
  return (
    <Text className="text-[12px] text-neutral-400 font-primary text-center">
      {prefix ? `${prefix} ` : ""}
      <Text
        className="text-neutral-700 font-secondary underline"
        onPress={() => openUrl(PRIVACY_POLICY_URL)}
      >
        Privacy Policy
      </Text>
    </Text>
  );
}

/** Settings rows: Privacy Policy + "Request account deletion". */
export function AccountDataSection({
  fullName,
  email,
  shopName,
}: {
  fullName: string;
  email: string;
  shopName: string;
}) {
  const requestDeletion = () => {
    Alert.alert(
      "Request account deletion",
      "This opens an email to our team asking us to delete your account and the personal data linked to it. We confirm and complete it within 30 days.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Continue",
          style: "destructive",
          onPress: () => {
            const subject = "Zelshop account deletion request";
            const body =
              `Please delete my Zelshop account.\n\n` +
              `Full name: ${fullName}\nRegistered email: ${email}\nShop name: ${shopName}\n`;
            openUrl(
              `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
            );
          },
        },
      ]
    );
  };

  return (
    <View className="mt-6 gap-2.5">
      <TouchableOpacity
        onPress={() => openUrl(PRIVACY_POLICY_URL)}
        activeOpacity={0.7}
        className="flex-row items-center gap-3 h-12 px-4 rounded-xl border border-border bg-card"
      >
        <ShieldCheck size={16} color="#171717" />
        <Text className="text-sm text-foreground font-secondary">Privacy Policy</Text>
      </TouchableOpacity>

      <TouchableOpacity
        onPress={requestDeletion}
        activeOpacity={0.7}
        className="flex-row items-center gap-3 h-12 px-4 rounded-xl border border-border bg-card"
      >
        <Trash2 size={16} color="#ef4444" />
        <Text className="text-sm text-destructive font-secondary">Request account deletion</Text>
      </TouchableOpacity>
    </View>
  );
}