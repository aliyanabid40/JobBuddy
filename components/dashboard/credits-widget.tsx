"use client";

import * as React from "react";
import Link from "next/link";
import { useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HugeiconsIcon } from "@hugeicons/react";
import { SparklesIcon, Coins01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";

interface CreditsWidgetProps {
  used?: number;
  total?: number;
  planName?: string;
  isUnlimited?: boolean;
}

interface CreditsResponse {
  ok: boolean;
  remaining: number;
  total: number;
  planName: string;
  isUnlimited?: boolean;
}

export function CreditsWidget({
  used = 0,
  total = 5,
  planName = "Free Plan",
  isUnlimited = false,
}: CreditsWidgetProps) {
  const { state } = useSidebar();
  const isCollapsed = state === "collapsed";
  const [credits, setCredits] = React.useState(() => ({
    remaining: Math.max(0, total - used),
    total,
    planName,
    isUnlimited,
  }));
  const percentage = credits.isUnlimited
    ? 100
    : credits.total > 0
      ? Math.min(100, Math.round((credits.remaining / credits.total) * 100))
      : 0;

  React.useEffect(() => {
    let cancelled = false;

    async function refreshCredits() {
      try {
        const response = await fetch("/api/applications/credits", {
          cache: "no-store",
        });
        const data = (await response.json()) as CreditsResponse;
        if (!cancelled && response.ok && data.ok) {
          setCredits({
            remaining: data.remaining,
            total: data.total,
            planName: data.planName,
            isUnlimited: Boolean(data.isUnlimited),
          });
        }
      } catch {
        // Keep the initial allowance visible if the status request is unavailable.
      }
    }

    const onCreditUpdate = () => void refreshCredits();
    void refreshCredits();
    window.addEventListener("application-credit-updated", onCreditUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener("application-credit-updated", onCreditUpdate);
    };
  }, []);

  if (isCollapsed) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href="/dashboard/billing"
              className="flex size-10 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:border-accent-border hover:text-accent-text"
              aria-label="View Credits"
            />
          }
        >
          <div className="relative flex items-center justify-center">
            <HugeiconsIcon icon={Coins01Icon} className="size-5 text-accent-text" strokeWidth={2} />
            <span className="absolute -top-1 -right-1 flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-accent" />
            </span>
          </div>
        </TooltipTrigger>
        <TooltipContent side="right" align="center" className="border-border bg-popover text-popover-foreground">
          <div className="text-xs">
            <p className="font-semibold text-popover-foreground">
              {credits.isUnlimited
                ? "Unlimited usage"
                : `${credits.remaining} / ${credits.total} Credits Left`}
            </p>
            <p className="text-[11px] text-muted-foreground">Click to manage billing</p>
          </div>
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="rounded-xl border border-accent-border bg-accent-soft p-4 transition-all hover:border-accent-border">
      <div className="mb-2.5 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <HugeiconsIcon icon={SparklesIcon} className="size-4 text-accent-text" strokeWidth={2} />
          <span>Credits</span>
        </div>
        <span className="rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[10px] font-bold text-accent-text">
          {credits.planName}
        </span>
      </div>

      <div className="mb-2.5">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-sm font-bold text-foreground">
            {credits.isUnlimited
              ? "Unlimited usage"
              : `${credits.remaining} / ${credits.total}`}
          </span>
          {!credits.isUnlimited && (
            <span className="text-xs text-muted-foreground">Daily applies left</span>
          )}
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-progress-track">
          <div
            className="h-full rounded-full bg-accent transition-all duration-300"
            style={{ width: `${percentage}%` }}
          />
        </div>
      </div>

      <Link
        href="/dashboard/billing"
        className="group flex items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-accent-text"
      >
        <span>Upgrade for more credits</span>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          className="size-3.5 transition-transform group-hover:translate-x-0.5"
          strokeWidth={2}
        />
      </Link>
    </div>
  );
}
