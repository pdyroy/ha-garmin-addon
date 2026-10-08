# Product

## Register

product

## Users

One athlete per installation, German-speaking, running Pacer as a Home
Assistant add-on on their own hardware. Two contexts, used equally:

- **Morning, phone, half awake.** Inside the HA companion app, often in a dim
  room: "How recovered am I, and what should I do today?" Answered in one
  glance, without scrolling.
- **Evening, desktop, analytical.** Inside the HA ingress iframe (1000–1900 px
  wide): looking back over the week, comparing load against recovery, asking
  the coach about a specific run.

## Product Purpose

Turn Garmin (and optionally Strava) data into daily, explainable training
decisions: a readiness score, today's recommendation, and the analysis behind
both — computed locally, with the health data never leaving the user's network
unless they choose an AI backend.

Success: the morning question is answered in under five seconds, and every
number on screen can be traced back to what it was computed from.

## Brand Personality

Calm, precise, candid. A sport scientist who shows the data and says how sure
they are — never a hype app. Confidence is earned by saying "this is an
estimate" when it is one.

## Anti-references

- Gamified fitness apps: streak fireworks, badges, confetti, motivational copy.
- SaaS hero-metric dashboards: giant number + gradient + three supporting stats
  on every card.
- Emoji as iconography. They render differently on every device and turn a
  measurement tool into a chat.
- Colour as decoration. Red and green mean something here (strain, risk,
  recovery); they must not be spent on ornament.

## Design Principles

1. **Answer first, evidence second.** Every screen leads with the conclusion
   and puts the derivation one level down, never the other way round.
2. **Honest uncertainty.** Data age, confidence and estimate-vs-measurement
   are first-class UI, not footnotes.
3. **One vocabulary.** The same status colours, the same card, the same header
   on every page — the athlete learns the system once.
4. **Fits inside Home Assistant.** Works in an iframe, on a phone, in both
   themes, without a login of its own.

## Accessibility & Inclusion

WCAG 2.2 AA: 4.5:1 body text in both themes, status never conveyed by colour
alone (icon or label alongside), 44 px touch targets in mobile navigation,
`prefers-reduced-motion` respected, keyboard-reachable navigation with visible
focus.
