import type { StaffRole } from "@/lib/sqlite/session";

const EVERYONE: StaffRole[] = ["owner", "manager", "cashier"];
const MANAGEMENT: StaffRole[] = ["owner", "manager"];

/**
 * Who may open which screen. Edit THIS list to change access.
 * Paths are what usePathname() returns (route groups like (dashboard) are not part of it).
 * Anything not listed is management-only, so a forgotten route stays closed to cashiers.
 */
const RULES: { matches: (path: string) => boolean; roles: StaffRole[] }[] = [
  { matches: (p) => p === "/" || p === "/index", roles: MANAGEMENT }, // home dashboard / revenue
  { matches: (p) => p.startsWith("/products"), roles: MANAGEMENT }, // catalogue, add/edit, low stock
  { matches: (p) => p.startsWith("/sales"), roles: EVERYONE }, // sales list + POS
  { matches: (p) => p.startsWith("/settings"), roles: EVERYONE }, // shop settings are hidden inside
];

export function canAccess(role: StaffRole, pathname: string): boolean {
  const rule = RULES.find((r) => r.matches(pathname));
  return rule ? rule.roles.includes(role) : MANAGEMENT.includes(role);
}

/** Where a user lands when they are not allowed on the current screen. */
export function homeFor(role: StaffRole): string {
  return role === "cashier" ? "/sales/pos" : "/";
}