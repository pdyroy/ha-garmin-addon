/**
 * German display names for Garmin sport types.
 *
 * Lived as two drifting copies in `activities/page.tsx` and
 * `workout/[id]/page.tsx` — the copies disagreed on whether
 * `strength_training` resolved at all.
 */
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Bike,
  Dumbbell,
  Footprints,
  Mountain,
  PersonStanding,
  Waves,
} from "lucide-react";

const SPORT_LABELS_DE: Record<string, string> = {
  running: "Laufen",
  "trail running": "Trailrunning",
  "treadmill running": "Laufband",
  "indoor running": "Indoor-Laufen",
  cycling: "Radfahren",
  "road biking": "Rennradfahren",
  "mountain biking": "Mountainbiken",
  "indoor cycling": "Indoor-Radfahren",
  "virtual ride": "Virtuelle Fahrt",
  strength_training: "Krafttraining",
  "strength training": "Krafttraining",
  weightlifting: "Gewichtheben",
  swimming: "Schwimmen",
  "lap swimming": "Bahnenschwimmen",
  "open water swimming": "Freiwasserschwimmen",
  walking: "Gehen",
  "treadmill walking": "Gehen (Laufband)",
  hiking: "Wandern",
  yoga: "Yoga",
  pilates: "Pilates",
  meditation: "Meditation",
  stretching: "Dehnen",
  breathwork: "Atemübungen",
  mobility: "Beweglichkeit",
  elliptical: "Crosstrainer",
  rowing: "Rudern",
  "indoor rowing": "Indoor-Rudern",
  other: "Sonstiges",
};

/** Falls back to a title-cased version of the raw type for unknown sports. */
export function sportLabel(sportType: string | null | undefined): string {
  if (!sportType) return "Aktivität";
  const spaced = sportType.replace(/_/g, " ").toLowerCase();
  return (
    SPORT_LABELS_DE[sportType.toLowerCase()] ??
    SPORT_LABELS_DE[spaced] ??
    spaced.replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

/** One icon per sport family, matched on the raw Garmin type. */
export function sportIcon(sportType: string | null | undefined): LucideIcon {
  const t = (sportType ?? "").toLowerCase();
  if (/run|jog/.test(t)) return Footprints;
  if (/cycl|bik|ride/.test(t)) return Bike;
  if (t.includes("swim")) return Waves;
  if (/strength|weight|lift/.test(t)) return Dumbbell;
  if (/hik|walk/.test(t)) return Mountain;
  if (/yoga|pilates|stretch|mobil|breath|medit/.test(t)) return PersonStanding;
  if (t.includes("row")) return Waves;
  return Activity;
}
