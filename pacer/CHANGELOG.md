# Changelog

## 3.1.1

### Fixed

- The add-on options — AI backend, API key, model and the rest — no longer
  come back empty after the add-on was uninstalled and installed again.
  Home Assistant drops them on uninstall; Pacer now keeps a copy in its
  config folder and restores it on the first start, on the options page
  too. Values entered before that first start are kept. The copy holds the
  same secrets as the options and goes when you choose to delete the
  add-on's configuration on uninstall.

## 3.1.0

Your numbers next to other people's, each against a named reference group.

### Added

- **Vergleich mit der Bevölkerung** for resting heart rate (Vitalwerte),
  overnight HRV (HRV) and sleep duration (Schlaf): your 30-day mean as a
  percentile of a published reference group, drawn against the middle half
  of that group. A card appears from 14 days of data and needs your age in
  the profile. Each one names its source and what limits it:
  - Resting heart rate: the Fenland Study (Gonzales et al., PLoS One 2023),
    10,865 adults from English GP lists, measured as the daily minimum like
    the watch does. By sex, not by age.
  - Overnight HRV: 21,604 wearable users by age and sex (Grosicki et al.,
    Am J Physiol Heart Circ Physiol 2026), nightly RMSSD as a seven-day
    mean. A fitter group than the general population.
  - Sleep duration: 116,879 users of a sleep sensor (Scott et al., Sleep
    2025), all adults together. The coarsest of the three — read it to
    about ten points.
- A percentile for VO2max on the Fitness page, by age and sex, next to the
  fitness age and read from the same table.
- The coach is given the same four percentiles with their reference groups,
  and told to name the group and to treat a percentile as a position, not a
  verdict.

### Changed

- **Fitness age is now read from the FRIEND registry** (Kaminsky et al.,
  Mayo Clin Proc 2015: 7783 measured treadmill tests, the table ACSM's
  guidelines reprint) instead of the Norwegian HUNT3 cohort, whose healthy
  volunteers made an average athlete look decades older. Expect a lower
  fitness age than before. `sensor.pacer_fitness_age` changes with it, and
  its attribute `population_mean_vo2max` is now `reference_median_vo2max` —
  adjust automations that read it.

### Fixed

- The Fitness page could call a VO2max "Sehr gut" and, one card further
  down, 23 years older than its owner. The rating came from a hard-coded
  table that assumed a man of 30 to 39 for everyone, the "beste 30 %" from
  an invented mapping, the age from a third reference, and the coach used a
  fourth. All of them now come from one table.

## 3.0.0

A lifting log worth using, a real analysis of every run, and a new look.

### Added

- **Kraft is a full training log.** Built for a phone on the gym floor: one
  block per exercise, one row per set, every row pre-filled with what you
  lifted last time. A tap on the tick saves the set — there is no separate
  save step — and a record is announced the moment it falls.
  - **Records** per exercise: heaviest weight, estimated 1RM (Epley, up to
    12 repetitions), session volume, and repetitions for bodyweight work,
    plus a rep-max table (1–10) and a strength curve over time.
  - **Routines**: save a session as a template and start it with one tap.
  - **Your own exercises**, with or without a movement pattern. The built-in
    catalogue grew from 40 to 66 and now includes isolation work.
  - **Garmin import**: sets recorded on the watch during a strength activity
    are copied into the log instead of being typed twice. Exercises the
    catalogue does not know arrive under their Garmin name.
  - **Works without a connection.** A ticked set is stored on the device
    first and sent second. If the gym has no signal the log keeps working,
    says so, and catches up on its own once Pacer is reachable again — from
    whichever page is opened next.
  - **Verlauf**: sets per week, the latest records, every session, and the
    nine-pattern coverage that was the whole page before.
