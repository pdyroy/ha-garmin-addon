import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { cn } from "@acme/ui";
import { ThemeProvider } from "@acme/ui/theme";
import { Toaster } from "@acme/ui/toast";

import { AppNav } from "~/app/_components/app-nav";
import { BottomNav } from "~/app/_components/bottom-nav";
import { IngressProvider } from "~/app/_components/ingress-provider";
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
    { media: "(prefers-color-scheme: light)", color: "#f9f7f8" },
    { media: "(prefers-color-scheme: dark)", color: "#131012" },
  ],
};

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});
const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

export default function RootLayout(props: { children: React.ReactNode }) {
  return (
    <html lang="de" suppressHydrationWarning>
      <body
        className={cn(
          "bg-background text-foreground min-h-screen font-sans antialiased",
          geistSans.variable,
          geistMono.variable,
        )}
      >
        <ThemeProvider>
          <IngressProvider>
            {/* AppNav reads Profile.audienceMode to decide which sections to
                show, so it has to sit inside the tRPC provider — outside it,
                useTRPC() throws and takes every page down with it. */}
            <TRPCReactProvider>
              <AppNav />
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
