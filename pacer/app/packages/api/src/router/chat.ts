import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import { desc, eq } from "@acme/db";
import { ChatMessage } from "@acme/db/schema";

import type { AgentType } from "../lib/agent-prompts";
import type { ChatMessage as AiChatMessage } from "../lib/backends";
import { getAgentPrompt } from "../lib/agent-prompts";
import { chat as aiChat, isBackendConfigured } from "../lib/backends";
import { buildDataContext } from "../lib/data-context";
import { humanizeActivityName } from "../lib/humanize";
import { renumberOrderedLists } from "../lib/llm-post";
import { evaluateResponseQuality, qualityBadge } from "../lib/quality-gate";
import { protectedProcedure } from "../trpc";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const AGENT_LABELS: Record<AgentType, string> = {
  "sport-scientist": "Sport Scientist",
  psychologist: "Sport Psychologist",
  nutritionist: "Nutritionist",
  recovery: "Recovery Specialist",
};

// One AI request at a time: a second message while the first is still being
// answered gets a "busy" reply instead of a parallel 200s request.
let aiInFlight = false;

// 45s was not enough for a reasoning model: the chain of thought alone can
// run well past it on a full coaching prompt, and the request was aborted
// before any answer text existed. Measured on a pinned EU provider the same
// prompt ranged from 53s to 93s across runs, so leave roughly double the
// observed worst case.
const AI_TIMEOUT_MS = 200_000;
const ACTIVITY_NAME_SLUG_PATTERN =
  /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g;

/**
 * What the athlete sees when no LLM answered: why, and the data the coach
 * would have used, so the turn is still worth something.
 */
function fallbackResponse(
  reason: "unconfigured" | "failed",
  dataContext: string,
): string {
  const lead =
    reason === "unconfigured"
      ? "ℹ️ Kein KI-Backend eingerichtet — trage `ai_backend`, `ai_api_key` und `ai_model` in den Add-on-Optionen ein. Bis dahin hier deine aktuellen Daten:"
      : "⚠️ Der KI-Dienst ist gerade nicht erreichbar. Versuch es gleich noch einmal — bis dahin deine aktuellen Daten:";
  return `${lead}\n\n${dataContext}`;
}

/**
 * Footers appended to stored answers (quality badge, and the per-message
 * disclaimer older versions added). Stripped before an answer is fed back to
 * the model as history, so the model neither pays for nor imitates them.
 */
const FOOTER_MARKERS = ["\n\n> ⚠️", "\n\n---\n*⚠️ Disclaimer"];

export function stripAnswerFooter(content: string): string {
  const cut = Math.min(
    ...FOOTER_MARKERS.map((m) => content.indexOf(m)).filter((i) => i >= 0),
  );
  return Number.isFinite(cut) ? content.slice(0, cut) : content;
}

function humanizeActivityNamesInText(text: string): string {
  return text.replace(ACTIVITY_NAME_SLUG_PATTERN, (token) =>
    humanizeActivityName(token),
  );
}

export function normalizeAssistantMessageContent(content: string): string {
  return renumberOrderedLists(humanizeActivityNamesInText(content));
}

