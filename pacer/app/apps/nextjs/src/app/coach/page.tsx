"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SendHorizontal, Trash2, X } from "lucide-react";

import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";

import { Glyph } from "~/components/glyph";
import { PageShell } from "~/components/page-shell";
import { formatTimeInTz, useUserTimezone } from "~/lib/format-date";
import { useTRPC } from "~/trpc/react";

// ---------------------------------------------------------------------------
// Agent configuration
// ---------------------------------------------------------------------------

type AgentType =
  | "sport-scientist"
  | "psychologist"
  | "nutritionist"
  | "recovery";

interface AgentConfig {
  id: AgentType;
  label: string;
  shortLabel: string; // abbreviated label for mobile tab strip
  icon: string;
  welcome: string;
  quickActions: readonly { label: string; message: string }[];
}

const AGENTS: AgentConfig[] = [
  {
    id: "sport-scientist",
    label: "Sportwissenschaftler",
    shortLabel: "Wissenschaft",
    icon: "🏋️",
    welcome:
      "Ich bin dein Sportwissenschaftler. Ich analysiere deine Training Load, Zonenverteilung, ACWR und VO2max-Trends, um deine Leistung zu optimieren. Frag mich einfach alles zu deinem Training.",
    quickActions: [
      {
        label: "Trainiere ich zu viel?",
        message:
          "Trainiere ich zu viel? Analysiere meinen ACWR und meine Training Load.",
      },
      {
        label: "Zonenverteilung",
        message:
          "Analysiere meine Herzfrequenz-Zonenverteilung der letzten 30 Tage.",
      },
      {
        label: "Vorbereitung auf 10 km",
        message:
          "Wie sollte ich mich basierend auf meiner aktuellen Fitness auf ein 10-km-Rennen vorbereiten?",
      },
      {
        label: "Trainingstipp",
        message:
          "Wie sollte mein Training heute basierend auf meiner Readiness aussehen?",
      },
    ],
  },
  {
    id: "psychologist",
    label: "Psychologe",
    shortLabel: "Psyche",
    icon: "🧠",
    welcome:
      "Ich bin dein Sportpsychologe. Ich helfe dir bei Motivation, mentaler Widerstandsfähigkeit und Leistungspsychologie. Lass uns an der mentalen Seite deines Trainings arbeiten.",
    quickActions: [
      {
        label: "Motivation verloren",
        message:
          "Ich verliere die Motivation zu trainieren. Kannst du mir helfen?",
      },
      {
        label: "Wettkampftag-Vorbereitung",
        message: "Hilf mir bei der mentalen Vorbereitung auf den Wettkampftag.",
      },
      {
        label: "Dranbleiben",
        message: "Wie kann ich mein Training konsequenter durchziehen?",
      },
      {
        label: "Mit Druck umgehen",
        message: "Wie gehe ich mit Leistungsdruck und Nervosität um?",
      },
    ],
  },
  {
    id: "nutritionist",
    label: "Ernährungsberater",
    shortLabel: "Ernährung",
    icon: "🥗",
    welcome:
      "Ich bin dein Sporternährungsberater. Ich helfe dir bei Ernährungsstrategien, Regenerationsernährung und Flüssigkeitszufuhr passend zu deiner Trainingsbelastung.",
    quickActions: [
      {
        label: "Vor dem Training essen",
        message: "Was sollte ich vor meinem Training essen?",
      },
      {
        label: "Regenerationsmahlzeiten",
        message:
          "Was sind die besten Mahlzeiten zur Regeneration nach einer harten Einheit?",
      },
      {
        label: "Kalorienbedarf",
        message:
          "Wie hoch ist mein Kalorien- und Makronährstoffbedarf basierend auf meiner aktuellen Training Load?",
      },
      {
        label: "Trinkplan",
        message: "Hilf mir mit einer Trinkstrategie für mein Training.",
      },
    ],
  },
  {
    id: "recovery",
    label: "Erholungscoach",
    shortLabel: "Erholung",
    icon: "💤",
    welcome:
      "Ich bin dein Erholungscoach. Ich analysiere Schlaf, HRV, Stress und Body Battery, damit du gesund und verletzungsfrei bleibst.",
    quickActions: [
      {
        label: "Genug Schlaf?",
        message: "Bekomme ich genug Schlaf? Analysiere meine Schlaftrends.",
      },
      {
        label: "Deload-Woche?",
        message:
          "Sollte ich basierend auf meinen aktuellen Daten eine Deload-Woche einlegen?",
      },
      {
        label: "Verletzungsrisiko",
        message:
          "Wie hoch ist mein aktuelles Verletzungsrisiko basierend auf Training Load und Erholung?",
      },
      {
        label: "Erholungstipps",
        message: "Gib mir konkrete Erholungsmaßnahmen für heute.",
      },
    ],
  },
] as const;

