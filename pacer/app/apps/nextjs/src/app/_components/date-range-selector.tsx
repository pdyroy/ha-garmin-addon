"use client";

import { Segmented } from "~/components/segmented";

const PRESETS = [
  { label: "7T", days: 7 },
  { label: "14T", days: 14 },
  { label: "28T", days: 28 },
  { label: "90T", days: 90 },
  { label: "180T", days: 180 },
  { label: "1J", days: 365 },
] as const;

interface DateRangeSelectorProps {
  value: number;
  onChange: (days: number) => void;
  presets?: readonly { readonly label: string; readonly days: number }[];
  className?: string;
}

export function DateRangeSelector({
  value,
  onChange,
  presets = PRESETS,
  className,
}: DateRangeSelectorProps) {
  return (
    <Segmented
      label="Zeitraum"
      value={value}
      onChange={onChange}
      options={presets.map((p) => ({ value: p.days, label: p.label }))}
      className={className}
    />
  );
}
