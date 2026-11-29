import type { NavItem } from "./nav-types";

// Hrefs are real routes. "(dashboard)" is a route group, so it is NOT part of the path
// (the old "/dashboard/sales/pos" did not exist).
export const cashierNav: NavItem[] = [
  { label: "POS", href: "/sales/pos", icon: "ScanLine", mobileLabel: "POS" },
  { label: "Sales", href: "/sales", icon: "Receipt", mobileLabel: "Sales" },
  { label: "Settings", href: "/settings", icon: "Settings", mobileLabel: "Settings" },
];