function getAgentConfig(id: unknown): AgentConfig {
  return AGENTS.find((a) => a.id === id) ?? AGENTS[0]!;
}

// ---------------------------------------------------------------------------
// Markdown renderer (simple: bold, lists, headers)
// ---------------------------------------------------------------------------

function renderMarkdown(text: string) {
  const lines = text.split("\n");
  return lines.map((line, li) => {
    // Strip leading whitespace before matching block-level markers. LLMs
    // sometimes indent bullets/headers under a parent list which previously
    // caused the prefix (`*`, `-`, `### `) to render literally (#153).
    const trimmed = line.replace(/^\s+/, "");

    // Horizontal rule (e.g. "---" / "***" / "___"). Render as a divider
    // instead of leaking the literal text into the response body.
    if (/^[-*_]{3,}\s*$/.test(trimmed))
      return (
        <hr
          key={li}
          className="border-border/60 my-2 border-0 border-t"
          aria-hidden="true"
        />
      );

    // Headers
    if (trimmed.startsWith("### "))
      return (
        <h4 key={li} className="text-foreground mt-3 mb-1 text-sm font-bold">
          {renderInline(trimmed.slice(4))}
        </h4>
      );
    if (trimmed.startsWith("## "))
      return (
        <h3 key={li} className="text-foreground mt-3 mb-1 text-sm font-bold">
          {renderInline(trimmed.slice(3))}
        </h3>
      );

    // Bullet lists
    if (/^[-•*] /.test(trimmed))
      return (
        <li key={li} className="ml-4 list-disc text-sm leading-relaxed">
          {renderInline(trimmed.replace(/^[-•*] /, ""))}
        </li>
      );

    // Numbered lists
    if (/^\d+\. /.test(trimmed))
      return (
        <li key={li} className="ml-4 list-decimal text-sm leading-relaxed">
          {renderInline(trimmed.replace(/^\d+\. /, ""))}
        </li>
      );

    // Empty line spacer
    if (line.trim() === "") return <br key={li} />;

    // Normal paragraph
    return (
      <p key={li} className="text-sm leading-relaxed">
        {renderInline(line)}
      </p>
    );
  });
}

function renderInline(text: string) {
  // Bold **text**, italic _text_ or *text*. LLMs often emit single-asterisk
  // italics which previously rendered as literal asterisks (#153).
  // Order matters: try **bold** first so single-asterisk italic doesn't
  // greedily eat the inner content.
  return text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|_[^_\n]+_)/).map((seg, i) => {
    if (seg.startsWith("**") && seg.endsWith("**"))
      return (
        <strong key={i} className="font-semibold">
          {seg.slice(2, -2)}
        </strong>
      );
    if (
      (seg.startsWith("_") && seg.endsWith("_") && seg.length > 2) ||
      (seg.startsWith("*") && seg.endsWith("*") && seg.length > 2)
    )
      return (
        <em key={i} className="italic">
          {seg.slice(1, -1)}
        </em>
      );
    return <span key={i}>{seg}</span>;
  });
}

// ---------------------------------------------------------------------------
// Chat Bubble
// ---------------------------------------------------------------------------