function mapChatMessage<T extends { role: string; content: string }>(
  message: T,
): T {
  if (message.role !== "assistant") return message;
  return {
    ...message,
    content: normalizeAssistantMessageContent(message.content),
  };
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export const chatRouter = {
  getHistory: protectedProcedure
    .input(z.object({ limit: z.number().min(1).max(200).default(50) }))
    .query(async ({ ctx, input }) => {
      const messages = await ctx.db.query.ChatMessage.findMany({
        where: eq(ChatMessage.userId, ctx.session.user.id),
        orderBy: desc(ChatMessage.createdAt),
        limit: input.limit,
      });
      return messages.reverse().map(mapChatMessage);
    }),

  sendMessage: protectedProcedure
    .input(
      z.object({
        content: z.string().min(1).max(2000),
        agent: z
          .enum(["sport-scientist", "psychologist", "nutritionist", "recovery"])
          .default("sport-scientist"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      if (aiInFlight) {
        return {
          id: "busy",
          userId,
          role: "assistant" as const,
          content:
            "⏳ Ich beantworte noch deine vorige Frage — einen Moment bitte.",
          context: { agent: input.agent },
          createdAt: new Date(),
        };
      }

      aiInFlight = true;

      try {
        // 1. Save user message
        await ctx.db.insert(ChatMessage).values({
          userId,
          role: "user",
          content: input.content,
          context: { agent: input.agent },
        });

        // 2. Build data context from real Garmin data — pass the user's
        //    message so the context builder can widen its activity window
        //    when the user asks aggregate / historical questions
        //    ("this year", "all my runs", "summary", etc.). A failing query
        //    (e.g. against a schema the running image does not expect) must
        //    not take the whole message down — degrade to an honest short
        //    context so the coach still answers.
        let dataContext: string;
        try {
          dataContext = await buildDataContext(ctx.db, userId, {
            message: input.content,
          });
        } catch (err) {
          console.error(
            "[Chat] Failed to build data context; answering without data:",
            err instanceof Error ? err.message : err,
          );
          dataContext =
            "## Athlete Data\nNone of the athlete data is currently available. Say so honestly and avoid inventing any numbers.";
        }

        const systemPrompt = getAgentPrompt(input.agent);

        // Last five turns, oldest first after the reverse below.
        const history = await ctx.db.query.ChatMessage.findMany({
          where: eq(ChatMessage.userId, userId),
          orderBy: desc(ChatMessage.createdAt),
          limit: 5,
        });

        // `history` already includes the just-saved user message.
        const chatMessages: AiChatMessage[] = [
          {
            role: "system",
            content: `${systemPrompt}\n\n## Current Athlete Data\n${dataContext}`,
          },
          ...history.reverse().map((m) => ({
            role: m.role as "user" | "assistant",
            content: stripAnswerFooter(m.content),
          })),
        ];

        console.log(
          `[Chat] Prompt: ${systemPrompt.length + dataContext.length} chars system, ${history.length} history messages`,
        );

        // The prompt carries the athlete's health context — medications,
        // diagnoses, injuries — so no secondary backend is ever quietly
        // substituted; on failure we degrade to the data summary rather than
        // send health data to an endpoint the user did not choose.
        let responseContent: string;
        let answered = false;
        if (!isBackendConfigured()) {
          responseContent = fallbackResponse("unconfigured", dataContext);
        } else {
          try {
            responseContent = normalizeAssistantMessageContent(
              await aiChat(chatMessages, {
                temperature: 0.7,
                timeoutMs: AI_TIMEOUT_MS,
              }),
            );
            answered = true;
          } catch (e) {
            console.error(
              `[Chat] AI backend failed:`,
              e instanceof Error ? e.message : e,
            );
            responseContent = fallbackResponse("failed", dataContext);
          }
        }

        // Quality gate: cross-check the model's numeric claims against the
        // context it was given and append an honest caution when figures are
        // not backed by synced data. Default-on; COACH_QUALITY_GATE_ENABLED=false
        // disables it.
        if (answered && process.env.COACH_QUALITY_GATE_ENABLED !== "false") {
          try {
            const quality = evaluateResponseQuality(
              responseContent,
              dataContext,
            );
            if (quality.confidence !== "high") {
              console.log(
                `[Chat] Quality gate: ${quality.confidence} confidence, ` +
                  `${quality.unsupportedClaims.length}/${quality.claims.length} claims unsupported`,
              );
              responseContent += qualityBadge(quality);
            }
          } catch (qErr) {
            console.error(
              `[Chat] Quality gate error:`,
              qErr instanceof Error ? qErr.message : qErr,
            );
          }
        }

        const agentLabel = AGENT_LABELS[input.agent];
        const [assistantMsg] = await ctx.db
          .insert(ChatMessage)
          .values({
            userId,
            role: "assistant",
            content: responseContent,
            context: { agent: input.agent, agentLabel },
          })
          .returning();

        return { ...assistantMsg!, agent: input.agent };
      } finally {
        aiInFlight = false;
      }
    }),

  clearHistory: protectedProcedure.mutation(async ({ ctx }) => {
    await ctx.db
      .delete(ChatMessage)
      .where(eq(ChatMessage.userId, ctx.session.user.id));
    return { success: true };
  }),
} satisfies TRPCRouterRecord;
