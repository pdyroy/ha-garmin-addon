/**
 * The status vocabulary shared by every page. Class names are spelled out in
 * full so Tailwind's scanner sees them.
 */
export type Tone = "good" | "caution" | "elevated" | "concern" | "info";

export const TONE_TEXT: Record<Tone, string> = {
  good: "text-good",
  caution: "text-caution",
  elevated: "text-elevated",
  concern: "text-concern",
  info: "text-info",
};

export const TONE_BG: Record<Tone, string> = {
  good: "bg-good/12",
  caution: "bg-caution/12",
  elevated: "bg-elevated/12",
  concern: "bg-concern/12",
  info: "bg-info/12",
};