- **Laufanalyse on every run**, computed from the recorded stream: kilometre
  splits with grade-adjusted pace (Minetti), pace:heart-rate decoupling and
  heart-rate drift, the second half against the first, pace spread, the
  fastest 400 m to marathon inside the run, and the run ranked against your
  runs of a similar distance. Pauses are removed first.
- **Laufen**, a new page under Training: this week against your normal week,
  kilometres per week, aerobic efficiency per run, and your best times over
  each distance with the run they came from.
- **Messwerte der Nacht** on Heute: last night's HRV, resting pulse, sleep,
  stress and the rest, each drawn on your own normal range of the past four
  weeks, with a count of how many are outside it.

- **The coach knows all of it.** Its data now includes the strength log set
  by set with records and estimated 1RM, the running overview, the analysis
  of the run you ask about, and last night's measurements against your
  normal range — the same numbers the pages show. It can suggest the next
  session's loads from your latest sets and points to the page where a
  chart lives.

### Changed

- **New interface ("Leistungsdiagnostik").** Pacer now reads like the report
  a performance lab hands an athlete: cool paper, graphite ink, one petrol
  accent, a petrol navigation rail in both themes, tight corners, hairline
  rules. A value is no longer shown bare — the range bar places it on what
  is normal for you. Readiness lost its ring for a ticked 0–100 scale that
  shows where the next zone begins. See `docs/design/DESIGN.md`.
- **Typeface: Atkinson Hyperlegible Next**, drawn so similar digits cannot be
  confused — the right property for numbers read half awake.
- Vitalwerte shows each metric as one finding (value, status, baseline, range
  bar) instead of a coloured banner and three tiles.
- One segmented control for every "which view / which period" switch.
- The coach is told the names of your own exercises instead of their ids.

### Fixed

- The coach's "figures not in your data" warning no longer fires on a
  decimal comma: "116,7 kg" was being checked as 1167 kg.

### Notes

- Three new tables (`custom_exercise`, `strength_routine`,
  `garmin_strength_import`) and one new column
  (`strength_set.garmin_activity_id`) are created on the first boot. Existing
  strength sets are kept as they are.
- The fastest stretches inside a run are timed on the clock: a recovery spent
  standing inside the stretch counts. Pace, splits and decoupling still leave
  pauses out.
- Best times on the Laufen page are read from lap boundaries, so they are
  exact to the kilometre with 1 km auto-laps and conservative in between.
- The Garmin exercise mapping is written against Garmin's published names,
  not against every watch. If an exercise lands under the wrong name, the raw
  data is still in the database and the table is one file
  (`packages/api/src/lib/garmin-strength.ts`).

## 2.0.0

A full audit and overhaul: correctness fixes across the data path, a leaner
runtime, and a new interface.

### Fixed

- **Weights with a decimal comma were stored ten times too heavy.** The
  strength log, body weight/height and reference values used number inputs;
  in a German-locale browser those drop the comma, so "62,5" kg was saved as
  625 kg and an RPE of "8,5" was rejected as 85. Decimal fields now accept
  "62,5" and "62.5" alike, and a typo is reported instead of guessed at.
- **"Today" is your day, not the server's.** Every router computed its
  calendar day with `toISOString()`, i.e. in UTC. East of UTC the morning
  readiness check read *yesterday's* row until UTC midnight caught up
  (Brisbane: until 10:00). All day boundaries now use the athlete's zone —
  the profile zone, falling back to the `user_timezone` option the sync and
  the HA sensors already used, so web UI and sensors agree. The UI no longer
  shows times in UTC when the profile zone was never set.
- **One CTL on the Training page.** The CTL/ATL/TSB tiles came from a
  strain-scaled 42-day window seeded at zero and showed roughly a tenth of the
  value the chart beside them plotted under the same label. They now read
  the chart's series.
- **ACWR gauge ticks** sat at equal distances for unequal values
  (0 / 0.8 / 1.3 / 1.5 / 2.0), so the marker read against the wrong number.
