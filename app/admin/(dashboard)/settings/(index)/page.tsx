import Link from "next/link";
import { filter, flatMap, fromPairs, map, zip } from "lodash-es";
import {
  MapPin,
  Ruler,
  Trophy,
  Grid3x3,
  UserCog,
  Users,
  Wallet,
  SlidersHorizontal,
  Megaphone,
  PackagePlus,
  Images,
} from "lucide-react";
import { getAdminSession, hasPermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { Badge } from "@/components/ui/badge";
import { countBranches } from "@/lib/core/branches";
import { countCourtTypes } from "@/lib/core/court-types";
import { countSports } from "@/lib/core/sports";
import { countCourts } from "@/lib/core/courts";
import { countTrainers } from "@/lib/core/trainers";
import { countUsers } from "@/lib/core/users";
import { countCreditPackages } from "@/lib/core/credit-packages";
import { countCreditAdjustmentTypes } from "@/lib/core/credit-adjustment-types";
import { countAnnouncements } from "@/lib/core/announcements";
import { countAddOns } from "@/lib/core/add-ons";
import { countHomeBanners } from "@/lib/core/home-banners";

const SETTINGS_GROUPS = [
  {
    label: "Venue & Courts",
    items: [
      {
        href: "/admin/settings/branches",
        label: "Branches",
        description: "Locations, addresses, operating hours",
        icon: MapPin,
        permission: "settings.manage",
        countFn: countBranches,
      },
      {
        href: "/admin/settings/court-types",
        label: "Court Types",
        description: "Sizes, pricing tiers, slot times",
        icon: Ruler,
        permission: "settings.manage",
        countFn: countCourtTypes,
      },
      {
        href: "/admin/settings/sports",
        label: "Sports",
        description: "Sport catalog a court can support",
        icon: Trophy,
        permission: "settings.manage",
        countFn: countSports,
      },
      {
        href: "/admin/settings/courts",
        label: "Courts",
        description: "Physical courts, branch, type, capacity",
        icon: Grid3x3,
        permission: "settings.manage",
        countFn: countCourts,
      },
    ],
  },
  {
    label: "People",
    items: [
      {
        href: "/admin/settings/trainers",
        label: "Trainers",
        description: "Venue-wide trainer roster",
        icon: UserCog,
        permission: "settings.manage",
        countFn: countTrainers,
      },
    ],
  },
  {
    label: "Users & Roles",
    items: [
      {
        href: "/admin/settings/users",
        label: "Users & Roles",
        description: "Staff accounts and permissions",
        icon: Users,
        permission: "users.manage",
        countFn: countUsers,
      },
    ],
  },
  {
    label: "Billing",
    items: [
      {
        href: "/admin/settings/credit-packages",
        label: "Credit Packages",
        description: "Tiered top-up bundles",
        icon: Wallet,
        permission: "settings.manage",
        countFn: countCreditPackages,
      },
      {
        href: "/admin/settings/credit-adjustment-types",
        label: "Credit Adjustment Types",
        description: "Reasons for manual +/- adjustments",
        icon: SlidersHorizontal,
        permission: "settings.manage",
        countFn: countCreditAdjustmentTypes,
      },
    ],
  },
  {
    label: "Add-ons",
    items: [
      {
        href: "/admin/settings/add-ons",
        label: "Add-ons",
        description: "Extras on a booking: ball machine, racket rental",
        icon: PackagePlus,
        permission: "settings.manage",
        countFn: countAddOns,
      },
    ],
  },
  {
    label: "Content",
    items: [
      {
        href: "/admin/settings/announcements",
        label: "Announcements",
        description: "News and notices shown on the customer home screen",
        icon: Megaphone,
        permission: "settings.manage",
        countFn: countAnnouncements,
      },
      {
        href: "/admin/settings/banners",
        label: "Banners",
        description: "Photos shown at the top of the customer home screen",
        icon: Images,
        permission: "settings.manage",
        countFn: countHomeBanners,
      },
    ],
  },
];

export default async function SettingsPage() {
  const session = await getAdminSession();

  const visibleGroups = filter(
    map(SETTINGS_GROUPS, (group) => ({
      ...group,
      items: session
        ? filter(group.items, (item) => hasPermission(session, item.permission))
        : [],
    })),
    (group) => group.items.length > 0,
  );

  if (visibleGroups.length === 0) {
    return <AccessDenied />;
  }

  const visibleItems = flatMap(visibleGroups, (group) => group.items);
  const counts = await Promise.all(map(visibleItems, (item) => item.countFn()));
  const countByHref = fromPairs(zip(map(visibleItems, "href"), counts));

  return (
    <div className="space-y-8">
      <h1
        className="text-[21px] uppercase"
        style={{ fontFamily: "var(--font-display)" }}
      >
        Settings
      </h1>
      {map(visibleGroups, (group) => (
        <div key={group.label}>
          <h2 className="mb-3 text-[15px] font-bold">{group.label}</h2>
          <div className="flex flex-wrap gap-4">
            {map(group.items, (item) => {
              const Icon = item.icon;
              const count = countByHref[item.href] ?? 0;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex h-[150px] w-[170px] flex-col justify-between rounded-xl border border-[#E4E1DA] bg-white p-4 transition hover:border-[#1E3FBF] hover:shadow-sm"
                >
                  <div>
                    <div className="text-[13.5px] font-bold leading-snug">
                      {item.label}
                    </div>
                    <div className="mt-1 text-[11.5px] leading-snug text-[#8A8598]">
                      {item.description}
                    </div>
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <Icon
                      className="h-6 w-6 text-[#1E3FBF]"
                      strokeWidth={1.75}
                    />
                    <Badge className="h-auto rounded-lg bg-[#F3E8FC] px-2.5 py-1 text-[20px] font-bold text-[#9B4FE0] hover:bg-[#F3E8FC]">
                      {count}
                    </Badge>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
