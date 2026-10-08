import { cn } from "@acme/ui";

/**
 * The Pacer mark: a heartbeat trace that climbs out of its tile — load in,
 * readiness out. Same geometry as the add-on's icon.png / logo.png.
 */
export function PacerMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("text-primary", className)}
    >
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path
        d="M5 18.5h5l2.5-6 4 11 3-8.5 1.8 3.5H27"
        fill="none"
        stroke="var(--primary-foreground)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