- **Load focus** no longer draws a fixed 70/30 donut as if it were measured;
  it states the category the engine actually computes.
- **Coach:** every message in the history was labelled with the currently
  selected specialist; the input sat underneath the mobile navigation bar;
  stored disclaimers and quality badges were fed back to the model as history;
  a dead abort controller pretended to cancel requests.
- **Insights:** the best readiness zone ("prime") received weaker advice than
  "high"; the ramp-rate insight labelled CTL points per week as a percentage.
- **Security:** the AI API key was passed to the ingress proxy — the one
  process reachable from the hassio network — because the scrub list still
  named the old `OPENROUTER_API_KEY`.
- **Supervision:** a crashed Strava sync was never restarted, and a restarted
  Garmin sync stopped backing up to `/share/`.
- Saving health information did nothing for a user without a profile row;
  it is an upsert now.
- Coach-memory embeddings no longer fall back to the chat model, whose
  vectors could never match the stored ones.
- Hydration errors: the Journal history nested buttons inside a button, the
  Correlations matrix rendered keyless fragments, and the home page streamed
  unresolved prefetches into client components.
- The closed "Mehr" sheet on phones stayed in the tab order and the
  accessibility tree.
- The UI showed version `0.24.0`; it now shows the add-on version.
- The dark-mode fallback stylesheet had broken shadow declarations.

### Changed

- **New interface.** One token system, declared once per colour with
  `light-dark()`, with a fixed status vocabulary (good / caution / elevated /
  concern / info) that replaces 591 hard-coded colour classes — green-400 text
  on white failed contrast across the light theme. Icons replace emoji
  throughout. A sidebar with the Pacer mark, data freshness with a sync
  button, theme switch and version; the active section's pages listed beneath
  it. One page header style, sentence-case section headings, themed charts.
- **Heute, redesigned.** Readiness and today's recommendation lead side by
  side; the readiness card carries its four drivers, confidence and data
  freshness. Quick links and the floating coach button are gone — the
  navigation already has them.
- **German throughout.** Readiness explanations, action suggestions,
  recommendation rules, workouts, training status, recovery estimates,
  what-if options and insights were English inside a German UI.
- New add-on icon and logo (the old ones still said "PulseCoach").

### Streamlined

- The `pacer` run script shrank from 620 to 370 lines: one worker table, one
  supervision loop, no duplicated loop bodies, no redundant `ALTER TABLE`s
  (the schema declares those columns); pre-push repairs now run before the
  push that depends on them.
- Removed dead API surface: the template `post` and `auth` routers and the
  `post` table, the unused `baselines` router, mock Garmin OAuth procedures,
  and a dozen procedures no page called. Navigation is rendered once by the
  layout instead of by 25 pages. Duplicate sport-icon maps merged.
- The image is built with Node 22 to match the runtime; the build context
  no longer ships the 1.3 GB local pnpm store; `scripts/build-local.sh`
  builds from this repository again instead of a long-gone external path.

## 1.3.0

- **AI backends consolidated into one OpenAI-compatible client.** OpenRouter,
  HA Conversation and the local-Ollama *chat* path are gone, replaced by a
  single URL + API key + model backend (`ai_backend` = `requesty` | `openrouter`
  | `none`, with `ai_api_key`, `ai_model`, `ai_base_url`). OpenRouter keeps its
  zero-data-retention provider routing and reasoning controls on that path.
  Ollama survives only for coach-memory/RAG embeddings. **Config note:** after
  updating, set `ai_backend` and `ai_api_key`/`ai_model` once in Settings — Garmin
  tokens and your HA session are unaffected, no re-login.
- **The coach now sees a true "today" window.** A dedicated `## Today's Training`
  section filters activities by the athlete's calendar day, so "wie war der Lauf
  heute" is answered from today's session — and when there is none it says it may
  simply be unsynced rather than assuming rest.
