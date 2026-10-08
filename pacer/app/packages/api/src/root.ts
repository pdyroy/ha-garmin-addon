import { activityRouter } from "./router/activity";
import { advancedMetricsRouter } from "./router/advanced-metrics";
import { analyticsRouter } from "./router/analytics";
import { chatRouter } from "./router/chat";
import { coachRouter } from "./router/coach";
import { dataQualityRouter } from "./router/data-quality";
import { garminRouter } from "./router/garmin";
import { hrvRouter } from "./router/hrv";
import { interventionRouter } from "./router/intervention";
import { journalRouter } from "./router/journal";
import { proactiveRouter } from "./router/proactive";
import { profileRouter } from "./router/profile";
import { readinessRouter } from "./router/readiness";
import { referenceRouter } from "./router/reference";
import { sessionReportRouter } from "./router/session-report";
import { sleepRouter } from "./router/sleep";
import { strengthRouter } from "./router/strength";
import { trendsRouter } from "./router/trends";
import { vitalsRouter } from "./router/vitals";
import { workoutRouter } from "./router/workout";
import { zonesRouter } from "./router/zones";
import { createTRPCRouter } from "./trpc";

export const appRouter = createTRPCRouter({
  activity: activityRouter,
  advancedMetrics: advancedMetricsRouter,
  analytics: analyticsRouter,
  chat: chatRouter,
  coach: coachRouter,
  dataQuality: dataQualityRouter,
  garmin: garminRouter,
  hrv: hrvRouter,
  intervention: interventionRouter,
  journal: journalRouter,
  proactive: proactiveRouter,
  profile: profileRouter,
  readiness: readinessRouter,
  reference: referenceRouter,
  sessionReport: sessionReportRouter,
  sleep: sleepRouter,
  strength: strengthRouter,
  workout: workoutRouter,
  trends: trendsRouter,
  vitals: vitalsRouter,
  zones: zonesRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
