"use client";

/**
 * @file components/jobs/job-row.tsx
 * Job Row with live AI application status chips & dynamic action buttons (Phase 6, Part 5).
 */

import React, { useState, useTransition } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Job, Platform } from "@/lib/jobs/types";
import { toggleSaveJob } from "@/features/jobs/actions";
import { CompanyLogo } from "./company-logo";
import { ApplyDialog } from "./apply-dialog";
import { MissingInfoDialog } from "@/components/applications/missing-info-dialog";
import { ApplicationDetailsDrawer } from "@/components/applications/application-details-drawer";
import { MatchDetailsSheet } from "./match-details-sheet";
import { JobLocationMap } from "./job-location-map";
import { LowMatchConfirmDialog } from "./low-match-confirm-dialog";
import { CoverLetterDialog } from "./cover-letter-dialog";
import { getMatchBadgeColor, MATCH_THRESHOLD } from "@/config/match";
import { getMockMatchDetails, type JobMatchDetails } from "@/lib/mocks/match";
import type { JobMatchScoreRecord } from "@/lib/jobs/ai-match";
import { MatchBadgeSkeleton } from "./jobs-skeleton";
import { Button } from "@/components/ui/button";
import {
  cleanJobTitle,
  normalizeWorkMode,
  normalizeSeniorityLevel,
  cleanLocation,
  cleanSalary,
  formatPostedRelativeDate,
  cleanSkillTags,
} from "@/lib/jobs/cleaner";
import {
  MapPin,
  DollarSign,
  Briefcase,
  Award,
  Bookmark,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RotateCcw,
  Sparkles,
  FileText,
  Trash2,
} from "lucide-react";
import type { FieldMapping } from "@/lib/automation-types";
import { SmartText } from "@/components/ui/smart-text";
import { shortenJobTitle, summarizeLocations } from "@/lib/text/smartText";

const PLATFORM_META: Record<
  Platform,
  { label: string; logo: string }
> = {
  greenhouse: {
    label: "Greenhouse",
    logo: "/Greenhouse_idSm4tqno2_1.png",
  },
  lever: {
    label: "Lever",
    logo: "/Lever.png",
  },
  workable: {
    label: "Workable",
    logo: "/Workable_Logo_1.png",
  },
  wellfound: {
    label: "Wellfound",
    logo: "/Wellfound_idDv186p4l_1.png",
  },
};

export interface JobApplicationSummary {
  id: string;
  job_id: string;
  status: string;
  status_message: string | null;
  error_log?: string | null;
  missing_fields?: FieldMapping[] | null;
  created_at: string;
  updated_at: string;
}