- **Metric staleness is surfaced.** The news of "today's" Body Battery / HRV /
  Readiness actually read the newest daily-metric row, which can lag a day or
  more when sync is behind. A `## Data Freshness` notice now states the row's age
  and forbids presenting it as current.
- **Missing data is explained, not just declared.** The empty-account path now
  lists what is absent per category (profile / metrics / activities / advanced /
  readiness) and points at checking sync, instead of a bare "no data" line.
- **The quality gate now catches unit-label fabrications.** The numeric-claim
  matcher ended in a word boundary that never matched punctuation units like `%`
  or `°`, so a "top 30 % of your age" line was never flagged. It now matches
  those and only approves a unit claim against a same-unit context figure, so an
  unrelated number can no longer "confirm" a percentile. Nine regression tests
  cover extraction, unit-aware support and the gate itself; seven smoke tests
  pin the generic backend plumbing.

## 1.2.3

- **Fix:** the running coach now targets the actual most recent run. The
  run-detail selector reversed the newest-first activity list and then took
  the first run it found — the OLDEST session in the 30-day window — while
  labelling it "most recent", so a "letzter Lauf" question was answered from
  the wrong session. The selection is now a pure, tested helper.
- **Fix:** a failing data query no longer takes the whole coach down. The
  data-contest builder runs roughly a dozen queries up front; any one of them
  (e.g. against a schema the running image does not expect) used to reject
  every message before it reached the LLM. It now degrades to a short, honest
  "data unavailable" context instead of throwing.
- **Fix:** the strength log failed to save against an upgraded database that
  still held the dropped `notes` column. The boot script now drops that
  column explicitly before pushing the schema, so the push runs clean.
- The coach's run-detail feature also regains correct efficiency-question
  detection ("Laufeffizienz"), stops treating a bare "minutenweise" as a
  request for per-minute data, and computes the running-form score inline
  when only the raw columns are available.

## 1.2.2

- Strength training is now tracked by movement pattern rather than by muscle
  group. A new **Kraft** page under Training shows nine tiles — squat, hinge,
  lunge, horizontal and vertical push, horizontal and vertical pull, loaded
  carry, rotation/anti-rotation — and says which of them actually got loaded
  over a rolling 7- or 14-day window. A session count cannot answer that: a
  full-looking week routinely misses the horizontal pull and the carry.
- Sets, reps and weights are entered in the add-on, seven slots per exercise
  per day, over a seeded catalogue of 42 exercises tagged with equipment and
  whether they load one side at a time. Garmin's own strength tracking
  records that a session happened and nothing about its content, so it is not
  used as the source here.
- Coverage and staleness are deliberately separate horizons. A pattern counts
  as covered inside the window; it only raises a warning once more than ten
  days have passed since it was last trained at all, looking past the window
  to do so. A pattern never logged is reported as missing data rather than as
  a warning, so the first week of logging does not fire nine alarms.
- The coach can now read the strength log. A new prompt section carries
  pattern coverage, per-pattern recency and the heaviest logged set per
  exercise, and the grounding rules forbid inferring exercises or loads from
  a session's duration and heart rate — on a strength session, strain and
  average HR measure rest intervals, not mechanical load. When Garmin shows
  strength sessions but nothing is logged, the prompt says so explicitly
  instead of leaving a gap the model would fill with invention.
- **Fix:** German aggregate questions now widen the coach's activity window.
  The matcher that decides between 14 days / 10 activities and 365 days / 500
  was English-only, while the answer language is German — so "wie viele
  Kilometer bin ich dieses Jahr gelaufen?" was answered from two weeks of
  history. Both languages are recognised now, with a regression test.
- The coach's waiting indicator is a filling ring with the elapsed seconds in
  it, replacing the bouncing dots. It fills against the measured typical
  answer time and switches to a spinning arc once the wait stops being
  predictable, rather than sitting at 100% while nothing arrives.
