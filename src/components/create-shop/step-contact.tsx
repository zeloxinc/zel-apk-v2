import { useState } from "react";
import { View, TextInput } from "react-native";
import { Text } from "@/components/ui/text";
import { ProgressHeader } from "./progress-header";
import { WizardStepLayout } from "./wizard-step-layout";
import { AuthTextField } from "@/components/auth/auth-text-field";
import { validatePhone, isValidEmail } from "@/lib/validatetion";

interface Props {
  phone: string;
  setPhone: (v: string) => void;
  businessEmail: string;
  setBusinessEmail: (v: string) => void;
  onNext: () => void;
}

export function StepContact({
  phone,
  setPhone,
  businessEmail,
  setBusinessEmail,
  onNext,
}: Props) {
  const [phoneTouched, setPhoneTouched] = useState(false);

  const phoneError =
    phone.length === 0
      ? null
      : !/^[71]/.test(phone)
      ? "Phone number must start with 7 or 1."
      : phoneTouched && phone.length !== 9
      ? "Phone number must be exactly 9 digits."
      : null;

  const emailError =
    businessEmail.trim() && !isValidEmail(businessEmail)
      ? "Enter a valid email address."
      : undefined;

  const canContinue = validatePhone(phone) === null && !emailError;

  return (
    <WizardStepLayout ctaLabel="Continue" onCta={onNext} ctaDisabled={!canContinue}>
      <ProgressHeader step={2} />

      <Text className="font-heading text-2xl leading-tight text-neutral-900 mb-1">
        How can we reach you?
      </Text>
      <Text className="text-sm font-primary text-neutral-500 mb-8">
        Used on receipts and for support.
      </Text>

      <View className="gap-4 flex-1">
        <View className="gap-1.5">
          <Text className="text-xs font-heading uppercase tracking-wide text-neutral-500">
            Phone number
          </Text>
          <View
            className={`flex-row items-center h-12 rounded-xl border bg-neutral-50 px-3 ${
              phoneError ? "border-red-400" : "border-neutral-200"
            }`}
          >
            <Text className="text-sm font-secondary text-neutral-500 mr-2">+254</Text>
            <View className="h-4 w-px bg-neutral-300 mr-3" />
            <TextInput
              placeholder="712345678"
              placeholderTextColor="#A3A3A3"
              keyboardType="numeric"
              maxLength={9}
              value={phone}
              onChangeText={(v) => setPhone(v.replace(/\D/g, "").slice(0, 9))}
              onBlur={() => setPhoneTouched(true)}
              autoFocus
              className="flex-1 h-full text-neutral-900 font-primary text-sm"
            />
          </View>
          {phoneError && (
            <Text className="text-[11px] text-red-500 font-heading">{phoneError}</Text>
          )}
        </View>

        <AuthTextField
          label="Business email (optional)"
          placeholder="shop@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          value={businessEmail}
          onChangeText={setBusinessEmail}
          error={emailError}
        />
      </View>
    </WizardStepLayout>
  );
}