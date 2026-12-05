"use client";

/**
 * @file components/jobs/match-details-sheet.tsx
 * Match Details Sheet showing score breakdown, matched/missing keywords, and tips.
 */

import React from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Sparkles, CheckCircle2, AlertCircle, Lightbulb, TrendingUp } from "lucide-react";
import { getMatchBadgeColor } from "@/config/match";
import type { JobMatchDetails } from "@/lib/mocks/match";

interface MatchDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobTitle: string;
  company: string;
  matchDetails: JobMatchDetails;
}

export function MatchDetailsSheet({
  open,
  onOpenChange,
  jobTitle,
  company,
  matchDetails,
}: MatchDetailsSheetProps) {
  const { score, breakdown, matchedKeywords, missingKeywords, tips, isEstimated } = matchDetails;
  const badgeStyle = getMatchBadgeColor(score);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto p-6">
        <SheetHeader className="space-y-2 border-b border-border pb-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Match Intelligence
            </span>
            {isEstimated && (
              <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/40">
                Estimated
              </Badge>
            )}
          </div>
          <SheetTitle className="text-lg font-bold leading-snug">
            {jobTitle}
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            {company}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 pt-5">
          {/* Main Score Hero Card */}
          <div
            className={`rounded-2xl border p-4 flex items-center justify-between ${badgeStyle.badgeBg} ${badgeStyle.badgeBorder}`}
          >
            <div>
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider">
                <Sparkles className={`w-4 h-4 ${badgeStyle.badgeText}`} />
                <span className={badgeStyle.badgeText}>{badgeStyle.label}</span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Based on your profile, resume, and skills
              </p>
            </div>
            <div className="text-right">
              <span className={`text-3xl font-extrabold ${badgeStyle.badgeText}`}>
                {score}%
              </span>
            </div>
          </div>

          {/* Breakdown Bars */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Score Breakdown</span>
            </h4>

            {/* Skills: max 50 */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs font-medium">
                <span>Skills Overlap</span>
                <span className="text-muted-foreground">{breakdown.skills} / 50</span>
              </div>
              <div className="h-2 w-full rounded-full bg-progress-track overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${(breakdown.skills / 50) * 100}%` }}
                />
              </div>
            </div>

            {/* Experience: max 25 */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs font-medium">
                <span>Experience Relevance</span>
                <span className="text-muted-foreground">{breakdown.experience} / 25</span>
              </div>
              <div className="h-2 w-full rounded-full bg-progress-track overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${(breakdown.experience / 25) * 100}%` }}
                />
              </div>
            </div>

            {/* Title: max 15 */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs font-medium">
                <span>Role & Title Alignment</span>
                <span className="text-muted-foreground">{breakdown.title} / 15</span>
              </div>
              <div className="h-2 w-full rounded-full bg-progress-track overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${(breakdown.title / 15) * 100}%` }}
                />
              </div>
            </div>

            {/* Location: max 10 */}
            <div className="space-y-1">
              <div className="flex justify-between text-xs font-medium">
                <span>Location Compatibility</span>
                <span className="text-muted-foreground">{breakdown.location} / 10</span>
              </div>
              <div className="h-2 w-full rounded-full bg-progress-track overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${(breakdown.location / 10) * 100}%` }}
                />
              </div>
            </div>
          </div>

          {/* Matched Keywords */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>Matched Keywords ({matchedKeywords.length})</span>
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {matchedKeywords.map((kw, i) => (
                <Badge
                  key={i}
                  variant="outline"
                  className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 text-xs px-2.5 py-0.5 rounded-md font-medium"
                >
                  {kw}
                </Badge>
              ))}
              {matchedKeywords.length === 0 && (
                <span className="text-xs text-muted-foreground">No direct keyword overlap found.</span>
              )}
            </div>
          </div>

          {/* Missing Keywords */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-amber-500" />
              <span>Missing Keywords ({missingKeywords.length})</span>
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {missingKeywords.map((kw, i) => (
                <Badge
                  key={i}
                  variant="outline"
                  className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 text-xs px-2.5 py-0.5 rounded-md font-medium"
                >
                  +{kw}
                </Badge>
              ))}
              {missingKeywords.length === 0 && (
                <span className="text-xs text-muted-foreground">No critical missing keywords.</span>
              )}
            </div>
          </div>

          {/* Improvement Tips */}
          {tips && tips.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-border">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Lightbulb className="w-3.5 h-3.5 text-accent-text" />
                <span>Tips to Boost Your Match</span>
              </h4>
              <ul className="space-y-2">
                {tips.map((tip, i) => (
                  <li
                    key={i}
                    className="text-xs text-muted-foreground leading-relaxed flex items-start gap-2 bg-muted/40 p-2.5 rounded-lg border border-border"
                  >
                    <span className="text-accent-text font-bold text-xs shrink-0">•</span>
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
