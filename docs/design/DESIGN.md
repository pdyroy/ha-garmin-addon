# Design

The visual system of Pacer v3, "Leistungsdiagnostik". Product truth — who
uses this, where, and what it must never become — is in
[PRODUCT.md](PRODUCT.md). This file records the decisions that follow from it.

## The idea

Pacer reads like the report a performance lab hands an athlete. A lab does not
print "HRV 62"; it prints the value, the unit, the reference interval, and a
mark showing where the value sits in it. That is the whole design: **a number
is never shown bare when it only means something relative to what is normal
for this person.**

What this refuses: the category default of rings and dials on a near-black
dashboard, where a score is decoration and the reader has to remember what
yesterday looked like.

## Mode and scene

Operate. Two scenes, equally weighted: a phone in a dim room in the morning,
and a desktop inside Home Assistant's ingress iframe in the evening. Both
themes are first-class and follow the system; neither is the "real" one.

## Colour

Strategy: restrained, with colour doing three jobs — the shell, state, and
data. Tokens live in `pacer/app/tooling/tailwind/theme.css`, each declared
once with `light-dark()`. Neutrals carry a faint tint of hue 220–232.

| Role | Token | Light | Dark |
|---|---|---|---|
| Paper | `--background` | `oklch(0.972 0.005 225)` | `oklch(0.17 0.012 232)` |
| Sheet | `--card` | `oklch(1 0 0)` | `oklch(0.208 0.014 232)` |
| Ink | `--foreground` | `oklch(0.25 0.022 235)` | `oklch(0.955 0.006 225)` |
| Small print | `--muted-foreground` | `oklch(0.47 0.02 232)` | `oklch(0.73 0.016 225)` |
| Rule | `--border` | `oklch(0.895 0.009 228)` | `oklch(0.305 0.015 230)` |
| Petrol | `--primary` | `oklch(0.46 0.085 215)` | `oklch(0.8 0.09 202)` |
| Normal range | `--range` | `oklch(0.895 0.04 205)` | `oklch(0.37 0.05 210)` |
| Rail | `--sidebar` | `oklch(0.235 0.036 222)` | same |
| Scrim | `--scrim` | `oklch(0.17 0.012 232 / 0.5)` | same |

- **Petrol** is for actions, the current selection and focus. Nothing else.
- **The rail** (sidebar, mobile bar) is deep petrol in both themes. It is the
  one committed field of colour and carries the identity.
- **Status** is a fixed vocabulary — `good`, `caution`, `elevated`, `concern`,
  `info` — as text or a marker, never as a filled banner. A status colour is
  always accompanied by a word.
- **Data series** use `--chart-1` (petrol) first, then `--chart-2`…`-5`.

## Type

One family: **Atkinson Hyperlegible Next** (with its Mono for the few tabular
diagnostics). Chosen because its letterforms are drawn to be told apart — the
right property for digits read half awake — not for novelty.

- Fixed rem scale, no fluid sizes. Page title `text-2xl` at weight 650.
- Section headings: sentence case, `text-sm font-medium`. No eyebrows.
- Measured values: the `value` utility (tabular figures, weight 650).
- Small print, units, table headings: the `caption` utility.

## Shape and depth

- Radius is tight: 6 px controls, 8 px sheets (`--radius: 0.375rem`).
- Sheets are flat with a hairline border (`panel`). Shadows are reserved for
  things that float: the picker dialog, popovers, toasts.
- Never nest a panel in a panel. Inside a sheet, separate with a rule.

## The range bar

`components/range-bar.tsx` — a hairline scale, the normal range as a shaded
band, the measured value as a dot. It takes its colour from the status
vocabulary only when the value is out of range in the unfavourable direction.
The band carries a petrol edge and the scale a mid-grey line, so both hold
3:1 against the sheet; where space allows the interval is also printed in
figures, and on phones it moves under the bar rather than disappearing.

Where it appears, and what "normal" means there:

| Screen | Value | Normal range |
|---|---|---|
| Heute · Readiness | the score, on its 0–100 scale with zone ticks | mean ± 1 SD of the last 28 days' scores |
| Heute · Messwerte der Nacht | HRV, resting pulse, sleep, stress, … | mean ± 1 SD of the last 28 days |
| Vitalwerte | each vital | mean ± 1 SD of the selected period |
| Laufen · Diese Woche | weekly distance, longest run | span of the four weeks before |
| Run detail · Vergleich | pace, pulse, efficiency | middle half of similar runs |
| Kraft · Übung | latest estimated 1RM | span of the last six sessions |

Every range bar states its definition of normal in the caption beneath it,
and says so when a range does not exist yet. Reach for it before adding a
stat tile.

## Components

- **Findings table** — measurement, value + unit, normal range, range bar.
  The default way to present several values of the same kind.
- **Segmented control** (`components/segmented.tsx`) — the one switch for
  view and period. 40 px tall on touch, 32 px with a pointer.
- **Set row** (strength log) — 44 px fields, the previous session's values as
  placeholders, a 44 px tick that saves. A saved row is tinted `good`.
- **Charts** — recharts, themed once in `styles.css`. Bars for sums per
  period, lines for a value over time, a dashed line for a reference.

## Motion

150–250 ms on state changes (the tick, a segment, the rail widening). No
entrance choreography. `prefers-reduced-motion` switches all of it off.

## Navigation

A petrol rail on the left from `sm`, widening on hover between `sm` and `lg`;
a bottom bar with five sections plus "Mehr" on phones; the active section's
pages as a tab strip below `lg`. Defined once in `_components/app-nav.tsx`.

## How the direction was chosen

The direction was picked by the user from four written options
(Leistungsdiagnostik, München 72, Tartanbahn, category standard). No
Impeccable concept roll ran for it — the tool's engine could not be installed
in the build environment — so there is no seed reference, and no comp: the
build was code-led and reviewed from screenshots of the running app.

## Not yet brought up to this standard

The pages outside Heute, Kraft, Laufen, the run detail and Vitalwerte were
moved onto the new tokens, surface and controls but not re-composed. They
still use stat tiles and tinted insight cards in places where a findings
table would say more.
