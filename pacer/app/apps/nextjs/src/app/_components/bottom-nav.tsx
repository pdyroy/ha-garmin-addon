"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Ellipsis } from "lucide-react";

import { cn } from "@acme/ui";

import { useActivePath, useNavSections } from "./app-nav";
import { IngressLink as Link } from "./ingress-link";
import { MoreSheet } from "./more-sheet";

/** How many sections fit in the bar before the rest move behind "Mehr". */
const PRIMARY_SECTION_COUNT = 5;

const ITEM =
  "focus-visible:ring-ring relative flex min-h-12 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 text-[11px] leading-none transition-colors focus-visible:ring-2 focus-visible:outline-none";

/** Mobile navigation bar (below sm). Rendered once, by the root layout. */
export function BottomNav() {
  const [moreOpen, setMoreOpen] = useState(false);
  const isActive = useActivePath();
  const pathname = usePathname();
  const sections = useNavSections();

  const primarySections = sections.slice(0, PRIMARY_SECTION_COUNT);
  const moreSections = sections.slice(PRIMARY_SECTION_COUNT);
  const moreActive = moreSections.some((s) =>
    s.items.some((i) => isActive(i.href)),
  );

  // Close the sheet on route change (client-side navigation outside ingress
  // keeps this component mounted).
  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  return (
    <>
      {/* Spacer so the fixed bar never covers page content. */}
      <div
        aria-hidden="true"
        className="h-[calc(3.5rem+env(safe-area-inset-bottom))] sm:hidden"
      />
      <nav
        aria-label="Hauptnavigation"
        className="bg-sidebar/95 border-sidebar-border fixed inset-x-0 bottom-0 z-(--z-nav) border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:hidden"
      >
        <div className="mx-auto flex max-w-md items-stretch justify-around px-1 py-1">
          {primarySections.map((section) => {
            const active = section.items.some((tab) => isActive(tab.href));
            const Icon = section.icon;
            return (
              <Link
                key={section.title}
                href={section.items[0].href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  ITEM,
                  active
                    ? "text-primary font-medium"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden />
                <span className="max-[359px]:sr-only">{section.title}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            className={cn(
              ITEM,
              moreActive
                ? "text-primary font-medium"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Ellipsis className="size-5" aria-hidden />
            <span className="max-[359px]:sr-only">Mehr</span>
          </button>
        </div>
      </nav>
      <MoreSheet
        open={moreOpen}
        onOpenChange={setMoreOpen}
        sections={moreSections}
      />
    </>
  );
}
