"use client";

/**
 * @file components/resume/ats-score-card.tsx
 * ATS Score card for the Resume page (Feature 2).
 */

import * as React from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, Gauge, AlertTriangle, FileCheck2, Loader2, Target, Check, X } from "lucide-react";
import { getAtsLabel, type AtsScoreData, type AtsInsights } from "@/lib/mocks/ats";

interface AtsScoreCardProps {
  hasResume: boolean;
  latestResumeId?: string | null;
  initialScore?: AtsScoreData | null;
  isAnalyzingExternal?: boolean;
  onReanalyze?: () => Promise<void> | void;
  error?: string | null;
}

function Chip({ value, tone }: { value: string; tone: "have" | "demand" | "focus" }) {
  const cls =
    tone === "have"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      : tone === "focus"
        ? "border-accent/40 bg-accent/10 text-accent-text"
        : "border-warning-border bg-warning-soft text-warning";
  return (
    <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${cls}`}>
      {value}
    </span>
  );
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
  const [openCategory, setOpenCategory] = React.useState<string | null>(null);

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
        { key: "keywords" as const, label: "Keywords", value: scoreData.breakdown.keywords, max: 30 },
        { key: "formatting" as const, label: "Formatting", value: scoreData.breakdown.formatting, max: 20 },
        { key: "sections" as const, label: "Sections", value: scoreData.breakdown.sections, max: 20 },
        { key: "length" as const, label: "Length", value: scoreData.breakdown.length, max: 15 },
        { key: "contactInfo" as const, label: "Contact Info", value: scoreData.breakdown.contactInfo, max: 15 },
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

              {/* Breakdown Bars (expandable to show what is missing + how to fix) */}
              <div className="space-y-2.5">
                {breakdownRows.map((row, i) => {
                  const detail = scoreData.detail?.[row.key];
                  const isOpen = openCategory === row.key;
                  const missingCount = detail ? detail.items.filter((it) => !it.met).length : 0;
                  return (
                    <div key={row.label} className="space-y-1 animate-rise" style={{ animationDelay: `${i * 40}ms` }}>
                      <button
                        type="button"
                        onClick={() => detail && setOpenCategory(isOpen ? null : row.key)}
                        className={`w-full flex items-center justify-between text-xs font-medium ${
                          detail ? "cursor-pointer" : "cursor-default"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 text-foreground">
                          {detail && (
                            <span className={`text-[10px] transition-transform ${isOpen ? "rotate-90" : ""}`}>
                              ▸
                            </span>
                          )}
                          {row.label}
                          {missingCount > 0 && !isOpen && (
                            <span className="text-[10px] text-warning font-normal">({missingCount} missing)</span>
                          )}
                        </span>
                        <span className="text-muted-foreground tabular-nums">
                          {row.value} / {row.max}
                        </span>
                      </button>
                      <div className="h-1.5 w-full rounded-full bg-progress-track overflow-hidden">
                        <div
                          className="h-full rounded-full bg-accent transition-all duration-300"
                          style={{ width: `${Math.min(100, (row.value / row.max) * 100)}%` }}
                        />
                      </div>
                      {detail && missingCount > 0 && !isOpen && (
                        <ul className="mt-1.5 space-y-0.5">
                          {detail.items.filter((it) => !it.met).map((it) => (
                            <li key={it.label} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                              <X className="mt-0.5 w-3 h-3 shrink-0 text-warning" />
                              <span>
                                <span className="font-medium text-foreground">{it.label}</span>
                                {it.points > 0 && <span className="text-warning"> (worth {it.points} pts)</span>}
                                {it.fix && <span> — {it.fix}</span>}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {isOpen && detail && (
                        <div className="mt-1.5 space-y-1.5 rounded-xl border border-border bg-muted/30 p-2.5">
                          {detail.items.map((it) => (
                            <div key={it.label} className="flex items-start gap-2 text-[11px] leading-relaxed">
                              <span className={`mt-0.5 shrink-0 ${it.met ? "text-emerald-500" : "text-warning"}`}>
                                {it.met ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                              </span>
                              <span className="flex-1">
                                <span className={it.met ? "text-muted-foreground" : "text-foreground font-medium"}>
                                  {it.label}
                                </span>
                                {!it.met && it.points > 0 && (
                                  <span className="text-warning"> (worth {it.points} pts)</span>
                                )}
                                {!it.met && it.fix && (
                                  <span className="block text-muted-foreground mt-0.5">{it.fix}</span>
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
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

          {/* Target Roles: best-fit roles with per-role gaps */}
          {insights && insights.targetRoles && insights.targetRoles.length > 0 && (
            <div className="mt-6 pt-5 border-t border-border space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Target className="w-3.5 h-3.5 text-accent-text" />
                <h4 className="text-xs font-bold uppercase tracking-[0.14em] font-mono text-accent-text">
                  Target Roles
                </h4>
                <span className="text-[11px] text-muted-foreground">
                  Best-fit roles for this resume — and what each still needs
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {insights.targetRoles.slice(0, 3).map((tr) => {
                  return (
                    <div key={tr.role} className="rounded-xl border border-border bg-muted/30 p-3 space-y-2">
                      <div className="flex w-full items-center justify-between gap-2 text-left">
                        <span className="flex items-center gap-1 text-xs font-semibold text-foreground">
                          {tr.role}
                        </span>
                        <span
                          className={`text-sm font-extrabold tabular-nums ${
                            tr.fit >= 70
                              ? "text-emerald-500"
                              : tr.fit >= 45
                                ? "text-amber-500"
                                : "text-rose-500"
                          }`}
                        >
                          {tr.fit}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-progress-track overflow-hidden">
                        <div className="h-full rounded-full bg-accent" style={{ width: `${tr.fit}%` }} />
                      </div>
                      <div className="space-y-1">
                        {tr.missingKeywords.length > 0 ? (
                          <>
                            <p className="text-[10px] font-semibold text-warning">Add these to improve</p>
                            <div className="flex flex-wrap gap-1">
                              {tr.missingKeywords.slice(0, 6).map((kw) => (
                                <Chip key={kw} value={kw} tone="focus" />
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="text-[10px] text-emerald-500 font-medium">Strong match — no major gaps.</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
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
