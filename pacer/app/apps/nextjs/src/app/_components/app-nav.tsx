"use client";

import type { LucideIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  BatteryMedium,
  ChartLine,
  ChartSpline,
  Download,
  Dumbbell,
  Footprints,
  Gauge,
  HeartPulse,
  House,
  Lightbulb,
  MessagesSquare,
  Moon,
  NotebookPen,
  Pill,
  Ruler,
  ScanSearch,
  Settings,
  Siren,
  Stethoscope,
  Timer,
  Waypoints,
  Zap,
} from "lucide-react";

import { cn } from "@acme/ui";
import { ThemeToggle } from "@acme/ui/theme";

import { VersionBadge } from "~/components/version-badge";
import { env } from "~/env";
import { useTRPC } from "~/trpc/react";
import { IngressLink as Link } from "./ingress-link";
import { useIngressPath } from "./ingress-provider";
import { PacerMark } from "./pacer-mark";
import { SyncStatus } from "./sync-status";

/**
 * `all` shows everything. `athlete` hides the pages that only make sense to
 * someone tracking health rather than performance, `health` hides the
 * performance analytics. Stored on Profile.audienceMode.
 */
type Audience = "athlete" | "health";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Omitted = shown in every audience. */
  audience?: Audience;
}

export interface NavSection {
  title: string;
  icon: LucideIcon;
  /** First entry is the section's landing page; the rest are its tabs. */
  items: [NavItem, ...NavItem[]];
}

/**
 * Seven destinations, each grouping the pages that belong together. This list
 * is the single source for the sidebar, the mobile bar and the section tabs;
 * do not restate it anywhere else. Routes are unchanged, so bookmarks and deep
 * links keep working.
 */
const navSections: NavSection[] = [
  {
    title: "Heute",
    icon: House,
    items: [{ href: "/", label: "Heute", icon: House }],
  },
  {
    title: "Training",
    icon: Activity,
    items: [
      { href: "/training", label: "Belastung", icon: Activity },
      { href: "/runs", label: "Laufen", icon: Timer },
      { href: "/strength", label: "Kraft", icon: Dumbbell },
      { href: "/zones", label: "HF-Zonen", icon: Gauge, audience: "athlete" },
      {
        href: "/fitness",
        label: "Fitness",
        icon: Footprints,
        audience: "athlete",
      },
      { href: "/power", label: "Power", icon: Zap, audience: "athlete" },
    ],
  },
  {
    title: "Körper",
    icon: HeartPulse,
    items: [
      { href: "/hrv", label: "HRV", icon: HeartPulse },
      { href: "/sleep", label: "Schlaf", icon: Moon },
      {
        href: "/vitals",
        label: "Vitalwerte",
        icon: Stethoscope,
        audience: "health",
      },
      { href: "/energy", label: "Energiekonto", icon: BatteryMedium },
      { href: "/stress-board", label: "Stress Board", icon: Siren },
    ],
  },
  {
    title: "Analyse",
    icon: ChartLine,
    items: [
      { href: "/trends", label: "Trends", icon: ChartSpline },
      { href: "/insights", label: "Insights", icon: Lightbulb },
      { href: "/correlations", label: "Korrelationen", icon: Waypoints },
    ],
  },
  {
    title: "Aktivitäten",
    icon: Footprints,
    items: [
      { href: "/activities", label: "Aktivitäten", icon: Footprints },
      { href: "/journal", label: "Journal", icon: NotebookPen },
      { href: "/interventions", label: "Maßnahmen", icon: Pill },
    ],
  },
  {
    title: "Coach",
    icon: MessagesSquare,
    items: [{ href: "/coach", label: "KI-Coach", icon: MessagesSquare }],
  },
  {
    title: "Einstellungen",
    icon: Settings,
    items: [
      { href: "/settings", label: "Einstellungen", icon: Settings },
      { href: "/export", label: "Export", icon: Download },
      { href: "/validation", label: "Validierung", icon: Ruler },
      { href: "/debug", label: "Diagnose", icon: ScanSearch },
    ],
  },
];

/** One section as this audience sees it, or null if nothing in it survives. */
function forAudience(section: NavSection, audience: string): NavSection | null {
  if (audience !== "athlete" && audience !== "health") return section;
  const [first, ...rest] = section.items.filter(
    (item) => item.audience == null || item.audience === audience,
  );
  return first ? { ...section, items: [first, ...rest] } : null;
}

