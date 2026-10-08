import type { WorkoutStructureBlock } from "../../types";

export interface WorkoutTemplate {
  id: string;
  sport: string;
  workoutType: string;
  title: string;
  description: string;
  intensity: "easy" | "moderate" | "hard" | "very_hard";
  durationRange: [number, number];
  hrZoneRange: [number, number];
  strainRange: [number, number];
  structure: WorkoutStructureBlock[];
}

export const runningTemplates: WorkoutTemplate[] = [
  {
    id: "run-easy",
    sport: "running",
    workoutType: "easy_run",
    title: "Lockerer Dauerlauf",
    description: "Gleichmäßig locker, im Plaudertempo",
    intensity: "easy",
    durationRange: [30, 45],
    hrZoneRange: [2, 2],
    strainRange: [4, 7],
    structure: [
      {
        phase: "warmup",
        description: "2 min gehen, dann locker traben",
        durationMinutes: 5,
        hrZone: 1,
      },
      {
        phase: "main",
        description: "Lockerer Lauf",
        durationMinutes: 25,
        hrZone: 2,
      },
      {
        phase: "cooldown",
        description: "3–5 min gehen",
        durationMinutes: 5,
        hrZone: 1,
      },
    ],
  },
  {
    id: "run-recovery",
    sport: "running",
    workoutType: "recovery_jog",
    title: "Regenerationslauf",
    description: "Sehr locker, aktive Erholung",
    intensity: "easy",
    durationRange: [20, 30],
    hrZoneRange: [1, 2],
    strainRange: [2, 4],
    structure: [
      {
        phase: "warmup",
        description: "Lockeres Gehen",
        durationMinutes: 3,
        hrZone: 1,
      },
      {
        phase: "main",
        description: "Sehr lockeres Traben",
        durationMinutes: 20,
        hrZone: 1,
      },
      {
        phase: "cooldown",
        description: "Gehen + Dehnen",
        durationMinutes: 5,
        hrZone: 1,
      },
    ],
  },
  {
    id: "run-tempo",
    sport: "running",
    workoutType: "tempo_run",
    title: "Tempolauf",
    description: "Anhaltend an der Schwelle, für bessere Laktattoleranz",
    intensity: "hard",
    durationRange: [35, 50],
    hrZoneRange: [3, 4],
    strainRange: [10, 14],
    structure: [
      {
        phase: "warmup",
        description: "Lockeres Traben mit dynamischem Dehnen",
        durationMinutes: 10,
        hrZone: 2,
      },
      {
        phase: "main",
        description: "Tempo: angenehm hart",
        durationMinutes: 25,
        hrZone: 4,
      },
      {
        phase: "cooldown",
        description: "Locker traben + gehen",
        durationMinutes: 10,
        hrZone: 1,
      },
    ],
  },
  {
    id: "run-intervals-vo2",
    sport: "running",
    workoutType: "vo2_intervals",
    title: "VO2max-Intervalle",
    description: "Hochintensive Intervalle für mehr aerobe Kapazität",
    intensity: "very_hard",
    durationRange: [40, 55],
    hrZoneRange: [4, 5],
    strainRange: [14, 18],
    structure: [
      {
        phase: "warmup",
        description: "Locker traben + Steigerungen",
        durationMinutes: 10,
        hrZone: 2,
      },
      {
        phase: "main",
        description: "6×3 min hart, 2 min locker traben dazwischen",
        durationMinutes: 30,
        hrZone: 5,
      },
      {
        phase: "cooldown",
        description: "Locker traben + gehen",
        durationMinutes: 10,
        hrZone: 1,
      },
    ],
  },
  {
    id: "run-long",
    sport: "running",
    workoutType: "long_run",
    title: "Langer Lauf",
    description: "Lange aerobe Ausdauer in lockerem Tempo",
    intensity: "moderate",
    durationRange: [60, 90],
    hrZoneRange: [2, 2],
    strainRange: [10, 14],
    structure: [
      {
        phase: "warmup",
        description: "Sehr locker beginnen, ins Tempo steigern",
        durationMinutes: 10,
        hrZone: 1,
      },
      {
        phase: "main",
        description: "Gleichmäßig locker",
        durationMinutes: 60,
        hrZone: 2,
      },
      {
        phase: "cooldown",
        description: "Locker traben + gehen",
        durationMinutes: 10,
        hrZone: 1,
      },
    ],
  },
  {
    id: "run-strides",
    sport: "running",
    workoutType: "easy_with_strides",
    title: "Lockerer Lauf + Steigerungen",
    description:
      "Lockerer Lauf mit kurzen Steigerungen zur neuromuskulären Aktivierung",
    intensity: "easy",
    durationRange: [35, 45],
    hrZoneRange: [2, 5],
    strainRange: [5, 8],
    structure: [
      {
        phase: "warmup",
        description: "Lockeres Traben",
        durationMinutes: 10,
        hrZone: 2,
      },
      {
        phase: "main",
        description: "Lockerer Lauf, dann 6×20 s Steigerungen mit voller Pause",
        durationMinutes: 25,
        hrZone: 2,
      },
      {
        phase: "cooldown",
        description: "Locker traben + gehen",
        durationMinutes: 5,
        hrZone: 1,
      },
    ],
  },
  {
    id: "run-fartlek",
    sport: "running",
    workoutType: "fartlek",
    title: "Fahrtspiel",
    description: "Wechselndes Tempo nach Gefühl",
    intensity: "moderate",
    durationRange: [35, 50],
    hrZoneRange: [2, 4],
    strainRange: [8, 12],
    structure: [
      {
        phase: "warmup",
        description: "Lockeres Traben",
        durationMinutes: 10,
        hrZone: 2,
      },
      {
        phase: "main",
        description: "2–3 min zügig/hart im Wechsel mit 2–3 min locker",
        durationMinutes: 25,
        hrZone: 3,
      },
      {
        phase: "cooldown",
        description: "Lockeres Traben",
        durationMinutes: 5,
        hrZone: 1,
      },
    ],
  },
];

