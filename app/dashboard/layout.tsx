import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/dashboard/app-sidebar";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { OnboardingDialog } from "@/components/dashboard/onboarding-dialog";
import { Toaster } from "@/components/ui/toast";

// Opt out of instant prerender validation for this segment — it reads runtime session data.
// In Next.js 16 with cacheComponents, this marks the route as an allowed blocking route.
export const instant = false;

/**
 * DashboardLayout is async so the auth redirect happens BEFORE the Suspense
 * boundary is entered. With cacheComponents (PPR mode), calling redirect()
 * inside a <Suspense>-wrapped async Server Component breaks the boundary,
 * causing "server could not finish this Suspense boundary" errors.
 *
 * Auth check → redirect here (outside Suspense).
 * Slower work (profile/onboarding DB query) stays inside the Suspense so
 * the skeleton is streamed immediately while that query runs.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Middleware guards /dashboard, but redirect here as defense-in-depth.
  // This must happen OUTSIDE the Suspense boundary to avoid PPR stream errors.
  if (!user) {
    redirect("/login");
  }

  return (
    <SidebarProvider defaultOpen={true}>
      {/* Profile/onboarding reads live behind this boundary so the shell can
          stream a skeleton immediately instead of blocking the first paint. */}
      <Suspense fallback={<DashboardShellSkeleton />}>
        <DashboardShell user={user}>{children}</DashboardShell>
      </Suspense>
      {/* Mounted outside the suspense boundary so action toasts are never lost
          while the shell streams in. */}
      <Toaster />
    </SidebarProvider>
  );
}

import type { User } from "@supabase/supabase-js";

interface DashboardShellProps {
  children: React.ReactNode;
  user: User;
}

async function DashboardShell({ children, user }: DashboardShellProps) {
  const supabase = await createClient();

  // Check onboarding status
  const { data: profile } = await supabase
    .from("profiles")
    .select("onboarding_done")
    .eq("id", user.id)
    .maybeSingle();

  const isOnboarded = Boolean(profile?.onboarding_done);

  return (
    <>
      <AppSidebar user={user} />
      <SidebarInset className="flex min-h-[100dvh] flex-col bg-background text-foreground">
        <DashboardHeader user={user} />
        <div className="flex-1 bg-background p-4 text-foreground md:p-6 lg:p-8">
          {children}
        </div>
      </SidebarInset>
      <OnboardingDialog initialOnboardingDone={isOnboarded} />
    </>
  );
}

function DashboardShellSkeleton() {
  return (
    <>
      <div className="hidden w-64 shrink-0 border-r border-border bg-muted md:block" />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 items-center border-b border-border px-4">
          <div className="h-4 w-32 animate-pulse rounded bg-muted-foreground/20" />
        </div>
        <div className="flex-1 space-y-6 p-4 md:p-6 lg:p-8">
          <div className="h-8 w-56 animate-pulse rounded bg-muted-foreground/20" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-2xl bg-muted"
              />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-2xl bg-muted" />
        </div>
      </div>
    </>
  );
}
