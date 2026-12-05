import type { Metadata } from "next";
import { Geist, Geist_Mono, Figtree } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";
import { ThemeProvider } from "@/components/theme-provider";
import { OverflowAuditDev } from "@/components/dev/overflow-audit-dev";

const figtree = Figtree({subsets:['latin'],variable:'--font-sans'});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "JobBuddy — AI Job Application Agent",
  description:
    "Upload your resume once. JobBuddy finds matching jobs and applies for you in the background using AI.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("h-full", "antialiased", geistSans.variable, geistMono.variable, "font-sans", figtree.variable)}
    >
      <body
        suppressHydrationWarning
        className="min-h-full flex flex-col bg-background text-foreground antialiased"
      >
        {/* ThemeProvider injects the no-flash theme script (and the dev-only
            extension-attribute cleanup) into the SSR stream via
            `useServerInsertedHTML`, so they run before the first paint without
            React flagging them as script tags rendered inside a component. */}
        <ThemeProvider>{children}</ThemeProvider>
        {process.env.NODE_ENV !== "production" ? <OverflowAuditDev /> : null}
      </body>
    </html>
  );
}