export const cyclingTemplates: WorkoutTemplate[] = [
  {
    id: "cycle-endurance",
    sport: "cycling",
    workoutType: "endurance_ride",
    title: "Grundlagenausfahrt",
    description: "Gleichmäßig aerob fahren",
    intensity: "easy",
    durationRange: [60, 90],
    hrZoneRange: [2, 2],
    strainRange: [6, 10],
    structure: [
      {
        phase: "warmup",
        description: "Locker kurbeln, Trittfrequenz steigern",
        durationMinutes: 10,
        hrZone: 1,
      },
      {
        phase: "main",
        description: "Gleichmäßig in Zone 2 fahren",
        durationMinutes: 60,
        hrZone: 2,
      },
      {
        phase: "cooldown",
        description: "Locker kurbeln",
        durationMinutes: 10,
        hrZone: 1,
      },
    ],
  },
  {
    id: "cycle-recovery",
    sport: "cycling",
    workoutType: "recovery_spin",
    title: "Regenerationsfahrt",
    description: "Sehr locker, hohe Trittfrequenz",
    intensity: "easy",
    durationRange: [30, 40],
    hrZoneRange: [1, 1],
    strainRange: [2, 4],
    structure: [
      {
        phase: "warmup",
        description: "Locker kurbeln",
        durationMinutes: 5,
        hrZone: 1,
      },
      {
        phase: "main",
        description: "Sehr locker kurbeln, Trittfrequenz 90+",
        durationMinutes: 25,
        hrZone: 1,
      },
      {
        phase: "cooldown",
        description: "Locker kurbeln",
        durationMinutes: 5,
        hrZone: 1,
      },
    ],
  },
  {
    id: "cycle-sweetspot",
    sport: "cycling",
    workoutType: "sweet_spot",
    title: "Sweet-Spot-Intervalle",
    description: "Intervalle knapp unter der Schwelle, 88–93 % FTP",
    intensity: "hard",
    durationRange: [50, 70],
    hrZoneRange: [3, 4],
    strainRange: [10, 14],
    structure: [
      {
        phase: "warmup",
        description: "Progressiv einrollen",
        durationMinutes: 10,
        hrZone: 2,
      },
      {
        phase: "main",
        description: "3×10 min Sweet Spot, 5 min Pause",
        durationMinutes: 45,
        hrZone: 4,
      },
      {
        phase: "cooldown",
        description: "Locker kurbeln",
        durationMinutes: 10,
        hrZone: 1,
      },
    ],
  },
  {
    id: "cycle-vo2",
    sport: "cycling",
    workoutType: "vo2_intervals",
    title: "VO2max-Intervalle",
    description: "Kurze, harte Intervalle bei 106–120 % FTP",
    intensity: "very_hard",
    durationRange: [45, 60],
    hrZoneRange: [5, 5],
    strainRange: [14, 18],
    structure: [
      {
        phase: "warmup",
        description: "Progressiv steigern",
        durationMinutes: 10,
        hrZone: 2,
      },
      {
        phase: "main",
        description: "5×4 min VO2max, 4 min locker",
        durationMinutes: 40,
        hrZone: 5,
      },
      {
        phase: "cooldown",
        description: "Locker kurbeln",
        durationMinutes: 10,
        hrZone: 1,
      },
    ],
  },
];