interface JobRowProps {
  job: Job;
  application?: JobApplicationSummary | null;
  onSaveToggled?: (jobId: string, saved_status: boolean) => void;
  onApplicationUpdated?: () => void;
  isScoring?: boolean;
  aiMatchScore?: JobMatchScoreRecord | null;
  /** Saved Jobs page: show a destructive Delete button instead of the Save toggle. */
  showDelete?: boolean;
}

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function JobRow({
  job,
  application,
  onSaveToggled,
  onApplicationUpdated,
  isScoring = false,
  aiMatchScore = null,
  showDelete = false,
}: JobRowProps) {
  const [isSaved, setIsSaved] = useState(
    Boolean(job.saved_status ?? job.is_saved)
  );
  const [isPending, startTransition] = useTransition();
  const [showMissingInfoDialog, setShowMissingInfoDialog] = useState(false);
  const [showApplicationDetails, setShowApplicationDetails] = useState(false);
  const [showMatchDetails, setShowMatchDetails] = useState(false);
  const [showLowMatchConfirm, setShowLowMatchConfirm] = useState(false);
  const [openApplyDialog, setOpenApplyDialog] = useState(false);
  const [showCoverLetter, setShowCoverLetter] = useState(false);
  const [showLocation, setShowLocation] = useState(false);

  const platformInfo = PLATFORM_META[job.platform] ?? {
    label: job.platform,
    logo: "/Greenhouse_idSm4tqno2_1.png",
  };

  const titleText = cleanJobTitle(job.title, job.company, job.description);
  const displayTitle = shortenJobTitle(titleText || job.title, job.company);
  const workMode = normalizeWorkMode(job.job_type, job.location, job.description);
  const seniority = normalizeSeniorityLevel(job.experience_level || job.level, job.title);
  const locationText = cleanLocation(job.location, workMode);
  const locationSummary = summarizeLocations(locationText ? locationText.split(/\s*•\s*/) : []);
  const salaryText = cleanSalary(job.salary);
  const relativeTime = formatPostedRelativeDate(job.posted_at);
  const cleanedSkills = cleanSkillTags(job.tags);

  const matchPercent = Math.min(
    Math.max(aiMatchScore?.score ?? job.match_score ?? 0, 0),
    100
  );
  const targetUrl = job.job_url || job.source_url || job.url || "#";
  const badgeStyle = getMatchBadgeColor(matchPercent);
  const matchDetails: JobMatchDetails = aiMatchScore
    ? {
        jobId: job.id,
        score: aiMatchScore.score,
        breakdown: aiMatchScore.breakdown,
        matchedKeywords: aiMatchScore.matched_keywords,
        missingKeywords: aiMatchScore.missing_keywords,
        tips: aiMatchScore.tips,
        isEstimated: aiMatchScore.jd_quality === "estimated",
      }
    : getMockMatchDetails(job.id, matchPercent);

  function handleApplyClick() {
    if (matchPercent < MATCH_THRESHOLD) {
      setShowLowMatchConfirm(true);
    } else {
      setOpenApplyDialog(true);
    }
  }

  function handleSaveToggle() {
    startTransition(async () => {
      const nextState = !isSaved;
      setIsSaved(nextState);

      const result = await toggleSaveJob(job.id);
      if (result.ok && result.saved_status !== undefined) {
        setIsSaved(result.saved_status);
        onSaveToggled?.(job.id, result.saved_status);
      } else {
        setIsSaved(!nextState);
      }
    });
  }

  // Application status mapping for chip and action button
  const status = application?.status;
  const isInFlight =
    status === "queued" ||
    status === "scanning" ||
    status === "detecting_fields" ||
    status === "ready_to_fill" ||
    status === "ready" ||
    status === "in_progress";

  const isNeedsInfo = status === "missing_info";
  const isSubmitted = status === "submitted" || job.applied_status === "applied";
  const isFailed = status === "failed";
  const isCancelled = status === "cancelled";

  return (
    <article className="group relative box-border w-full min-w-0 rounded-xl surface-card hover-card p-4 sm:p-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">

        {/* Left & Middle Zone Container */}
        <div className="flex min-w-0 items-start gap-3.5 sm:gap-4 flex-1">
          <CompanyLogo
            company={job.company}
            logoUrl={job.company_logo}
          />

          <div className="flex-1 min-w-0 space-y-1.5">
            {/* Row 1: Company name + Platform Badge + Live Status Chip */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="min-w-0 max-w-full font-bold text-foreground text-sm sm:text-base leading-tight">
                <SmartText text={job.company} lines={1} className="block" />
              </span>

              {/* Platform Badge */}
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-muted border border-border text-muted-foreground">
                <span className="w-3.5 h-3.5 rounded-full bg-card flex items-center justify-center overflow-hidden flex-shrink-0 border border-border p-0.5">
                  <Image
                    src={platformInfo.logo}
                    alt={platformInfo.label}
                    width={12}
                    height={12}
                    className="object-contain"
                  />
                </span>
                <span>{platformInfo.label}</span>
              </span>

              {/* Part 5: Application Status Chip */}
              {isInFlight && (
                <button
                  type="button"
                  onClick={() => setShowApplicationDetails(true)}
                  aria-label="View application details"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-accent-border bg-accent-soft text-accent-text cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="size-1.5 rounded-full bg-accent animate-pulse" />
                  <span>{status === "queued" ? "Queued" : "AI applying..."}</span>
                </button>
              )}

              {isNeedsInfo && (
                <button
                  type="button"
                  onClick={() => setShowApplicationDetails(true)}
                  aria-label="View application details and missing information"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-warning-border bg-warning-soft text-warning hover:bg-warning-soft/80 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <AlertCircle className="w-3 h-3" />
                  <span>Needs info</span>
                </button>
              )}

              {isSubmitted && (
                <button
                  type="button"
                  onClick={() => setShowApplicationDetails(true)}
                  aria-label="View submitted application details"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-accent-border bg-accent-soft text-accent-text cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span suppressHydrationWarning>
                    {application?.updated_at
                      ? `Applied ${formatRelativeTime(application.updated_at)}`
                      : "Applied"}
                  </span>
                </button>
              )}

              {isFailed && (
                <button
                  type="button"
                  onClick={() => setShowApplicationDetails(true)}
                  aria-label="View failed application details"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-destructive/30 bg-destructive/10 text-destructive cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={application?.status_message || "Automation failed"}
                >
                  <AlertCircle className="w-3 h-3" />
                  <span>Failed</span>
                </button>
              )}

              {isCancelled && (
                <button
                  type="button"
                  onClick={() => setShowApplicationDetails(true)}
                  aria-label="View cancelled application details"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-border bg-muted text-muted-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>Cancelled</span>
                </button>
              )}
            </div>

            {/* Row 2: Job title */}
            {titleText && (
              <div className="min-w-0 text-muted-foreground text-xs sm:text-sm font-medium">
                <SmartText text={displayTitle} lines={2} className="block" />
              </div>
            )}
            {(isNeedsInfo || isFailed) && (application?.error_log || application?.status_message) && (
              <p
                className={`min-w-0 text-xs leading-relaxed ${isFailed
                  ? "text-destructive"
                  : "text-warning"
                  }`}
                title={application.error_log || application.status_message || undefined}
              >
                <SmartText text={application.error_log || application.status_message || ""} lines={2} className="block" />
              </p>
            )}

            {/* Row 3: Meta Items */}
            <div className="flex w-full min-w-0 items-center gap-3 sm:gap-4 text-xs text-muted-foreground flex-wrap pt-0.5">
              <div className="flex min-w-0 items-center gap-1">
                <Briefcase className="w-3.5 h-3.5 text-muted-foreground" />
                <SmartText text={workMode} lines={1} className="block min-w-0" />
              </div>

              <div className="flex min-w-0 items-center gap-1">
                <Award className="w-3.5 h-3.5 text-muted-foreground" />
                <span>{seniority}</span>
              </div>

              {locationSummary.locations && (
                <div className="flex min-w-0 items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-muted-foreground" />
                  <SmartText text={locationSummary.locations} lines={1} className="block" />
                </div>
              )}

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowLocation(true)}
                className="h-6 shrink-0 gap-1 rounded-md px-2 text-[11px] font-medium"
              >
                <MapPin className="size-3" />
                View Location
              </Button>

              {salaryText && (
                <div className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-muted border border-border text-foreground font-medium text-[11px] flex-shrink-0">
                  <DollarSign className="w-3 h-3 text-muted-foreground" />
                  <span>{salaryText}</span>
                </div>
              )}
            </div>

            {/* Row 4: Skill Chips */}
            {cleanedSkills.length > 0 && (
              <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5 pt-1">
                {cleanedSkills.slice(0, 3).map((skill) => (
                  <span
                    key={skill}
                    className="box-border min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[11px] bg-muted border border-border text-muted-foreground rounded-md px-2 py-0.5 font-mono"
                  >
                    {skill}
                  </span>
                ))}
                {cleanedSkills.length > 3 && (
                  <span className="box-border min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[11px] bg-muted border border-border text-muted-foreground rounded-md px-1.5 py-0.5 font-mono">
                    +{cleanedSkills.length - 3}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Zone Container: Match Info & Actions */}
        <div className="flex flex-col sm:flex-row lg:flex-row items-stretch sm:items-center justify-between lg:justify-end gap-4 pt-3 lg:pt-0 border-t border-border lg:border-0">

          {/* Right Zone A: Match Info */}
          <div className="w-full sm:w-[180px] lg:w-[190px] space-y-1.5 flex-shrink-0">
            {isScoring ? (
              <MatchBadgeSkeleton />
            ) : (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className={`font-bold text-sm ${badgeStyle.badgeText}`}>
                    {matchPercent}% Match
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMatchDetails(true)}
                    className="text-[10px] font-semibold text-muted-foreground hover:text-accent-text underline underline-offset-2 transition-colors cursor-pointer"
                  >
                    View details
                  </button>
                </div>

                <div className="h-1.5 w-full rounded-full bg-progress-track overflow-hidden">
                  <div
                    className={`h-full rounded-full ${badgeStyle.progressBg} transition-all duration-500`}
                    style={{ width: `${matchPercent}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] gap-1">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${badgeStyle.badgeBg} ${badgeStyle.badgeBorder} ${badgeStyle.badgeText}`}
                  >
                    {badgeStyle.label}
                  </span>
                  {aiMatchScore?.jd_quality === "estimated" && (
                    <span className="text-[10px] text-warning font-medium">
                      Estimated
                    </span>
                  )}
                </div>

                {relativeTime && (
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground pt-0.5">
                    <Clock className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                    <span suppressHydrationWarning>Posted {relativeTime}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Right Zone B: Actions (Apply Now + Save) */}
          <div className="flex w-full min-w-0 flex-col items-stretch gap-2 sm:w-[140px] sm:shrink-0">
            {/* Action Button depending on Application Status */}
            {isSubmitted ? (
              <button
                type="button"
                disabled
                className="flex-1 sm:flex-none w-full h-9 sm:h-10 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-accent-soft text-accent-text border border-accent-border cursor-default"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Applied</span>
              </button>
            ) : isNeedsInfo ? (
              <Button
                size="sm"
                onClick={() => setShowMissingInfoDialog(true)}
                className="flex-1 sm:flex-none w-full h-9 sm:h-10 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-warning-soft text-warning hover:bg-warning-soft/80 border border-warning-border shadow-xs"
              >
                <AlertCircle className="w-3.5 h-3.5" />
                <span>Fill Missing Data</span>
              </Button>
            ) : isInFlight ? (
              <ApplyDialog
                jobId={job.id}
                url={targetUrl}
                title={titleText}
                company={job.company}
                companyLogo={job.company_logo}
                locations={locationText ? [locationText] : []}
                workMode={workMode}
                existingApplicationId={application?.id}
                triggerButton={
                  <button
                    type="button"
                    className="flex-1 sm:flex-none w-full h-9 sm:h-10 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 border border-accent-border bg-accent-soft text-accent-text hover:bg-accent-soft/80"
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>AI applying...</span>
                  </button>
                }
              />
            ) : isFailed ? (
              <ApplyDialog
                jobId={job.id}
                url={targetUrl}
                title={titleText}
                company={job.company}
                companyLogo={job.company_logo}
                locations={locationText ? [locationText] : []}
                workMode={workMode}
                existingApplicationId={application?.id}
                triggerButton={
                  <button
                    type="button"
                    className="flex-1 sm:flex-none w-full h-9 sm:h-10 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-card border border-destructive/40 text-destructive hover:bg-destructive/10"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                }
              />
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleApplyClick}
                  className="flex-1 sm:flex-none w-full h-9 sm:h-10 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-accent text-accent-foreground hover:bg-accent-hover transition-colors shadow-xs cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Apply Now</span>
                </button>
                <ApplyDialog
                  jobId={job.id}
                  url={targetUrl}
                  title={titleText}
                  company={job.company}
                  companyLogo={job.company_logo}
                  locations={locationText ? [locationText] : []}
                  workMode={workMode}
                  existingApplicationId={application?.id}
                  controlledOpen={openApplyDialog}
                  onControlledOpenChange={setOpenApplyDialog}
                  confirmLowMatch={matchPercent < MATCH_THRESHOLD}
                />
              </>
            )}

            {/* Save toggle (Jobs page) or Delete button (Saved Jobs page) */}
            {showDelete ? (
              <button
                type="button"
                id={`delete-job-btn-${job.id}`}
                onClick={handleSaveToggle}
                disabled={isPending}
                aria-label="Delete saved job"
                className="flex-1 sm:flex-none w-full h-9 sm:h-10 px-3.5 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer flex items-center justify-center gap-1.5 bg-card border border-destructive/40 text-destructive hover:bg-destructive/10 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isPending ? "Deleting..." : "Delete"}</span>
              </button>
            ) : (
              <button
                type="button"
                id={`save-job-btn-${job.id}`}
                onClick={handleSaveToggle}
                disabled={isPending}
                className={`flex-1 sm:flex-none w-full h-9 sm:h-10 px-3.5 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer flex items-center justify-center gap-1.5 ${isSaved
                  ? "bg-accent-soft border border-accent-border text-accent-text"
                  : "bg-card border border-border text-foreground hover:bg-muted"
                  }`}
              >
                <Bookmark
                  className={`w-3.5 h-3.5 ${isSaved ? "fill-accent-text text-accent-text" : "text-muted-foreground"
                    }`}
                />
                <span>{isSaved ? "Saved" : "Save"}</span>
              </button>
            )}

            {/* Cover Letter button */}
            <button
              type="button"
              onClick={() => setShowCoverLetter(true)}
              className="flex-1 sm:flex-none w-full h-8 px-3 rounded-lg text-[11px] font-semibold transition-all duration-200 cursor-pointer flex items-center justify-center gap-1.5 bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-muted"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Cover Letter</span>
            </button>
          </div>

        </div>

      </div>

      {/* Missing Information Dialog trigger if isNeedsInfo */}
      {application?.id && (
        <MissingInfoDialog
          open={showMissingInfoDialog}
          onOpenChange={setShowMissingInfoDialog}
          applicationId={application.id}
          jobTitle={titleText}
          company={job.company}
          missingFields={application.missing_fields || []}
          onSaved={() => {
            onApplicationUpdated?.();
          }}
        />
      )}

      <ApplicationDetailsDrawer
        open={showApplicationDetails}
        onClose={() => setShowApplicationDetails(false)}
        application={
          application
            ? {
              ...application,
              job_title: titleText,
              company: job.company,
              platform: job.platform,
              job_url: targetUrl,
              created_at: application.created_at,
              updated_at: application.updated_at,
            }
            : null
        }
        onFillMissingInfo={() => setShowMissingInfoDialog(true)}
      />

      {/* Match Details Sheet */}
      <MatchDetailsSheet
        open={showMatchDetails}
        onOpenChange={setShowMatchDetails}
        jobTitle={titleText}
        company={job.company}
        matchDetails={matchDetails}
      />

      {/* Low Match Confirmation Dialog before AI apply */}
      <LowMatchConfirmDialog
        open={showLowMatchConfirm}
        onOpenChange={setShowLowMatchConfirm}
        score={matchPercent}
        jobTitle={titleText}
        company={job.company}
        onConfirm={() => {
          setShowLowMatchConfirm(false);
          setOpenApplyDialog(true);
        }}
      />

      {/* Cover Letter Dialog */}
      <CoverLetterDialog
        open={showCoverLetter}
        onOpenChange={setShowCoverLetter}
        jobId={job.id}
        jobTitle={titleText}
        company={job.company}
      />

      {/* Job Location Map Dialog */}
      {showLocation && (
        <JobLocationMap
          job={job}
          matchScore={matchPercent}
          onClose={() => setShowLocation(false)}
        />
      )}
    </article>
  );
}
