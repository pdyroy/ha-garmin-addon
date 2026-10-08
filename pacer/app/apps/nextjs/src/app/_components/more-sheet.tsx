"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

import { cn } from "@acme/ui";
import { ThemeToggle } from "@acme/ui/theme";

import type { NavSection } from "./app-nav";
import { VersionBadge } from "~/components/version-badge";
import { env } from "~/env";
import { useActivePath } from "./app-nav";
import { IngressLink as Link } from "./ingress-link";
import { SyncStatus } from "./sync-status";

interface MoreSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sections: NavSection[];
}

/**
 * Bottom sheet with the destinations that don't fit the mobile bar, plus the
 * sync state and theme switch the sidebar carries on larger screens.
 *
 * While closed it is `inert` and `invisible`: before, the off-screen sheet's
 * links stayed in the tab order and in the accessibility tree.
 */
export function MoreSheet({ open, onOpenChange, sections }: MoreSheetProps) {
  const isActive = useActivePath();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  return (
    <>
      <div
        className={cn(
          "fixed inset-0 z-(--z-overlay) bg-black/40 transition-opacity duration-200 sm:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={() => onOpenChange(false)}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mehr"
        inert={!open}
        className={cn(
          "bg-popover ease-out-quart fixed inset-x-0 bottom-0 z-(--z-sheet) flex max-h-[80vh] flex-col rounded-t-2xl border-t pb-[env(safe-area-inset-bottom)] shadow-2xl transition-[translate,visibility] duration-250 motion-reduce:transition-none sm:hidden",
          open ? "visible translate-y-0" : "invisible translate-y-full",
        )}
      >
        <div className="flex items-center justify-between px-4 pt-3 pb-1">
          <span className="text-sm font-semibold">Mehr</span>
          <button
            ref={closeRef}
            type="button"
            onClick={() => onOpenChange(false)}
            className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring flex size-11 items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none"
            aria-label="Schließen"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-2">
          {sections.map((section) => (
            <div key={section.title} className="mb-3">
              <h3 className="text-muted-foreground mb-1 px-2 text-xs font-medium">
                {section.title}
              </h3>
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const active = isActive(item.href);
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "focus-visible:ring-ring flex min-h-11 items-center gap-3 rounded-lg px-2 text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none",
                          active
                            ? "text-primary bg-primary/10 font-medium"
                            : "hover:bg-accent",
                        )}
                      >
                        <Icon
                          className="text-muted-foreground size-[18px]"
                          aria-hidden
                        />
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        <div className="space-y-3 border-t px-4 py-3">
          <SyncStatus />
          <div className="flex items-center justify-between">
            <ThemeToggle />
            <VersionBadge version={env.NEXT_PUBLIC_APP_VERSION} />
          </div>
        </div>
      </div>
    </>
  );
}