export const strengthTemplates: WorkoutTemplate[] = [
  {
    id: "str-upper-heavy",
    sport: "strength",
    workoutType: "upper_heavy",
    title: "Oberkörper schwer",
    description: "Grundübungen Oberkörper, Fokus Maximalkraft",
    intensity: "hard",
    durationRange: [45, 60],
    hrZoneRange: [2, 3],
    strainRange: [8, 12],
    structure: [
      {
        phase: "warmup",
        description: "5 min leichtes Cardio + Bandübungen",
        durationMinutes: 5,
      },
      {
        phase: "main",
        description: "Bankdrücken 4×5, Schulterdrücken 4×5, Rudern 4×5, dann 3×10 Ergänzung",
        durationMinutes: 45,
      },
      { phase: "cooldown", description: "Dehnen", durationMinutes: 5 },
    ],
  },
  {
    id: "str-lower-heavy",
    sport: "strength",
    workoutType: "lower_heavy",
    title: "Unterkörper schwer",
    description: "Kniebeuge und Kreuzheben, Kraftaufbau",
    intensity: "hard",
    durationRange: [45, 60],
    hrZoneRange: [2, 4],
    strainRange: [10, 14],
    structure: [
      {
        phase: "warmup",
        description: "5 min Rad + Mobilität",
        durationMinutes: 5,
      },
      {
        phase: "main",
        description:
          "Kniebeuge 4×5, RDL 4×5, Ausfallschritte 3×8, dann Ergänzungsübungen",
        durationMinutes: 45,
      },
      {
        phase: "cooldown",
        description: "Faszienrolle + Dehnen",
        durationMinutes: 5,
      },
    ],
  },
  {
    id: "str-full-moderate",
    sport: "strength",
    workoutType: "full_body",
    title: "Ganzkörper moderat",
    description: "Alle großen Muskelgruppen, moderate Intensität",
    intensity: "moderate",
    durationRange: [40, 50],
    hrZoneRange: [2, 3],
    strainRange: [7, 10],
    structure: [
      {
        phase: "warmup",
        description: "Dynamisches Aufwärmen",
        durationMinutes: 5,
      },
      {
        phase: "main",
        description:
          "3×8 Grundübungen (Kniebeuge, Bankdrücken, Rudern, Schulterdrücken) + 2×12 Ergänzung",
        durationMinutes: 35,
      },
      { phase: "cooldown", description: "Dehnen", durationMinutes: 5 },
    ],
  },
  {
    id: "str-deload",
    sport: "strength",
    workoutType: "deload",
    title: "Deload-Einheit",
    description: "Weniger Umfang und Intensität zur Erholung",
    intensity: "easy",
    durationRange: [30, 40],
    hrZoneRange: [1, 2],
    strainRange: [3, 5],
    structure: [
      { phase: "warmup", description: "Leichtes Cardio", durationMinutes: 5 },
      {
        phase: "main",
        description: "3×5 mit 60 % der üblichen Last bei den Hauptübungen",
        durationMinutes: 25,
      },
      { phase: "cooldown", description: "Mobilität", durationMinutes: 10 },
    ],
  },
];

export const allTemplates: WorkoutTemplate[] = [
  ...runningTemplates,
  ...cyclingTemplates,
  ...strengthTemplates,
];
