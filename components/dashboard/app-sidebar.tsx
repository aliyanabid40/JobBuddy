"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { CreditsWidget } from "@/components/dashboard/credits-widget";
import { NavUser } from "@/components/dashboard/nav-user";
import { HugeiconsIcon } from "@hugeicons/react";
import { ROUTES } from "@/lib/routes";
import {
  Briefcase01Icon,
  Bookmark01Icon,
  File01Icon,
  UserIcon,
  TaskDone01Icon,
  CreditCardIcon,
  DashboardCircleIcon,
  AiChat02Icon,
} from "@hugeicons/core-free-icons";

const navigationItems = [
  {
    title: "Dashboard",
    url: ROUTES.dashboard,
    icon: DashboardCircleIcon,
    exact: true, // only active on exact match
  },
  {
    title: "Jobs",
    url: ROUTES.jobs,
    icon: Briefcase01Icon,
    exact: false,
  },
  {
    title: "Saved Jobs",
    url: ROUTES.savedJobs,
    icon: Bookmark01Icon,
    exact: false,
  },
  {
    title: "Resume",
    url: ROUTES.resume,
    icon: File01Icon,
    exact: false,
  },
  {
    title: "Profile",
    url: ROUTES.profile,
    icon: UserIcon,
    exact: false,
  },
  {
    title: "Application Status",
    url: ROUTES.applications,
    icon: TaskDone01Icon,
    exact: false,
  },
  {
    title: "Mock Interview",
    url: ROUTES.interview,
    icon: AiChat02Icon,
    exact: false,
  },
];

interface AppSidebarProps {
  user?: {
    email?: string | null;
    user_metadata?: {
      full_name?: string | null;
      avatar_url?: string | null;
    };
  } | null;
}

export function AppSidebar({ user }: AppSidebarProps) {
  const pathname = usePathname();

  return (
    <Sidebar
      collapsible="icon"
      className="border-r border-border bg-sidebar text-sidebar-foreground"
    >
      {/* ── Top Header: Brand Logo & App Name ───────────────────────────── */}
      <SidebarHeader className="border-b border-border p-3.5 bg-sidebar">
        <div className="flex items-center justify-between gap-2.5">
          <Link
            href="/dashboard"
            className="flex items-center gap-3 overflow-hidden transition-opacity hover:opacity-90"
          >
            {/* Logo mark with clean container */}
            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <Image
                src="/jobbuddy-logo.png"
                alt="JobBuddy AI Logo"
                width={40}
                height={40}
                className="size-full object-cover"
                priority
              />
            </div>

            {/* Brand text */}
            <div className="flex flex-col text-left leading-tight group-data-[collapsible=icon]:hidden">
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-foreground">
                  JobBuddy
                </span>
                <span className="rounded bg-accent-strong px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-accent-foreground">
                  AI
                </span>
              </div>
              <span className="text-xs text-muted-foreground leading-normal break-words">
                AI Job Application Agent
              </span>
            </div>
          </Link>

          {/* Quick toggle trigger on desktop when expanded */}
          <div className="hidden group-data-[collapsible=icon]:hidden md:block">
            <SidebarTrigger className="size-8 text-muted-foreground hover:bg-muted hover:text-foreground" />
          </div>
        </div>
      </SidebarHeader>

      {/* ── Main Navigation Content ──────────────────────────────────────── */}
      <SidebarContent className="px-3 py-4 bg-sidebar">
        <SidebarGroup className="p-0">
          <SidebarGroupContent>
            <SidebarMenu className="gap-2.5">
              {navigationItems.map((item) => {
                const isActive = item.exact
                  ? pathname === item.url
                  : pathname === item.url || pathname.startsWith(item.url + "/");

                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      render={<Link href={item.url} />}
                      className={
                        isActive
                          ? "h-11 border-l-[3px] border-[var(--accent-text)] bg-[var(--accent-soft)] px-3 text-sm font-semibold text-foreground"
                          : "h-11 px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      }
                      tooltip={item.title}
                      isActive={isActive}
                      size="default"
                    >
                      <HugeiconsIcon
                        icon={item.icon}
                        className={
                          isActive
                            ? "size-5 shrink-0 text-[var(--accent-text)]"
                            : "size-5 shrink-0 text-muted-foreground group-hover:text-foreground"
                        }
                        strokeWidth={2}
                      />
                      <span className="truncate text-sm">{item.title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      {/* ── Bottom Footer Section ────────────────────────────────────────── */}
      <SidebarFooter className="border-t border-border p-3 bg-sidebar">
        <SidebarGroup className="p-0">
          <SidebarGroupContent>
            <SidebarMenu className="gap-2">
              {/* Billing / Credits Option */}
              <SidebarMenuItem>
                <SidebarMenuButton
                  render={<Link href={ROUTES.billing} />}
                  className={
                    pathname.startsWith(ROUTES.billing)
                      ? "h-10 border-l-[3px] border-[var(--accent-text)] bg-[var(--accent-soft)] px-3 text-sm font-semibold text-foreground"
                      : "h-10 px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  }
                  tooltip="Billing / Credits"
                  isActive={pathname.startsWith(ROUTES.billing)}
                >
                  <HugeiconsIcon
                    icon={CreditCardIcon}
                    className={
                      pathname.startsWith(ROUTES.billing)
                        ? "size-5 shrink-0 text-[var(--accent-text)]"
                        : "size-5 shrink-0 text-muted-foreground"
                    }
                    strokeWidth={2}
                  />
                  <span className="truncate text-sm">Billing / Credits</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {/* Proper Credits Display Section */}
        <div className="my-2">
          <CreditsWidget />
        </div>

        {/* User Account Section */}
        <NavUser user={user} />
      </SidebarFooter>

      {/* Resize/Toggle Rail */}
      <SidebarRail />
    </Sidebar>
  );
}
