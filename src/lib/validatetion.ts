/** Kenyan mobile number WITHOUT the +254 prefix, e.g. "712345678". */
export function validatePhone(value: string): string | null {
  if (!value.trim()) return "Phone number is required.";
  if (value.length !== 9) return "Phone number must be exactly 9 digits.";
  if (!/^[71]/.test(value)) return "Phone number must start with 7 or 1.";
  return null;
}

/** "712345678" -> "+254712345678" (null when empty). Use this everywhere you store a phone. */
export function formatKenyanPhone(digits: string): string | null {
  const clean = digits.replace(/\D/g, "");
  return clean ? `+254${clean}` : null;
}

export function isValidEmail(value: string): boolean {
  return /^\S+@\S+\.\S+$/.test(value.trim());
}