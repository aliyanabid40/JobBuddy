"use client";

import Link from "next/link";
import { signOut } from "@/features/auth/actions";
import { middleEllipsis } from "@/lib/text/smartText";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Settings01Icon,
  CreditCardIcon,
  Logout01Icon,
  UnfoldMoreIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";

interface NavUserProps {
  user?: {
    email?: string | null;
    user_metadata?: {
      full_name?: string | null;
      avatar_url?: string | null;
    };
  } | null;
}

export function NavUser({ user }: NavUserProps) {
  const { isMobile, state } = useSidebar();
  const isCollapsed = state === "collapsed";

  const email = user?.email ?? "user@jobbuddy.ai";
  const fullName = user?.user_metadata?.full_name ?? email.split("@")[0];
  const displayEmail = middleEllipsis(email, 30);
  const initials = fullName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="h-12 border border-border bg-muted text-foreground transition-colors hover:bg-accent-soft data-open:bg-accent-soft"
                tooltip={isCollapsed ? fullName : undefined}
              />
            }
          >
            <Avatar size="sm" className="size-8 shrink-0 rounded-lg">
              <AvatarFallback className="rounded-lg border border-accent-border bg-accent-soft text-xs font-bold text-accent-text">
                {initials || "JB"}
              </AvatarFallback>
            </Avatar>
            <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
              <span className="truncate font-semibold text-foreground">
                {fullName}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {displayEmail}
              </span>
            </div>
            <HugeiconsIcon
              icon={UnfoldMoreIcon}
              className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden"
              strokeWidth={2}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--anchor-width) min-w-56 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
            side={isMobile ? "bottom" : isCollapsed ? "right" : "top"}
            align="end"
            sideOffset={8}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2.5 px-2 py-2 text-left text-sm">
                <Avatar size="sm" className="size-8 rounded-lg">
                  <AvatarFallback className="rounded-lg border border-accent-border bg-accent-soft text-xs font-bold text-accent-text">
                    {initials || "JB"}
                  </AvatarFallback>
                </Avatar>
                <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold text-foreground">{fullName}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {displayEmail}
                  </span>
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuGroup>
              <DropdownMenuItem
                render={
                  <Link
                    href="/dashboard/profile"
                    prefetch={false}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <HugeiconsIcon icon={UserIcon} className="size-4" strokeWidth={2} />
                <span>My Profile</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href="/dashboard/settings"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <HugeiconsIcon
                  icon={Settings01Icon}
                  className="size-4"
                  strokeWidth={2}
                />
                <span>Profile Settings</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href="/dashboard/billing"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <HugeiconsIcon
                  icon={CreditCardIcon}
                  className="size-4"
                  strokeWidth={2}
                />
                <span>Billing & Credits</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              render={
                <form action={signOut} className="w-full">
                  <button
                    type="submit"
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-destructive transition-colors hover:bg-error-soft"
                  >
                    <HugeiconsIcon
                      icon={Logout01Icon}
                      className="size-4"
                      strokeWidth={2}
                    />
                    <span>Sign out</span>
                  </button>
                </form>
              }
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
