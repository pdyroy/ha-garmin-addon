import type { Metadata, Viewport } from "next";
import {
  Atkinson_Hyperlegible_Mono,
  Atkinson_Hyperlegible_Next,
} from "next/font/google";

import { cn } from "@acme/ui";
import { ThemeProvider } from "@acme/ui/theme";
import { Toaster } from "@acme/ui/toast";

import { AppNav } from "~/app/_components/app-nav";
import { BottomNav } from "~/app/_components/bottom-nav";
import { IngressProvider } from "~/app/_components/ingress-provider";
import { OfflineSync } from "~/app/_components/offline-sync";
import { env } from "~/env";
import { TRPCReactProvider } from "~/trpc/react";

import "~/app/styles.css";

export const metadata: Metadata = {
  metadataBase: new URL(
    env.VERCEL_ENV === "production"
      ? "https://pacer.app"
      : "http://localhost:3000",
  ),
  title: "Pacer",
  description:
    "Trainingscoach auf Basis deiner Garmin-Daten: tägliche Readiness, Empfehlung für heute und die Analyse dahinter — lokal in Home Assistant.",
  openGraph: {
    title: "Pacer",
    description:
      "Tägliche Readiness-Werte + personalisierte Workouts aus deinen Garmin-Daten",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f6f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1318" },
  ],
};

// Atkinson Hyperlegible: drawn so that similar glyphs cannot be confused —
// the right property for numbers read half awake, in a dim room.
const sans = Atkinson_Hyperlegible_Next({
  subsets: ["latin"],
  variable: "--font-atkinson",
});
const mono = Atkinson_Hyperlegible_Mono({
  subsets: ["latin"],
  variable: "--font-atkinson-mono",
});

export default function RootLayout(props: { children: React.ReactNode }) {
  return (
    <html lang="de" suppressHydrationWarning>
      <body
        className={cn(
          "bg-background text-foreground min-h-screen font-sans antialiased",
          sans.variable,
          mono.variable,
        )}
      >
        <ThemeProvider>
          <IngressProvider>
            {/* AppNav reads Profile.audienceMode to decide which sections to
                show, so it has to sit inside the tRPC provider — outside it,
                useTRPC() throws and takes every page down with it. */}
            <TRPCReactProvider>
              <AppNav />
              <OfflineSync />
              {props.children}
              <BottomNav />
            </TRPCReactProvider>
          </IngressProvider>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
