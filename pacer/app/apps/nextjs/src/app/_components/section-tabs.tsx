"use client";

import { cn } from "@acme/ui";

import { useActivePath, useActiveSection } from "./app-nav";
import { IngressLink as Link } from "./ingress-link";

/**
 * Tab strip for the section the current route belongs to, below lg. From lg
 * the sidebar lists the section's pages itself, so the strip would only
 * repeat it. Renders nothing for single-page sections (Heute, Coach) and for
 * routes outside the navigation — activity detail, onboarding, the workout.
 */
export function SectionTabs() {
  const section = useActiveSection();
  const isActive = useActivePath();
  if (!section || section.items.length < 2) return null;

  return (
    <div className="-mx-4 mb-6 overflow-x-auto border-b px-4 sm:-mx-6 sm:px-6 lg:hidden">
      <div
        role="tablist"
        aria-label={section.title}
        className="flex w-max gap-1"
      >
        {section.items.map((item) => {
          const active = isActive(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              role="tab"
              aria-selected={active}
              className={cn(
                "focus-visible:ring-ring -mb-px flex min-h-11 items-center gap-1.5 border-b-2 px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none",
                active
                  ? "border-primary text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground border-transparent",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {item.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