- The per-agent YouTube search suggestions collapsed into one shared rule.
  Four agents carried three hardcoded example searches each, which padded
  every prompt and every answer with references the coach cannot verify.

## 1.2.1

- Replaced the out-of-date architecture diagram in the README with an
  accurate component table: added the Strava sync, coach-memory rebuild and
  Stress-Board rescore services, and corrected the notify cadence (60 min,
  not 30) and stress rescore (6 h, not hourly).

## 1.2.0

- The coach can now read the detail of a specific run instead of only the
  one-line summary in the prompt. Splits per kilometre, running form
  (cadence/SPM, ground-contact time, vertical oscillation, stride), HR
  zones and HR drift are rendered on demand, plus an opt-in downsampled
  per-minute HR/pace curve — all deterministic text, so it works the same
  on OpenRouter, Requesty and Ollama and stays fully private.
- The run a question names is now resolved properly: "wie war mein Lauf am
  Sonntag?" or "vom 06.09.?" targets that day's session (in the athlete's
  timezone) rather than the most recent one. Weekday and date forms
  (`DD.MM.`, `DD.MM.YYYY`, `YYYY-MM-DD`, compound nouns like `Sonntagslauf`)
  are recognised.

## 1.1.0

- **Security:** Home Assistant ingress is now verified instead of assumed.
  The add-on used to run with the session guard switched off entirely
  (`DEV_BYPASS_AUTH=true`) while the ingress proxy listened on
  `0.0.0.0:3000` in the shared hassio bridge network, so any other add-on
  could read the full health history and overwrite the Garmin tokens
  without a credential. The proxy now refuses peers other than the
  Supervisor and stamps a per-boot token on what it forwards; the app grants
  its single-user session only to requests carrying that token.
  `node scripts/test-ingress-proxy.js` checks the gate.
- **Security:** each process only receives the secrets it uses. The Garmin
  and Strava credentials are no longer in the environment of the Next.js
  server, and the internet-facing proxy now runs without any secret at all —
  previously every one of them, including the Garmin plaintext password,
  was exported process-wide and inherited by both.
- Added a fitness age: VO2max expressed as an age against the HUNT3
  reference cohort (Loe et al., PLoS One 2013), on the Fitness page and as
  `sensor.pacer_fitness_age`.
- Added a target bedtime and wake window, anchored on the chronotype where
  one is computable, as `sensor.pacer_bedtime_target` /
  `sensor.pacer_wake_window` plus a wind-down reminder blueprint.
- Added the Energiekonto page: the intraday Body Battery curve with every
  charge and drain attributed to sleep, an activity, or a part of the day.
  The intraday series comes from the Garmin stress payload the sync already
  fetched, so it costs no extra API call.
- Fixed the sleep page reading a field the engine does not return, which
  left "tonight's recommendation" blank and silently fell back to a
  hard-coded 8 h in the sleep-debt chart.
- Added NOTICE and per-file copyright for the files written in this fork.
- Removed the internal review reports from docs/.

## 1.0.0

First release under the name Pacer. Versioning restarts here; releases
before this point belong to the upstream projects listed in the README.

- Renamed the add-on to Pacer (slug `pacer`). Home Assistant treats this as
  a new add-on: fresh database, new `sensor.pacer_*` entity IDs.
- Added a native OpenRouter AI backend that calls the chat-completions API
  directly, bypassing the Home Assistant Conversation layer. The previous
  path relied on agent auto-discovery that could not see every conversation
  integration and silently fell back to the built-in Assist intent matcher.
- The image now builds entirely from vendored source in `pacer/app/` instead
  of cloning the application from GitHub at build time.
- Dropped `image:` from the manifest so Home Assistant builds locally.
- Removed boot-time migrations for data layouts this version never had, and
  a third, unused AI-backend abstraction.
- Removed the test suites except the engine unit tests, along with the CI
  automation and agent scaffolding that came with the upstream repositories.
