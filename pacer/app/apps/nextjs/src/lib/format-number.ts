import { UI_LOCALE } from "./format-date";

/**
 * Format a number for display.
 *
 * German uses a comma as the decimal separator, so `value.toFixed(1)` puts
 * "44.4" on a screen that otherwise reads as German. Use this instead of
 * `toFixed` for anything the athlete sees; keep `toFixed` for values that
 * are parsed back, used as React keys, or written to an API.
 *
 * Returns an em dash for null and undefined so callers stop repeating the
 * same `?? "—"` dance.
 */
export function fmtNum(value: number | null | undefined, digits = 1): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(UI_LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/** Whole numbers with a thousands separator: 12.345 rather than 12345. */
export function fmtInt(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(UI_LOCALE, {
    maximumFractionDigits: 0,
  }).format(value);
}

/** A load in kilograms: 62,5 and 100, never 62,50 or 100,0. */
export function fmtKg(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 2 }).format(
    value,
  );
}

/** A duration as m:ss, or h:mm:ss from an hour up — paces and race times. */
export function fmtClock(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** A signed number, for deltas where the direction carries the meaning. */
export function fmtDelta(value: number | null | undefined, digits = 1): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(UI_LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: "exceptZero",
  }).format(value);
}

/** Percentages, where the unit is part of the value rather than a suffix. */
export function fmtPct(value: number | null | undefined, digits = 0): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(UI_LOCALE, {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value / 100);
}

/**
 * Parse a decimal the athlete typed, German or not: "62,5", "62.5", " 62 ".
 *
 * Returns null for an empty field and NaN for anything else that is not a
 * plain number ("6,2,5", "1.000,5", "abc"), so callers can tell "left blank"
 * from "typo" instead of silently storing the wrong value.
 *
 * Decimal fields must be `type="text" inputMode="decimal"` and go through
 * this: `type="number"` in a German-locale browser dropped the comma, so
 * "62,5" kg arrived as 625.
 */
export function parseDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^\d+(?:[.,]\d+)?$/.test(trimmed)) return Number.NaN;
  return Number(trimmed.replace(",", "."));
}

/** A stored number as the athlete would type it back: 62.5 → "62,5". */
export function decimalInputValue(value: number | null | undefined): string {
  return value == null ? "" : String(value).replace(".", ",");
}
