"use client";

/**
 * @file components/resume/ats-score-card.tsx
 * ATS Score card for the Resume page (Feature 2).
 */

import * as React from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, Gauge, AlertTriangle, FileCheck2, Loader2 } from "lucide-react";
import { getAtsLabel, type AtsScoreData, type AtsInsights } from "@/lib/mocks/ats";

interface AtsScoreCardProps {
  hasResume: boolean;
  latestResumeId?: string | null;
  initialScore?: AtsScoreData | null;
  isAnalyzingExternal?: boolean;
  onReanalyze?: () => Promise<void> | void;
  error?: string | null;
}

export function AtsScoreCard({
  hasResume,
  latestResumeId = null,
  initialScore,
  isAnalyzingExternal = false,
  onReanalyze,
  error: externalError = null,
}: AtsScoreCardProps) {
  const [scoreData, setScoreData] = React.useState<AtsScoreData | null>(
    initialScore ?? null
  );
  const [insights, setInsights] = React.useState<AtsInsights | null>(null);
  const [isAnalyzingLocal, setIsAnalyzingLocal] = React.useState(false);
  const [isInitialLoading, setIsInitialLoading] = React.useState(hasResume && initialScore === undefined);
  const [localError, setLocalError] = React.useState<string | null>(null);

  const fetchAtsScore = React.useCallback(async (isPoll = false) => {
    if (!hasResume) {
      setScoreData(null);
      setIsInitialLoading(false);
      return false;
    }
    if (!isPoll) {
      setLocalError(null);
    }
    try {
      const res = await fetch("/api/resume/ats", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Could not load ATS score.");
      }
      setInsights(data.insights ?? null);
      if (data.score) {
        setScoreData(data.score);
        setIsInitialLoading(false);
        return false; // done
      }
      setScoreData(null);
      setIsInitialLoading(false);
      return Boolean(data.analyzing);
    } catch (err) {
      setIsInitialLoading(false);
      setLocalError(err instanceof Error ? err.message : "Could not load ATS score.");
      return false;
    }
  }, [hasResume]);

  React.useEffect(() => {
    if (initialScore !== undefined) {
      setScoreData(initialScore);
      setIsInitialLoading(false);
      return;
    }
    if (!hasResume) {
      setScoreData(null);
      setIsInitialLoading(false);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pollCount = 0;

    async function load() {
      const shouldPoll = await fetchAtsScore(pollCount > 0);
      if (!cancelled && shouldPoll && pollCount < 10) {
        pollCount += 1;
        setIsAnalyzingLocal(true);
        timer = setTimeout(load, 2500);
      } else if (!cancelled) {
        setIsAnalyzingLocal(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [hasResume, latestResumeId, initialScore, fetchAtsScore]);

  const isAnalyzing = isAnalyzingExternal || isAnalyzingLocal || isInitialLoading;
  const error = externalError || localError;

  async function handleReanalyze() {
    if (onReanalyze) {
      await onReanalyze();
      return;
    }
    setLocalError(null);
    setIsAnalyzingLocal(true);
    try {
      const res = await fetch("/api/resume/ats", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "ATS analysis failed. Please try again.");
      }
      if (data.score) {
        setScoreData(data.score);
        // Refresh insights too (POST response only returns the score).
        void fetchAtsScore(true);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "ATS analysis failed.");
    } finally {
      setIsAnalyzingLocal(false);
    }
  }

  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const overall = scoreData?.overall ?? 0;
  const dashOffset = circumference - (Math.min(100, Math.max(0, overall)) / 100) * circumference;
  const meta = getAtsLabel(overall);

  const breakdownRows = scoreData
    ? [
        { label: "Keywords", value: scoreData.breakdown.keywords, max: 30 },
        { label: "Formatting", value: scoreData.breakdown.formatting, max: 20 },
        { label: "Sections", value: scoreData.breakdown.sections, max: 20 },
        { label: "Length", value: scoreData.breakdown.length, max: 15 },
        { label: "Contact Info", value: scoreData.breakdown.contactInfo, max: 15 },
      ]
    : [];

  return (
    <Card className="border-border bg-card shadow-sm rounded-2xl overflow-hidden">
      <CardHeader className="pb-3 border-b border-border flex flex-row items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle className="text-base font-semibold font-display">ATS Score</CardTitle>
            {scoreData && !isAnalyzing && (
              <Badge variant="outline" className={`text-[11px] font-semibold ${meta.badgeClass}`}>
                {meta.label}
              </Badge>
            )}
          </div>
          <CardDescription className="text-xs mt-0.5">
            Resume compatibility score across ATS formatting, sections, and keyword density.
          </CardDescription>
        </div>

        {hasResume && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleReanalyze}
            disabled={isAnalyzing}
            className="rounded-xl text-xs font-semibold flex items-center gap-1.5 shrink-0"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Analyzing...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Re-analyze</span>
              </>
            )}
          </Button>
        )}
      </CardHeader>

      <CardContent className="p-5">
        {!hasResume ? (
          <div className="py-8 text-center space-y-2">
            <div className="h-11 w-11 rounded-2xl bg-muted flex items-center justify-center mx-auto text-muted-foreground">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-foreground">No resume analyzed yet</p>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              Upload a PDF or DOCX resume below to get an instant ATS compatibility score and improvement tips.
            </p>
          </div>
        ) : isAnalyzing ? (
          <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-accent-text" />
            <div>
              <p className="text-sm font-semibold text-foreground">Analyzing...</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Checking sections, contact info, formatting, and ATS keyword strength.
              </p>
            </div>
          </div>
        ) : error ? (
          <div className="p-4 rounded-xl bg-warning-soft border border-warning-border text-xs text-warning flex items-center justify-between gap-3">
            <span>{error}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleReanalyze}
              className="rounded-lg text-xs"
            >
              Retry
            </Button>
          </div>
        ) : scoreData ? (
          <>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Left: Circular Score + Breakdown */}
            <div className="md:col-span-6 space-y-5">
              <div className="flex items-center gap-4">
                <div className="relative h-24 w-24 shrink-0 flex items-center justify-center">
                  <svg className="h-24 w-24 -rotate-90" viewBox="0 0 96 96">
                    <circle
                      cx="48"
                      cy="48"
                      r={radius}
                      fill="none"
                      strokeWidth="8"
                      className="stroke-muted"
                    />
                    <circle
                      cx="48"
                      cy="48"
                      r={radius}
                      fill="none"
                      strokeWidth="8"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={dashOffset}
                      className={`${meta.strokeClass} transition-all duration-500`}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className={`text-xl font-extrabold ${meta.colorClass}`}>
                      {overall}
                    </span>
                    <span className="text-[10px] text-muted-foreground font-medium">/ 100</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <Gauge className={`w-4 h-4 ${meta.colorClass}`} strokeWidth={1.5} />
                    <span className={`text-sm font-bold ${meta.colorClass}`}>{meta.label}</span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Independent of any specific job posting. Aim for 95+ for best ATS pass-through.
                  </p>
                </div>
              </div>

              {/* Breakdown Bars */}
              <div className="space-y-2.5">
                {breakdownRows.map((row, i) => (
                  <div key={row.label} className="space-y-1 animate-rise" style={{ animationDelay: `${i * 40}ms` }}>
                    <div className="flex justify-between text-xs font-medium">
                      <span className="text-foreground">{row.label}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {row.value} / {row.max}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-progress-track overflow-hidden">
                      <div
                        className="h-full rounded-full bg-accent transition-all duration-300"
                        style={{ width: `${Math.min(100, (row.value / row.max) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Fix these tips */}
            <div className="md:col-span-6 space-y-2.5">
              <h4 className="text-xs font-bold uppercase tracking-[0.14em] font-mono text-accent-text flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-warning" />
                <span>Fix these ({scoreData.tips.length})</span>
              </h4>
              <ul className="space-y-2">
                {scoreData.tips.slice(0, 5).map((tip, idx) => (
                  <li
                    key={idx}
                    className="text-xs text-muted-foreground leading-relaxed flex items-start gap-2 bg-muted/40 p-2.5 rounded-xl border border-border animate-rise"
                    style={{ animationDelay: `${idx * 40}ms` }}
                  >
                    <span className="text-accent-text font-bold shrink-0">{idx + 1}.</span>
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Resume Intelligence: detected role, skills, and missing keywords */}
          {insights && (
            <div className="mt-6 pt-5 border-t border-border space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-xs font-bold uppercase tracking-[0.14em] font-mono text-accent-text">
                  Resume Intelligence
                </h4>
                <span className="inline-flex items-center rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-text">
                  {insights.primaryRole}
                </span>
                <span className="text-[11px] font-medium text-muted-foreground capitalize">
                  {insights.seniority} level
                </span>
              </div>

              {insights.topSkills.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-foreground">Detected skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {insights.topSkills.slice(0, 12).map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {insights.suggestedKeywords.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-warning">
                    Add these role-relevant keywords
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {insights.suggestedKeywords.slice(0, 10).map((keyword) => (
                      <span
                        key={keyword}
                        className="rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-[10px] font-medium text-warning"
                      >
                        {keyword}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          </>
        ) : (
          <div className="py-8 text-center space-y-3">
            <div className="h-11 w-11 rounded-2xl bg-accent-soft border border-accent-border flex items-center justify-center mx-auto text-accent-text">
              <Gauge className="w-5 h-5" strokeWidth={1.5} />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">ATS Score Not Generated Yet</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                Run an ATS compatibility scan on your latest resume to see your score and improvement tips.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={handleReanalyze}
              className="rounded-xl text-xs font-semibold bg-accent text-accent-foreground hover:bg-accent-hover"
            >
              Analyze Resume Now
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
