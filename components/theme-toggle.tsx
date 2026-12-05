"use client";

/**
 * @file components/theme-toggle.tsx
 * Sun / moon button that flips between light and dark. Uses
 * `useSyncExternalStore` so the server and the hydration pass both render the
 * same placeholder icon — no hydration mismatch, no `setState` in an effect.
 */

import * as React from "react";
import { useTheme } from "@/components/theme-provider";
import { cn } from "cn";
import { HugeiconsIcon } from "@hugeicons/react";
import { Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons";

/** Client-only mount detection without touching state during render. */
const emptySubscribe = () => () => {};

interface ThemeToggleProps {
  className?: string;
}

export function ThemeToggle({ className }: ThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const isDark = mounted && resolvedTheme === "dark";
  const label = isDark ? "Switch to light theme" : "Switch to dark theme";

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="relative flex size-4 items-center justify-center"
      >
        <HugeiconsIcon
          icon={Sun03Icon}
          size={16}
          strokeWidth={2}
          className={cn(
            "absolute transition-all duration-200 ease-out motion-reduce:transition-none",
            isDark
              ? "rotate-0 scale-100 opacity-100"
              : "-rotate-90 scale-0 opacity-0",
          )}
        />
        <HugeiconsIcon
          icon={Moon02Icon}
          size={16}
          strokeWidth={2}
          className={cn(
            "absolute transition-all duration-200 ease-out motion-reduce:transition-none",
            isDark
              ? "rotate-90 scale-0 opacity-0"
              : "rotate-0 scale-100 opacity-100",
          )}
        />
      </span>
    </button>
  );
}
