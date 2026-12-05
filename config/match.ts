/**
 * @file config/match.ts
 * Shared configuration for Job Match scoring and filtering.
 */

export const MATCH_THRESHOLD = 60; // minimum percentage for strict mode & auto-apply guard

export function getMatchBadgeColor(score: number): {
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  progressBg: string;
  label: string;
} {
  if (score >= 90) {
    return {
      badgeBg: "bg-emerald-100 dark:bg-emerald-950/70",
      badgeBorder: "border-emerald-300 dark:border-emerald-700/60",
      badgeText: "text-emerald-800 dark:text-emerald-300",
      progressBg: "bg-emerald-600 dark:bg-emerald-500",
      label: "Top Match",
    };
  }
  if (score >= 75) {
    return {
      badgeBg: "bg-emerald-50 dark:bg-emerald-500/20",
      badgeBorder: "border-emerald-200 dark:border-emerald-500/40",
      badgeText: "text-emerald-700 dark:text-emerald-300",
      progressBg: "bg-emerald-500",
      label: "Strong Match",
    };
  }
  if (score >= 60) {
    return {
      badgeBg: "bg-amber-50 dark:bg-amber-500/20",
      badgeBorder: "border-amber-200 dark:border-amber-500/40",
      badgeText: "text-amber-700 dark:text-amber-300",
      progressBg: "bg-amber-500",
      label: "Good Match",
    };
  }
  return {
    badgeBg: "bg-zinc-100 dark:bg-zinc-800/70",
    badgeBorder: "border-zinc-200 dark:border-zinc-700",
    badgeText: "text-zinc-600 dark:text-zinc-400",
    progressBg: "bg-zinc-400 dark:bg-zinc-600",
    label: "Low Match",
  };
}