function ChatBubble({
  role,
  content,
  createdAt,
  agentConfig,
  timezone,
}: {
  role: string;
  content: string;
  createdAt: string | Date;
  agentConfig: AgentConfig;
  timezone: string;
}) {
  const isUser = role === "user";
  const time = formatTimeInTz(createdAt, timezone, {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div
      className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}
    >
      <div className={cn("max-w-[85%] space-y-1")}>
        {!isUser && (
          <span className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
            <Glyph emoji={agentConfig.icon} className="size-3.5" />
            {agentConfig.label}
          </span>
        )}
        <div
          className={cn(
            "rounded-2xl px-4 py-2.5",
            isUser
              ? "bg-primary text-primary-foreground rounded-br-md"
              : "bg-card text-foreground rounded-bl-md border",
          )}
        >
          {isUser ? (
            <p className="text-sm leading-relaxed">{content}</p>
          ) : (
            <div className="space-y-0.5">{renderMarkdown(content)}</div>
          )}
        </div>
        <p
          className={cn(
            "text-muted-foreground text-[11px] tabular-nums",
            isUser ? "text-right" : "text-left",
          )}
        >
          {time}
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Thinking indicator
// ---------------------------------------------------------------------------

/**
 * Typical time to a full coaching answer. A reasoning model on a pinned
 * provider was measured between 34s and 94s, so the ring fills against the
 * lower end of that and then gives up on predicting.
 */
const EXPECTED_ANSWER_SECONDS = 60;

const RING_RADIUS = 20;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * A filling circle while the answer is generated, with the elapsed seconds in
 * the middle. It fills honestly for as long as the wait is predictable and
 * switches to a spinning arc once it is not — a ring parked at 100% while
 * nothing arrives reads as a hung request.
 */
function ThinkingRing({
  seconds,
  accent,
  label,
}: {
  seconds: number;
  accent: string;
  label: string;
}) {
  const determinate = seconds <= EXPECTED_ANSWER_SECONDS;
  const progress = Math.min(seconds / EXPECTED_ANSWER_SECONDS, 1);

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={determinate ? 0 : undefined}
      aria-valuemax={determinate ? 100 : undefined}
      aria-valuenow={determinate ? Math.round(progress * 100) : undefined}
      aria-valuetext={`${seconds} Sekunden`}
      className={cn("relative h-12 w-12 shrink-0", accent)}
    >
      <svg
        viewBox="0 0 48 48"
        className={cn(
          "h-full w-full -rotate-90",
          !determinate && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden="true"
      >
        <circle
          cx="24"
          cy="24"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="3"
          className="stroke-border"
        />
        <circle
          cx="24"
          cy="24"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={
            determinate
              ? RING_CIRCUMFERENCE * (1 - progress)
              : RING_CIRCUMFERENCE * 0.75
          }
          style={
            determinate
              ? { transition: "stroke-dashoffset 1s linear" }
              : undefined
          }
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium tabular-nums">
        {seconds}s
      </span>
    </div>
  );
}

export default function CoachPage() {
  const trpc = useTRPC();
  const timezone = useUserTimezone();
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [activeAgent, setActiveAgent] = useState<AgentType>("sport-scientist");
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const agentConfig = getAgentConfig(activeAgent);

  const history = useQuery(trpc.chat.getHistory.queryOptions({ limit: 50 }));

  const [sendError, setSendError] = useState<string | null>(null);

  const sendMutation = useMutation(
    trpc.chat.sendMessage.mutationOptions({
      onSuccess: () => {
        setSendError(null);
        void queryClient.invalidateQueries({
          queryKey: trpc.chat.getHistory.queryKey(),
        });
      },
      onError: (err) => {
        setSendError(
          err.message ?? "KI-Antwort fehlgeschlagen. Bitte versuch es erneut.",
        );
      },
    }),
  );

  const clearMutation = useMutation(
    trpc.chat.clearHistory.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({
          queryKey: trpc.chat.getHistory.queryKey(),
        });
        setShowClearConfirm(false);
      },
    }),
  );

  const messages = history.data ?? [];

  // A coaching answer takes tens of seconds — a reasoning model on a pinned
  // provider was measured between 34s and 94s. Static dots give no sign that
  // anything is still happening over that long, so count the seconds.
  const [waitedSeconds, setWaitedSeconds] = useState(0);
  useEffect(() => {
    if (!sendMutation.isPending) {
      setWaitedSeconds(0);
      return;
    }
    const started = Date.now();
    const id = setInterval(
      () => setWaitedSeconds(Math.round((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(id);
  }, [sendMutation.isPending]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, sendMutation.isPending]);

  function handleSend(text?: string) {
    const content = (text ?? input).trim();
    if (!content || sendMutation.isPending) return;
    setInput("");
    sendMutation.mutate({ content, agent: activeAgent });
  }

  return (
    <PageShell density="reading" className="pb-0">
      {/* One viewport tall: PageShell's top padding (1.5rem) and, below sm,
          the mobile bar (3.5rem + safe area) are taken off, so the input
          never sits underneath the navigation. */}
      <div className="flex h-[calc(100dvh-1.5rem-3.5rem-env(safe-area-inset-bottom))] flex-col sm:h-[calc(100dvh-1.5rem)]">
        <header className="flex items-start justify-between gap-3 pb-3">
          <div className="min-w-0">
            <h1 className="page-title">Coach</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Fragen zu deinen Garmin-Daten — beantwortet aus dem, was
              synchronisiert ist.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowClearConfirm(true)}
            disabled={messages.length === 0}
            className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-40"
          >
            <Trash2 className="size-3.5" aria-hidden />
            Verlauf löschen
          </button>
        </header>

        <div
          role="radiogroup"
          aria-label="Spezialist"
          className="bg-muted flex [scrollbar-width:none] gap-0.5 overflow-x-auto rounded-lg p-0.5"
        >
          {AGENTS.map((agent) => {
            const active = activeAgent === agent.id;
            return (
              <button
                key={agent.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setActiveAgent(agent.id)}
                className={cn(
                  "focus-visible:ring-ring flex min-h-9 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none",
                  active
                    ? "bg-card text-foreground font-medium shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Glyph emoji={agent.icon} />
                <span className="sm:hidden">{agent.shortLabel}</span>
                <span className="hidden sm:inline">{agent.label}</span>
              </button>
            );
          })}
        </div>

        {showClearConfirm && (
          <div className="bg-concern/10 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2">
            <p className="text-sm">Gesamten Chatverlauf löschen?</p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="destructive"
                onClick={() => clearMutation.mutate()}
                disabled={clearMutation.isPending}
              >
                {clearMutation.isPending ? "Wird gelöscht…" : "Löschen"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowClearConfirm(false)}
              >
                Abbrechen
              </Button>
            </div>
          </div>
        )}

        <div
          ref={scrollRef}
          className="-mx-1 flex-1 overflow-y-auto px-1 py-4"
          aria-live="polite"
        >
          {messages.length === 0 && !history.isLoading ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <span className="bg-primary/10 text-primary flex size-12 items-center justify-center rounded-2xl">
                <Glyph emoji={agentConfig.icon} className="size-6" />
              </span>
              <p className="text-muted-foreground mt-4 max-w-sm text-sm text-pretty">
                {agentConfig.welcome}
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((msg) => (
                <ChatBubble
                  key={msg.id}
                  role={msg.role}
                  content={msg.content}
                  createdAt={msg.createdAt}
                  agentConfig={getAgentConfig(
                    (msg.context as { agent?: unknown } | null)?.agent,
                  )}
                  timezone={timezone}
                />
              ))}
              {sendMutation.isPending && (
                <div className="flex justify-start">
                  <div className="bg-card flex max-w-[85%] items-center gap-3 rounded-2xl rounded-bl-md border px-4 py-3 text-sm">
                    <ThinkingRing
                      seconds={waitedSeconds}
                      accent="text-primary"
                      label={`${agentConfig.label} denkt nach`}
                    />
                    <div>
                      <p>{agentConfig.label} denkt nach…</p>
                      {waitedSeconds >= 20 && (
                        <p className="text-muted-foreground mt-1 text-xs">
                          Das Modell denkt intern, bevor es antwortet — das
                          dauert meist 30–90 Sekunden.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {sendError && !sendMutation.isPending && (
                <div className="bg-concern/10 text-concern flex items-start justify-between gap-3 rounded-xl px-4 py-2.5 text-sm">
                  <span>{sendError}</span>
                  <button
                    type="button"
                    onClick={() => setSendError(null)}
                    aria-label="Fehlermeldung schließen"
                    className="shrink-0"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t pt-3 pb-3">
          {!history.isLoading && (
            <div className="flex [scrollbar-width:none] gap-2 overflow-x-auto">
              {agentConfig.quickActions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => handleSend(action.message)}
                  disabled={sendMutation.isPending}
                  className="bg-card hover:bg-accent focus-visible:ring-ring shrink-0 rounded-full border px-3 py-1.5 text-xs whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
                >
                  {action.label}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex gap-2"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={`Frag den ${agentConfig.label} …`}
              aria-label="Nachricht"
              disabled={sendMutation.isPending}
              maxLength={2000}
              className="bg-card placeholder:text-muted-foreground focus-visible:ring-ring min-h-11 flex-1 rounded-xl border px-4 text-sm focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
            />
            <Button
              type="submit"
              className="min-h-11 rounded-xl"
              disabled={!input.trim() || sendMutation.isPending}
              aria-label="Senden"
            >
              <SendHorizontal aria-hidden />
              <span className="max-sm:sr-only">Senden</span>
            </Button>
          </form>
          <p className="text-muted-foreground text-[11px]">
            KI-generiert, keine medizinische Beratung. Zahlen, die nicht in
            deinen Daten stehen, werden markiert.
          </p>
        </div>
      </div>
    </PageShell>
  );
}
