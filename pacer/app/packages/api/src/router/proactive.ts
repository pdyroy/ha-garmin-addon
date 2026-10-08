import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import { and, desc, eq, gte, max, sql } from "@acme/db";
import {
  Activity,
  AdvancedMetric,
  AiInsight,
  AthleteBaseline,
  DailyMetric,
  Intervention,
  ReadinessScore,
} from "@acme/db/schema";

import {
  checkAcwrRisk,
  checkHrvDeviation,
  checkInterventionPattern,
  checkTsbOverreaching,
  isHrvSuppressed,
} from "../lib/insight-rules";
import { localIsoDay } from "../lib/timezone";
import { protectedProcedure } from "../trpc";

/** Compute mean of non-null numbers. Returns null if empty. */
/** German decimal comma. */
function de(n: number, digits: number): string {
  return n.toFixed(digits).replace(".", ",");
}

function mean(values: (number | null | undefined)[]): number | null {
  const nums = values.filter((v): v is number => v != null);
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export const proactiveRouter = {
  generateInsights: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const today = localIsoDay();
    const insights: (typeof AiInsight.$inferInsert)[] = [];

    // Parallel data fetch
    const [
      metrics14,
      latestAdvanced,
      baselines,
      recentInterventions,
      latestReadiness,
    ] = await Promise.all([
      ctx.db.query.DailyMetric.findMany({
        where: and(
          eq(DailyMetric.userId, userId),
          gte(DailyMetric.date, localIsoDay(14)),
        ),
        orderBy: desc(DailyMetric.date),
        limit: 14,
      }),
      ctx.db.query.AdvancedMetric.findFirst({
        where: eq(AdvancedMetric.userId, userId),
        orderBy: desc(AdvancedMetric.date),
      }),
      ctx.db.query.AthleteBaseline.findMany({
        where: eq(AthleteBaseline.userId, userId),
      }),
      ctx.db.query.Intervention.findMany({
        where: and(
          eq(Intervention.userId, userId),
          gte(Intervention.date, localIsoDay(30)),
        ),
        orderBy: desc(Intervention.date),
        limit: 10,
      }),
      ctx.db.query.ReadinessScore.findFirst({
        where: and(
          eq(ReadinessScore.userId, userId),
          eq(ReadinessScore.date, today),
        ),
      }),
    ]);

    const today_metric = metrics14[0];
    const hrvBaseline = baselines.find((b) => b.metricName === "hrv");

    // ── Rule 1: ACWR Injury Risk ──
    if (latestAdvanced?.acwr != null) {
      const acwr = latestAdvanced.acwr;
      const acwrResult = checkAcwrRisk(acwr);
      if (acwrResult.triggered && acwrResult.severity === "HIGH") {
        insights.push({
          userId,
          date: today,
          insightType: "injury_risk",
          severity: "critical",
          title: `Hohes Verletzungsrisiko — ACWR ${de(acwr, 2)}`,
          body: `Dein Verhältnis aus akuter zu chronischer Last (ACWR) liegt bei ${de(acwr, 2)} und damit über der Schwelle von 1,5, ab der das Verletzungsrisiko deutlich steigt (Hulin et al. 2016). Die letzte Belastung liegt weit über deiner Grundlage. Vor der nächsten harten Einheit 2–3 Tage mit weniger Umfang einplanen.`,
          metrics: {
            acwr,
            ctl: latestAdvanced.ctl ?? 0,
            atl: latestAdvanced.atl ?? 0,
          },
          confidence: acwrResult.confidence,
          actionSuggestion:
            "Die Last für 2–3 Tage um 30–40 % senken. Schlaf und Ernährung haben Vorrang.",
          generatedBy: "rules",
        });
      } else if (acwrResult.triggered && acwrResult.severity === "MEDIUM") {
        insights.push({
          userId,
          date: today,
          insightType: "injury_risk",
          severity: "warn",
          title: `Erhöhter ACWR — ${de(acwr, 2)}`,
          body: `Ein ACWR von ${de(acwr, 2)} liegt im Vorsichtsbereich (1,3–1,5): Die akute Last wächst schneller als deine Grundlage. Genau beobachten und keine harten Einheiten direkt hintereinander.`,
          metrics: { acwr },
          confidence: acwrResult.confidence,
          actionSuggestion:
            "Die nächsten zwei Einheiten moderat halten und die HRV täglich prüfen.",
          generatedBy: "rules",
        });
      } else if (acwr < 0.8 && (latestAdvanced.ctl ?? 0) > 20) {
        // Cross-check HRV before recommending load increase
        const hrvLow = isHrvSuppressed(
          today_metric?.hrv,
          hrvBaseline?.baselineValue,
          hrvBaseline?.baselineSD,
        );

        if (hrvLow) {
          // HRV is below baseline — modify insight to acknowledge recovery state
          insights.push({
            userId,
            date: today,
            insightType: "positive_trend",
            severity: "info",
            title: `Last unter der Grundlage — aber erst erholen`,
            body: `Ein ACWR von ${de(acwr, 2)} ließe mehr Umfang zu, die heutige HRV zeigt aber unvollständige Erholung. Erst steigern, wenn die HRV wieder im Normalbereich ist.`,
            metrics: {
              acwr,
              ctl: latestAdvanced.ctl ?? 0,
              hrv: today_metric?.hrv ?? 0,
              hrvBaseline: hrvBaseline?.baselineValue ?? 0,
            },
            confidence: 0.65,
            actionSuggestion:
              "Heute Erholung vorziehen und in 1–2 Tagen neu bewerten.",
            generatedBy: "rules",
          });
        } else {
          insights.push({
            userId,
            date: today,
            insightType: "positive_trend",
            severity: "info",
            title: `Last unter der Grundlage — guter Moment zum Aufbauen`,
            body: `Ein ACWR von ${de(acwr, 2)} heißt: Du trainierst gerade weniger, als deine Grundlage (CTL ${de(latestAdvanced.ctl ?? 0, 1)}) hergibt. Ein gutes Fenster, um den Umfang sicher zu erhöhen.`,
            metrics: { acwr, ctl: latestAdvanced.ctl ?? 0 },
            confidence: 0.7,
            actionSuggestion:
              "Diese Woche eine zusätzliche moderate Einheit einplanen.",
            generatedBy: "rules",
          });
        }
      }
    }

    // ── Rule 2: Form/TSB Overreaching ──
    if (latestAdvanced?.tsb != null) {
      const tsbResult = checkTsbOverreaching(latestAdvanced.tsb);
      if (tsbResult.triggered) {
        insights.push({
          userId,
          date: today,
          insightType: "overreaching",
          severity: "warn",
          title: `Überlastung — Form ${de(latestAdvanced.tsb, 1)}`,
          body: `Eine Form (TSB) von ${de(latestAdvanced.tsb, 1)} liegt unter −20: Die angesammelte Ermüdung übersteigt den Fitnessgewinn. Das ist der Überlastungsbereich, die Leistung sinkt wahrscheinlich.`,
          metrics: {
            tsb: latestAdvanced.tsb,
            ctl: latestAdvanced.ctl ?? 0,
            atl: latestAdvanced.atl ?? 0,
          },
          confidence: tsbResult.confidence,
          actionSuggestion:
            "Einen Erholungsblock von 3–5 Tagen einplanen, Intensität und Umfang deutlich senken.",
          generatedBy: "rules",
        });
      }
    }

    // ── Rule 3: HRV Baseline Deviation ──
    if (hrvBaseline && today_metric?.hrv != null) {
      const sd = hrvBaseline.baselineSD ?? 0;
      const hrvResult = checkHrvDeviation(
        today_metric.hrv,
        hrvBaseline.baselineValue,
        sd,
      );
      const zScore = hrvBaseline.zScoreLatest ?? 0;
      if (hrvResult.triggered || zScore < -1.5) {
        insights.push({
          userId,
          date: today,
          insightType: "recovery_needed",
          severity: "warn",
          title: `HRV deutlich unter dem Normalwert`,
          body: `Deine heutige HRV von ${today_metric.hrv.toFixed(0)} ms liegt ${de(Math.abs(zScore), 1)} Standardabweichungen unter deinem 90-Tage-Normalwert von ${hrvBaseline.baselineValue.toFixed(0)} ms — ein Zeichen für unvollständige Erholung oder angesammelten Stress.`,
          metrics: {
            hrv: today_metric.hrv,
            baseline: hrvBaseline.baselineValue,
            zScore,
          },
          confidence: 0.8,
          actionSuggestion:
            "Heute Regenerationstraining. Schlaf, Stress und Ernährung prüfen.",
          generatedBy: "rules",
        });
      }
    }

    // ── Rule 4: Sleep Debt ──
    const recentSleepDebt = metrics14
      .slice(0, 3)
      .filter((m) => (m.sleepDebtMinutes ?? 0) > 60);
    if (recentSleepDebt.length >= 2) {
      const maxDebt = Math.max(
        ...recentSleepDebt.map((m) => m.sleepDebtMinutes ?? 0),
      );
      insights.push({
        userId,
        date: today,
        insightType: "sleep_debt",
        severity: "warn",
        title: `Anhaltendes Schlafdefizit — ${Math.floor(maxDebt / 60)} h ${maxDebt % 60} min`,
        body: `In den letzten drei Tagen hat sich ein Schlafdefizit aufgebaut. Chronisch zu wenig Schlaf bremst Glykogenauffüllung, Wachstumshormon-Ausschüttung und kognitive Leistung — auch wenn du dich nicht müde fühlst (Halson 2014).`,
        metrics: { sleepDebtMinutes: maxDebt },
        confidence: 0.85,
        actionSuggestion:
          "Heute Nacht 8–9 Stunden einplanen und erst nach ausreichend Schlaf wieder hart trainieren.",
        generatedBy: "rules",
      });
    }

    // ── Rule 5: Ramp Rate Spike ──
    if (
      latestAdvanced?.rampRate != null &&
      Math.abs(latestAdvanced.rampRate) > 10
    ) {
      insights.push({
        userId,
        date: today,
        insightType: "load_spike",
        severity: "warn",
        title: `Steiler Lastaufbau — ${de(latestAdvanced.rampRate, 1)} CTL-Punkte/Woche`,
        body: `Deine Fitness (CTL) ändert sich um ${de(latestAdvanced.rampRate, 1)} Punkte pro Woche — mehr als 10. Ein so schneller Lastaufbau erhöht das Verletzungsrisiko unabhängig vom ACWR (Richtwert nach Coggan: 5–8 Punkte pro Woche).`,
        metrics: { rampRate: latestAdvanced.rampRate },
        confidence: 0.75,
        actionSuggestion:
          "Den Aufbau nächste Woche auf 5–8 CTL-Punkte begrenzen.",
        generatedBy: "rules",
      });
    }

    // ── Rule 6: Intervention Effectiveness Pattern ──
    const effectiveInterventions = recentInterventions.filter(
      (i) => (i.effectivenessRating ?? 0) >= 4,
    );
    const interventionTags = effectiveInterventions.map((i) => i.type);
    const patternResult = checkInterventionPattern(interventionTags);
    if (patternResult.triggered || effectiveInterventions.length > 0) {
      const types = [
        ...new Set(effectiveInterventions.map((i) => i.type)),
      ].join(", ");
      insights.push({
        userId,
        date: today,
        insightType: "correlation_found",
        severity: "info",
        title: `Wirksame Erholungsmaßnahmen erkannt`,
        body: `Laut deinen Maßnahmen-Einträgen hat ${types} sehr gut gewirkt (${effectiveInterventions.length} Einträge, im Schnitt ${de(effectiveInterventions.reduce((s, i) => s + (i.effectivenessRating ?? 0), 0) / effectiveInterventions.length, 1)}/5). Wenn Erholung gefragt ist, diese zuerst einsetzen.`,
        metrics: {
          count: effectiveInterventions.length,
          patternTag: patternResult.tag ?? "",
        },
        confidence: 0.7,
        actionSuggestion: `${effectiveInterventions[0]?.type ?? "Deine bestbewerteten Maßnahmen"} vorbeugend einsetzen, nicht erst bei Bedarf.`,
        generatedBy: "rules",
      });
    }

    // ── Rule 7: Vitals — SpO2 Deviation ──
    const spo2Values = metrics14
      .map((m) => m.spo2)
      .filter((v): v is number => v != null);
    if (spo2Values.length >= 3) {
      const latest = spo2Values[0]!;
      const baseline = mean(spo2Values.slice(1));
      if (baseline != null) {
        if (latest < 92) {
          insights.push({
            userId,
            date: today,
            insightType: "spo2_alert",
            severity: "critical",
            title: `SpO2 kritisch niedrig — ${latest} %`,
            body: `Deine Sauerstoffsättigung von ${latest} % liegt heute unter der klinischen Warnschwelle (92 %). Normalwert: ${de(baseline, 1)} %. Hält das an, ärztlichen Rat einholen.`,
            metrics: { spo2: latest, baseline },
            confidence: 0.9,
            actionSuggestion:
              "SpO2 genau beobachten, kein intensives Training. Bei Symptomen ärztlich abklären.",
            generatedBy: "rules",
          });
        } else if (latest < 95 && latest < baseline - 1.5) {
          insights.push({
            userId,
            date: today,
            insightType: "spo2_alert",
            severity: "warn",
            title: `SpO2 unter dem Normalwert — ${latest} %`,
            body: `Eine Sauerstoffsättigung von ${latest} % liegt unter deinem 14-Tage-Schnitt von ${de(baseline, 1)} %. Das kann auf einen beginnenden Infekt, Höhe oder Erholungsstress hindeuten.`,
            metrics: { spo2: latest, baseline },
            confidence: 0.75,
            actionSuggestion: "Heute locker und auf Atemwegssymptome achten.",
            generatedBy: "rules",
          });
        }
      }
    }

    // ── Rule 8: Vitals — Respiration Rate Deviation ──
    const rrValues = metrics14
      .map((m) => m.respirationRate)
      .filter((v): v is number => v != null);
    if (rrValues.length >= 3) {
      const latest = rrValues[0]!;
      const baseline = mean(rrValues.slice(1));
      if (baseline != null && latest > baseline + 2) {
        insights.push({
          userId,
          date: today,
          insightType: "rr_alert",
          severity: latest > baseline + 4 ? "warn" : "info",
          title: `Erhöhte Atemfrequenz — ${de(latest, 1)}/min`,
          body: `Deine Atemfrequenz von ${de(latest, 1)} Atemzügen pro Minute liegt über deinem Normalwert von ${de(baseline, 1)}. Das geht oft einem Infekt voraus oder zeigt unvollständige Erholung (Buchheit 2014).`,
          metrics: { rr: latest, baseline },
          confidence: 0.7,
          actionSuggestion:
            "Auf Krankheitszeichen achten und bei Abgeschlagenheit die Erholung vorziehen.",
          generatedBy: "rules",
        });
      }
    }

    // ── Always-fire: Daily Status Snapshot ──
    // Ensures the user always gets at least one insight on refresh
    {
      const parts: string[] = [];
      const metricsObj: Record<string, number | string> = {};

      if (latestReadiness) {
        parts.push(`Readiness ${latestReadiness.score}/100`);
        metricsObj.readiness = latestReadiness.score;
        metricsObj.zone = latestReadiness.zone;
      }

      if (latestAdvanced?.acwr != null) {
        const acwr = latestAdvanced.acwr;
        const label =
          acwr > 1.3
            ? "Vorsicht"
            : acwr >= 0.8
              ? "im Rahmen"
              : "unter der Grundlage";
        parts.push(`ACWR ${de(acwr, 2)} (${label})`);
        metricsObj.acwr = acwr;
      }

      if (latestAdvanced?.tsb != null) {
        const tsb = latestAdvanced.tsb;
        const label =
          tsb < -20 ? "ermüdet" : tsb > 15 ? "frisch" : "ausgeglichen";
        parts.push(`Form ${de(tsb, 1)} (${label})`);
        metricsObj.tsb = tsb;
      }

      if (today_metric?.totalSleepMinutes != null) {
        const hours = (today_metric.totalSleepMinutes / 60).toFixed(1);
        parts.push(`Schlaf ${hours.replace(".", ",")} h`);
        metricsObj.sleepHours = Number(hours);
      }

      if (today_metric?.hrv != null) {
        parts.push(`HRV ${today_metric.hrv.toFixed(0)} ms`);
        metricsObj.hrv = today_metric.hrv;
      }

      if (spo2Values.length > 0) {
        parts.push(`SpO2 ${spo2Values[0]} %`);
        metricsObj.spo2 = spo2Values[0]!;
      }

      // Determine overall tone. If today's readiness hasn't been
      // computed yet, do NOT synthesize a fake score/zone — derive the
      // tone purely from the warning/critical counts (flagged concerns
      // from other rules above) and surface a transparent "Readiness
      // pending" hint so users don't see an invented 50/100 number.
      const criticalCount = insights.filter(
        (i) => i.severity === "critical",
      ).length;
      const warningCount = insights.filter(
        (i) => i.severity === "warn" || i.severity === "critical",
      ).length;

      let statusWord: string;
      let titleScoreSuffix: string;
      let nextSessionSuggestion: string;
      if (latestReadiness) {
        const score = latestReadiness.score;
        const zone = latestReadiness.zone;
        statusWord = score >= 70 ? "gut" : score >= 40 ? "mittel" : "niedrig";
        titleScoreSuffix = ` (${score}/100)`;
        nextSessionSuggestion =
          // prime is the higher zone and was missing here, so the best
          // days got the weaker advice.
          zone === "prime" || zone === "high"
            ? "Ein guter Tag für eine Qualitätseinheit oder einen Wettkampf."
            : "Wie geplant trainieren und auf dein Gefühl achten.";
      } else {
        // No readiness row for today yet — keep tone neutral but never
        // mask a critical condition. Always carry "Readiness pending"
        // in the title so users know the score will appear later.
        statusWord =
          warningCount > 0 ? "prüfen · Readiness folgt" : "Readiness folgt";
        titleScoreSuffix = "";
        nextSessionSuggestion =
          "Die Readiness erscheint, sobald die heutigen Werte berechnet sind. Bis dahin wie geplant trainieren.";
      }

      let summary: string;
      if (parts.length === 0) {
        summary = "Keine aktuellen Werte. Prüfe, ob der Garmin-Sync läuft.";
      } else if (warningCount > 0) {
        summary = `${parts.join(" · ")}. ${warningCount} ${warningCount > 1 ? "Hinweise" : "Hinweis"} oben — Trainingsplan prüfen und anpassen.`;
      } else {
        summary = `${parts.join(" · ")}. Alle Werte im Normalbereich — du bist auf Kurs.`;
      }

      insights.push({
        userId,
        date: today,
        insightType: "daily_summary",
        severity: "info",
        title: `Tagesstatus: ${statusWord}${titleScoreSuffix}`,
        body: summary,
        metrics: metricsObj,
        confidence: 0.9,
        actionSuggestion:
          warningCount > 0
            ? "Die markierten Punkte vor der nächsten harten Einheit klären."
            : nextSessionSuggestion,
        generatedBy: "rules",
      });
    }

    // ── Persist insights (upsert same-day same-type to refresh content) ──
    const saved = [];
    for (const insight of insights) {
      const [row] = await ctx.db
        .insert(AiInsight)
        .values(insight)
        .onConflictDoUpdate({
          target: [AiInsight.userId, AiInsight.date, AiInsight.insightType],
          set: {
            severity: sql`excluded.severity`,
            title: sql`excluded.title`,
            body: sql`excluded.body`,
            metrics: sql`excluded.metrics`,
            confidence: sql`excluded.confidence`,
            actionSuggestion: sql`excluded.action_suggestion`,
            isRead: sql`false`,
            updatedAt: sql`now()`,
          },
        })
        .returning();
      if (row) saved.push(row);
    }

    return { generated: insights.length, saved: saved.length, insights: saved };
  }),

  listInsights: protectedProcedure
    .input(
      z
        .object({
          /**
           * How many days back to include. Default is 1 (today only) so the
           * card refreshes in place after each `generateInsights` rather than
           * accumulating stale insights from previous days.
           */
          days: z.number().min(1).max(30).default(1),
          /**
           * When true, hide insights the user has already dismissed.
           */
          unreadOnly: z.boolean().default(true),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const days = input?.days ?? 1;
      const unreadOnly = input?.unreadOnly ?? true;
      const conditions = [
        eq(AiInsight.userId, userId),
        gte(AiInsight.date, localIsoDay(days)),
      ];
      if (unreadOnly) {
        conditions.push(eq(AiInsight.isRead, false));
      }
      const [rows, latestActivity] = await Promise.all([
        ctx.db.query.AiInsight.findMany({
          where: and(...conditions),
          orderBy: desc(AiInsight.createdAt),
          limit: 20,
        }),
        ctx.db
          .select({ latest: max(Activity.startedAt) })
          .from(Activity)
          .where(eq(Activity.userId, userId)),
      ]);

      // Suppress load-derived insights when a newer activity has landed
      // since they were generated. ACWR / TSB / ramp-rate snapshots go
      // stale the moment a new workout syncs, so a "Training Spike"
      // card showing ACWR 1.27 after the live load has drifted to 1.24
      // disagrees with the rule-based card on the same page (issue
      // #129). Sleep / HRV / readiness insights are independent of
      // activity sync and pass through unchanged.
      const latestActivityAt = latestActivity[0]?.latest ?? null;
      if (!latestActivityAt) return rows;

      const LOAD_DERIVED = new Set([
        "injury_risk",
        "load_spike",
        "overreaching",
        "peaking",
      ]);
      return rows.filter((r) => {
        if (!LOAD_DERIVED.has(r.insightType)) return true;
        return r.createdAt >= latestActivityAt;
      });
    }),

  markRead: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [updated] = await ctx.db
        .update(AiInsight)
        .set({ isRead: true })
        .where(
          and(
            eq(AiInsight.id, input.id),
            eq(AiInsight.userId, ctx.session.user.id),
          ),
        )
        .returning();
      return updated;
    }),
} satisfies TRPCRouterRecord;
