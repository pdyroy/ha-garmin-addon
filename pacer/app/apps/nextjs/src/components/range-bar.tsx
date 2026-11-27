import { cn } from "@acme/ui";

import type { Tone } from "./tone";

const MARKER: Record<Tone | "neutral", string> = {
  neutral: "bg-foreground",
  good: "bg-good",
  caution: "bg-caution",
  elevated: "bg-elevated",
  concern: "bg-concern",
  info: "bg-info",
};

interface RangeBarProps {
  value: number;
  /** The normal range. Omit while it is still being established. */
  range?: { low: number; high: number } | null;
  /** Ends of the scale the bar is drawn on. */
  min: number;
  max: number;
  tone?: Tone;
  /** Read out in place of the drawing, e.g. "62 ms, Normbereich 55–68". */
  label: string;
  className?: string;
}

/**
 * The report's one recurring figure: a measured value as a mark on a scale,
 * with the athlete's normal range shaded behind it — the way a lab prints a
 * blood value against its reference interval. Use it wherever a number only
 * means something relative to what is usual for this person.
 */
export function RangeBar({
  value,
  range,
  min,
  max,
  tone,
  label,
  className,
}: RangeBarProps) {
  // A little air at both ends, so a value at the edge of everything seen so
  // far does not sit on the edge of the bar.
  const pad = (max - min) * 0.08 || 1;
  const lo = min - pad;
  const span = max + pad - lo;
  const at = (v: number) =>
    `${Math.min(100, Math.max(0, ((v - lo) / span) * 100))}%`;

  return (
    <div
      role="img"
      aria-label={label}
      className={cn("relative h-4 min-w-16", className)}
    >
      <div className="bg-muted-foreground/70 absolute inset-x-0 top-1/2 h-px" />
      {range && (
        <div
          className="bg-range ring-primary/75 absolute top-1/2 h-2.5 -translate-y-1/2 rounded-[2px] ring-1 ring-inset"
          style={{
            left: at(range.low),
            width: `calc(${at(range.high)} - ${at(range.low)})`,
          }}
        />
      )}
      <div
        className={cn(
          "ring-card absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2",
          MARKER[tone ?? "neutral"],
        )}
        style={{ left: at(value) }}
      />
    </div>
  );
}