/**
 * The sections and tabs this user should see, per Profile.audienceMode.
 * Falls back to showing everything while the profile query is in flight, so
 * navigation never flickers items in.
 */
export function useNavSections(): NavSection[] {
  const trpc = useTRPC();
  const profile = useQuery(trpc.profile.get.queryOptions());
  const audience = profile.data?.audienceMode ?? "all";

  return navSections.flatMap((section) => forAudience(section, audience) ?? []);
}

/** Matches a route against the current path, stripping the HA ingress base path prefix. */
export function useActivePath() {
  const pathname = usePathname();
  const ingressBase = useIngressPath();
  const stripped = ingressBase
    ? pathname.replace(ingressBase, "") || "/"
    : pathname;
  return (href: string) =>
    href === "/" ? stripped === "/" : stripped.startsWith(href);
}

/** The section the current route belongs to, if any. */
export function useActiveSection(): NavSection | undefined {
  const sections = useNavSections();
  const isActive = useActivePath();
  return sections.find((s) => s.items.some((i) => isActive(i.href)));
}

/**
 * Fixed left navigation for sm+ viewports.
 * sm–lg: a 4rem icon rail that widens to 16rem on hover/focus.
 * lg+: always the full 16rem sidebar, with the active section's pages
 * listed beneath it.
 */
export function AppNav() {
  const isActive = useActivePath();
  const sections = useNavSections();

  // Labels fade in with the rail's width; always visible from lg.
  const reveal =
    "whitespace-nowrap opacity-0 transition-opacity duration-200 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100 lg:opacity-100";

  return (
    <nav
      aria-label="Hauptnavigation"
      className="rail group ease-out-quart fixed inset-y-0 left-0 z-(--z-nav) hidden flex-col overflow-x-hidden border-r transition-[width,box-shadow] duration-200 sm:flex sm:w-16 sm:focus-within:w-64 sm:focus-within:shadow-xl sm:hover:w-64 sm:hover:shadow-xl lg:w-64 lg:shadow-none! lg:hover:shadow-none"
    >
      <Link
        href="/"
        className="focus-visible:ring-ring mx-2 mt-4 mb-6 flex h-10 items-center gap-3 rounded-lg px-2.5 focus-visible:ring-2 focus-visible:outline-none"
        aria-label="Pacer – Startseite"
      >
        <PacerMark className="size-7 shrink-0" />
        <span className={cn(reveal, "text-lg font-semibold tracking-tight")}>
          Pacer
        </span>
      </Link>

      <ul className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2">
        {sections.map((section) => {
          const active = section.items.some((item) => isActive(item.href));
          const Icon = section.icon;
          return (
            <li key={section.title}>
              <Link
                href={section.items[0].href}
                aria-current={
                  active && isActive(section.items[0].href) ? "page" : undefined
                }
                className={cn(
                  "focus-visible:ring-ring flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none",
                  active
                    ? "bg-foreground/10 text-foreground font-medium"
                    : "hover:bg-foreground/5 hover:text-foreground",
                )}
              >
                <Icon className="size-[18px] shrink-0" aria-hidden />
                <span className={reveal}>{section.title}</span>
              </Link>
              {active && section.items.length > 1 && (
                <ul className="border-sidebar-border mt-0.5 mb-1.5 ml-[1.375rem] hidden flex-col gap-0.5 border-l pl-3 sm:group-focus-within:flex sm:group-hover:flex lg:flex">
                  {section.items.map((item) => (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={isActive(item.href) ? "page" : undefined}
                        className={cn(
                          "focus-visible:ring-ring flex min-h-8 items-center rounded-md px-2 text-[13px] whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none",
                          isActive(item.href)
                            ? "text-primary font-medium"
                            : "hover:text-foreground",
                        )}
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>

      <div
        className={cn("border-sidebar-border space-y-3 border-t p-3", reveal)}
      >
        <SyncStatus />
        <div className="flex items-center justify-between gap-2">
          <ThemeToggle />
          <VersionBadge version={env.NEXT_PUBLIC_APP_VERSION} />
        </div>
      </div>
    </nav>
  );
}
