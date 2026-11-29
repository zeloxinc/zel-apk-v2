import type { StaffRole } from "@/lib/sqlite/session";
import type { UserRole, NavItem } from "./nav-types";
import { ownerNav } from "./owner-nav";
import { cashierNav } from "./cashier-nav";

/** Owners and managers share the full navigation; cashiers get the short one. */
export function navRoleFor(role: StaffRole): UserRole {
  return role === "cashier" ? "Cashier" : "Owner";
}

export function getNavForRole(role: UserRole): NavItem[] {
  return role === "Owner" ? ownerNav : cashierNav;
}

export function getMobileNav(role: UserRole): NavItem[] {
  return role === "Cashier" ? cashierNav : ownerNav;
}

export type { UserRole, NavItem };