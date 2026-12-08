/**
 * @file lib/inngest/functions.ts
 * Inngest background functions for the AI Apply Flow (Phase 6).
 *
 * Full Lifecycle:
 *   1. Load application & user profile. Verify ownership and 'queued'. Set 'scanning'.
 *   2. Open apply URL in Browserbase session via Stagehand. Detect blockers & scan fields.
 *   3. Save platform schema to platform_schemas (excluding custom fields).
 *   4. Compare with user profile + user_saved_answers via mapProfileToFields.
 *   5. Store in application_answers. Set 'missing_info' or 'ready_to_fill'.
 *   6. If 'missing_info', wait up to 24h for 'application/info.completed'. On timeout, mark 'cancelled' and refund.
 *   7. Once 'ready_to_fill', transition to 'in_progress', fill fields robustly, verify pre-submit, and submit.
 *   8. On submission success, set 'submitted'. On failure, set 'failed', refund, and log audit event.
 */

import { NonRetriableError, type GetStepTools } from "inngest";
import { z } from "zod";
import { inngest } from "@/lib/inngest/client";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  detectRequiredFields,
  isAutomationConfigured,
  getConfiguredStagehandModel,
  fillApplicationForm,
  releaseBrowserbaseSessionById,
  BlockerDetectedError,
  AutomationFormNotFoundError,
  type CaptchaPhase,
  type CookieBannerOutcome,
  type ApplicationFormReporter,
}
  from "@/lib/automation/browser";
import { cookieBannerTimelineMessage } from "@/lib/automation/dismissCookieBanner";
import { runWithTimingContext } from "@/lib/automation/diagnostics";
import {
  DETECT_RUN_DEADLINE_MS,
  MAX_INNGEST_ATTEMPTS,
  MAX_MISSING_INFO_PASSES,
  SUBMIT_RUN_DEADLINE_MS,
  executeWithRunDeadline as executeWithRunDeadlineCore,
  isStepFailureRetriable,
} from "@/lib/inngest/runGuards";
import {
  withSubmitApplication,
  type SubmitApplicationRow,
} from "@/lib/inngest/submitContext";
import {
  isHumanGateBlocker,
  waitForHumanGateResume,
} from "@/lib/inngest/humanGatePause";
import type { BlockerType } from "@/lib/automation/guardrails";
import {
  AUTOMATION_ERROR_MESSAGES,
  buildStructuredFailureLog,
  classifyAutomationFailure,
  classifyFailureReason,
  getAutomationTechnicalMessage,
  getSafeAutomationError,
  type AutomationErrorCode,
} from "@/lib/automation/failure";

export {
  DETECT_RUN_DEADLINE_MS,
  MAX_INNGEST_ATTEMPTS,
  MAX_MISSING_INFO_PASSES,
  SUBMIT_RUN_DEADLINE_MS,
  isStepFailureRetriable,
};
import { buildBrowserbaseSessionUrl } from "@/lib/applications/browserbase-url";
import {
  extractDomainFromUrl,
  savePlatformSchema,
} from "@/lib/automation/platform-schemas";
import {
  mapProfileToFields,
  getSafeMappingSummary,
} from "@/lib/applications/mapProfileToFields";
import {
  assertTransition,
  InvalidStateTransitionError,
  type ApplicationStatus,
} from "@/lib/applications/stateMachine";
import {
  ApplicationDetectEvent,
  ApplicationDetectEventSchema,
  ApplicationSubmitEvent,
  ApplicationSubmitEventSchema,
  ApplyRequestedEvent,
  ApplyRequestedEventSchema,
  CaptchaResolvedEvent,
  CaptchaResolvedEventSchema,
  InfoCompletedEvent,
  InfoCompletedEventSchema,
  ResumeAtsAnalyzeEvent,
  ResumeAtsAnalyzeEventSchema,
} from "@/lib/inngest/events";
import { analyzeAndSaveResumeAts } from "@/lib/ai/ats-scorer";
import {
  generateCoverLetter,
  isCoverLetterOrMotivationField,
} from "@/lib/ai/cover-letter";
import { isDryRun } from "@/lib/automation/form-filler";
import { refundApplicationCredit as refundReservedApplicationCredit } from "@/lib/applications/credits";
import { applyRun } from "@/lib/apply/inngest";
import type {
  ApplyProfileSnapshot,
  DetectedField,
  DetectedPlatform,
  FieldMapping,
  ProfileEducation,
  ProfileExperience,
  ProfileProject,
  ResumeRef,
  SavedAnswer,
} from "@/lib/automation-types";

// ─── DB & Event Helpers ─────────────────────────────────────────────────────

async function updateApplication(
  applicationId: string,
  patch: Record<string, unknown>
): Promise<void> {
  const supabase = createAdminClient();
  const payload = { ...patch, updated_at: new Date().toISOString() };
  const { error } = await supabase
    .from("job_applications")
    .update(payload)
    .eq("id", applicationId);

  if (error) {
    if (
      "failure_reason" in payload &&
      /failure_reason/i.test(error.message)
    ) {
      const rest = { ...payload };
      delete (rest as Record<string, unknown>).failure_reason;
      const retry = await supabase
        .from("job_applications")
        .update(rest)
        .eq("id", applicationId);
      if (!retry.error) return;
    }
    throw new Error(`Could not update application ${applicationId}: ${error.message}`);
  }
}

/**
 * Log an audit/timeline event to application_events (NO PII in metadata or message).
 */
export async function logApplicationEvent(
  applicationId: string,
  userId: string,
  eventType: string,
  message: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    const supabase = createAdminClient();
    const stepKey =
      typeof metadata.stepKey === "string" ? metadata.stepKey : eventType;
    const attempt =
      typeof metadata.attempt === "number" ? metadata.attempt : 1;
    const { error } = await supabase.from("application_events").upsert({
      application_id: applicationId,
      user_id: userId,
      event_type: eventType,
      message,
      step_key: stepKey,
      attempt,
      metadata: { ...metadata, stepKey, attempt },
    }, {
      onConflict: "application_id,step_key,attempt",
      ignoreDuplicates: true,
    });
    if (error) throw error;
  } catch (err) {
    // The timeline is an audit trail, not a control input: a transient database
    // hiccup must never abort an application that is otherwise proceeding
    // normally, nor turn into a misleading "apply manually" failure.
    console.warn("[inngest] logApplicationEvent failed.", getSafeAutomationError(err));
  }
}

type InngestStepRunner = GetStepTools<typeof inngest>;

/** Timeline reporter for cookie-banner outcomes (idempotent per step key). */
function cookieBannerReporter(
  applicationId: string,
  userId: string,
  attempt: number
): (outcome: CookieBannerOutcome) => Promise<void> {
  return async (outcome) => {
    await logApplicationEvent(
      applicationId,
      userId,
      "cookie_banner",
      cookieBannerTimelineMessage(outcome),
      { stepKey: `cookie-banner-${outcome}`, attempt }
    );
  };
}

/** Timeline reporter for the "open page → form" normalisation (Part 3). */
function applicationFormReporter(
  applicationId: string,
  userId: string,
  _attempt: number
): ApplicationFormReporter {
  return async (message, stepKey) => {
    await logApplicationEvent(applicationId, userId, "application_form", message, {
      stepKey,
      attempt: 1,
    });
  };
}

function getBlocker(error: unknown): BlockerType | undefined {
  return error instanceof BlockerDetectedError ? error.blocker : undefined;
}

function isHumanGateError(
  error: unknown
): error is BlockerDetectedError {
  return (
    error instanceof BlockerDetectedError &&
    isHumanGateBlocker(error.blocker)
  );
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Enforce a hard wall-clock deadline around the active phase of a run.
 * On expiry: releases any active Browserbase session, marks status="failed" with
 * failure_reason="timeout", issues one idempotent credit refund, and throws NonRetriableError.
 */
export async function executeWithRunDeadline<T>(params: {
  applicationId: string;
  userId: string;
  stepId: string;
  deadlineMs: number;
  getSessionId: () => string | null;
  action: (remainingMs: number, isTimedOut: () => boolean) => Promise<T>;
  releaseSession?: (sessionId: string) => Promise<void>;
  persistFailure?: (patch: Record<string, unknown>) => Promise<void>;
  refundCredit?: (applicationId: string, userId: string) => Promise<unknown>;
  logTimeoutEvent?: (elapsedMs: number) => Promise<void>;
}): Promise<T> {
  return executeWithRunDeadlineCore({
    ...params,
    releaseSession: params.releaseSession ?? releaseBrowserbaseSessionById,
    persistFailure:
      params.persistFailure ??
      ((patch) => updateApplication(params.applicationId, patch)),
    refundCredit: params.refundCredit ?? refundApplicationCredit,
    logTimeoutEvent:
      params.logTimeoutEvent ??
      ((elapsedMs) =>
        logApplicationEvent(
          params.applicationId,
          params.userId,
          "automation_error",
          AUTOMATION_ERROR_MESSAGES.PAGE_LOAD_TIMEOUT,
          {
            stepKey: `deadline-${params.stepId}`,
            failureReason: "timeout",
            errorCode: "PAGE_LOAD_TIMEOUT",
            elapsedMs,
          }
        )),
  });
}

async function runAutomationStep<T>(
  step: InngestStepRunner,
  stepId: string,
  applicationId: string,
  action: (attempt: number) => Promise<T>,
  getSessionId?: () => string | null,
  inngestAttempt = 0
): Promise<T> {
  const displayAttempt = Math.max(1, inngestAttempt + 1);
  const output = await step.run(stepId, async () => {
    try {
      const result = await runWithTimingContext(
        {
          runId: applicationId,
          attempt: displayAttempt,
          sessionId: getSessionId?.() ?? null,
        },
        () => action(displayAttempt)
      );
      if (displayAttempt > 1) {
        await updateApplication(applicationId, {
          error_code: null,
          failed_step: null,
          error_log: null,
          attempt_count: displayAttempt,
        });
      }
      return result;
    } catch (error: unknown) {
      const blocker = getBlocker(error);
      const structured = buildStructuredFailureLog({
        error,
        step: stepId,
        runId: applicationId,
        sessionId: getSessionId?.() ?? null,
        blocker,
      });
      const retryable = isStepFailureRetriable(error, stepId, blocker, inngestAttempt);

      console.error("[applyToJob] automation step failed", {
        attempt: displayAttempt,
        inngestAttempt,
        retryable,
        model: getConfiguredStagehandModel(),
        ...structured,
      });

      try {
        await updateApplication(applicationId, {
          failure_reason: structured.failure_reason,
          error_code: structured.error_code,
          failed_step: stepId,
          attempt_count: displayAttempt,
          error_log: `[${structured.failure_reason}] ${structured.name}: ${structured.message}`,
        });
      } catch (persistError: unknown) {
        console.error("[applyToJob] could not persist sanitized step failure", {
          stepId,
          attempt: displayAttempt,
          ...getSafeAutomationError(persistError),
        });
      }

      if (!retryable) {
        throw new NonRetriableError(
          `[${structured.failure_reason}] ${structured.message}`
        );
      }
      // Retriable error: preserve original error so Inngest triggers the next attempt.
      throw error instanceof Error ? error : new Error(structured.message);
    }
  });
  return output as T;
}

/**
 * Refund the user's application credit / decrement daily usage when a blocker or failure occurs.
 */
export async function refundApplicationCredit(
  applicationId: string,
  userId: string
): Promise<void> {
  try {
    await refundReservedApplicationCredit(applicationId, userId);
  } catch (err) {
    console.warn("[inngest] refundApplicationCredit failed.", getSafeAutomationError(err));
    throw err;
  }
}

// ─── Profile / Snapshot Loading ─────────────────────────────────────────────

interface ProfileRow {
  full_name: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  github_url: string | null;
  linkedin_url: string | null;
  website_url: string | null;
  summary: string | null;
}

interface SkillRow {
  name: string | null;
}

interface ExperienceRow {
  company: string | null;
  title: string | null;
  location: string | null;
  start_date: string | null;
  end_date: string | null;
  is_current: boolean | null;
}

interface EducationRow {
  institution: string | null;
  degree: string | null;
  field_of_study: string | null;
  start_date: string | null;
  end_date: string | null;
  gpa: string | null;
}

interface ProjectRow {
  title: string | null;
  description: string | null;
  url: string | null;
  github_url: string | null;
  technologies: string[] | null;
}

interface ResumeRow {
  storage_path: string;
  file_name: string | null;
  file_type: string;
}

function asRows<Row>(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : [];
}

function asRow<Row>(value: unknown): Row | null {
  return value && typeof value === "object" ? (value as Row) : null;
}

function text(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

function toExperience(row: ExperienceRow): ProfileExperience {
  return {
    company: text(row.company),
    title: text(row.title),
    location: row.location,
    start_date: row.start_date,
    end_date: row.end_date,
    is_current: row.is_current ?? false,
  };
}

function toEducation(row: EducationRow): ProfileEducation {
  return {
    institution: text(row.institution),
    degree: row.degree,
    field_of_study: row.field_of_study,
    start_date: row.start_date,
    end_date: row.end_date,
    gpa: row.gpa,
  };
}

function toProject(row: ProjectRow): ProfileProject {
  return {
    title: text(row.title),
    description: row.description,
    url: row.url,
    github_url: row.github_url,
    technologies: row.technologies ?? [],
  };
}

function toResumeRef(row: ResumeRow): ResumeRef {
  return {
    storage_path: row.storage_path,
    file_name: row.file_name,
    file_type: row.file_type === "docx" ? "docx" : "pdf",
  };
}

async function loadProfileSnapshot(userId: string): Promise<ApplyProfileSnapshot> {
  const supabase = createAdminClient();

  const [profileRes, skillsRes, experiencesRes, educationsRes, projectsRes, resumeRes] =
    await Promise.all([
      supabase
        .from("profiles")
        .select(
          "full_name, email, phone, location, github_url, linkedin_url, website_url, summary"
        )
        .eq("id", userId)
        .maybeSingle(),
      supabase.from("skills").select("name").eq("user_id", userId),
      supabase
        .from("experiences")
        .select("company, title, location, start_date, end_date, is_current")
        .eq("user_id", userId)
        .order("is_current", { ascending: false })
        .order("start_date", { ascending: false, nullsFirst: false }),
      supabase
        .from("educations")
        .select("institution, degree, field_of_study, start_date, end_date, gpa")
        .eq("user_id", userId)
        .order("end_date", { ascending: false, nullsFirst: false }),
      supabase
        .from("projects")
        .select("title, description, url, github_url, technologies")
        .eq("user_id", userId)
        .order("created_at", { ascending: false }),
      supabase
        .from("resumes")
        .select("storage_path, file_name, file_type")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  const profile = asRow<ProfileRow>(profileRes.data);
  const resume = asRow<ResumeRow>(resumeRes.data);

  return {
    full_name: text(profile?.full_name),
    email: text(profile?.email),
    phone: text(profile?.phone),
    location: text(profile?.location),
    linkedin_url: text(profile?.linkedin_url),
    github_url: text(profile?.github_url),
    website_url: text(profile?.website_url),
    summary: text(profile?.summary),
    skills: asRows<SkillRow>(skillsRes.data)
      .map((row) => text(row.name))
      .filter((name) => name.length > 0),
    experiences: asRows<ExperienceRow>(experiencesRes.data).map(toExperience),
    educations: asRows<EducationRow>(educationsRes.data).map(toEducation),
    projects: asRows<ProjectRow>(projectsRes.data).map(toProject),
    resume: resume ? toResumeRef(resume) : null,
  };
}

async function loadSavedAnswers(userId: string): Promise<SavedAnswer[]> {
  const supabase = createAdminClient();

  // Load from both user_saved_answers (reusable table) and application_answers
  const [userSavedRes, appAnswersRes] = await Promise.all([
    supabase
      .from("user_saved_answers")
      .select("field_key, category, label, answer")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
    supabase
      .from("application_answers")
      .select("field_key, question_key, category, label, answer")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
  ]);

  const results: SavedAnswer[] = [];

  if (userSavedRes.data) {
    for (const row of userSavedRes.data) {
      const answerStr =
        typeof row.answer === "string"
          ? row.answer
          : Array.isArray(row.answer)
            ? JSON.stringify(row.answer)
            : String(row.answer ?? "");
      results.push({
        question_key: row.label || row.field_key,
        answer: answerStr,
        field_key: row.field_key,
        category: row.category,
      });
    }
  }

  if (appAnswersRes.data) {
    for (const row of appAnswersRes.data) {
      if (row.answer) {
        results.push({
          question_key: row.label || row.question_key || row.field_key,
          answer:
            Array.isArray(row.answer) || (typeof row.answer === "object" && row.answer !== null)
              ? JSON.stringify(row.answer)
              : String(row.answer),
          field_key: row.field_key,
          category: row.category,
        });
      }
    }
  }

  return results.filter((r) => r.question_key?.trim() && r.answer?.trim());
}

// ─── Main Inngest Function: applyToJob ─────────────────────────────────────

export const applyToJob = inngest.createFunction(
  {
    id: "apply-to-job",
    name: "Apply to Job Automation",
    triggers: [{ event: ApplyRequestedEvent }],
    concurrency: [
      { limit: 1, key: "event.data.userId" },
      { limit: 5 },
    ],
    retries: 0,
    onFailure: async ({ event, error }) => {
      const failedEvent: unknown = event.data.event;
      const failedData =
        typeof failedEvent === "object" && failedEvent !== null && "data" in failedEvent
          ? (failedEvent as { data: unknown }).data
          : undefined;
      const parsedPayload = ApplyRequestedEventSchema.safeParse(failedData);
      const applicationId =
        parsedPayload.success
          ? parsedPayload.data.applicationId
          : z.string().uuid().safeParse(
            typeof failedData === "object" && failedData !== null
              ? (failedData as Record<string, unknown>).applicationId
              : undefined
          ).data;

      if (!applicationId) {
        console.error("[inngest] Failed run had no valid applicationId; no row can be cleaned up.");
        return;
      }

      const supabase = createAdminClient();
      const { data: application, error: lookupError } = await supabase
        .from("job_applications")
        .select("id, user_id, status, error_code, failed_step, attempt_count, error_log")
        .eq("id", applicationId)
        .maybeSingle();

      if (lookupError || !application) {
        console.error("[inngest] Failed run application lookup failed.");
        return;
      }

      if (["submitted", "dry_run", "unsupported"].includes(application.status)) {
        return;
      }

      const errorCode = application.error_code as AutomationErrorCode | null ??
        classifyAutomationFailure(error, application.failed_step ?? "automation");
      const failedStep = application.failed_step ?? "automation";
      const attempt = Math.max(1, application.attempt_count ?? 1);
      const diagnostic = getSafeAutomationError(error);
      const failureReason = classifyFailureReason(error, failedStep);
      const technicalMessage =
        application.error_log ??
        `[${failureReason}] ${diagnostic.name}: ${getAutomationTechnicalMessage(error)}`;
      const friendlyMessage = AUTOMATION_ERROR_MESSAGES[errorCode];

      const cleanupTasks: Promise<unknown>[] = [
        refundApplicationCredit(application.id, application.user_id),
      ];
      if (application.status !== "cancelled") {
        cleanupTasks.push(
          updateApplication(application.id, {
            status: "failed",
            status_message: friendlyMessage,
            error: friendlyMessage,
            error_code: errorCode,
            failed_step: failedStep,
            attempt_count: attempt,
            error_log: technicalMessage,
          })
        );
      }
      cleanupTasks.push(
        logApplicationEvent(
          application.id,
          application.user_id,
          "automation_error",
          friendlyMessage,
          {
            errorCode,
            failedStep,
            attempt,
            stepKey: `automation-error-${failedStep}`,
            nonRetriable: error instanceof NonRetriableError,
          }
        )
      );

      const cleanupResults = await Promise.allSettled(cleanupTasks);
      if (cleanupResults.some((result) => result.status === "rejected")) {
        console.error(
          "[inngest] One or more failed-application cleanup actions did not complete."
        );
      }
    },
  },
  async ({ event, step }) => {
    const parsed = ApplyRequestedEventSchema.safeParse(event.data);
    if (!parsed.success) {
      throw new NonRetriableError(
        `Invalid job/apply.requested event: ${parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "data"}: ${issue.message}`)
          .join("; ")}`
      );
    }

    const { applicationId, userId } = parsed.data;
    const supabase = createAdminClient();

    const loadResult = await runAutomationStep(step, "load-application", applicationId, async () => {
      const { data: appRow, error } = await supabase
        .from("job_applications")
        .select("id, user_id, job_id, status, job_url, canonical_apply_url, platform")
        .eq("id", applicationId)
        .maybeSingle();

      if (error) throw new Error(`Could not load application: ${error.message}`);
      if (!appRow) {
        throw new NonRetriableError(`Application ${applicationId} not found.`);
      }
      if (appRow.user_id !== userId) {
        throw new NonRetriableError("Application ownership does not match the event.");
      }
      if (appRow.status !== "queued") {
        throw new NonRetriableError(
          `Application cannot start from '${appRow.status}'. A fresh queued application is required.`
        );
      }

      try {
        assertTransition(appRow.status as ApplicationStatus, "scanning");
      } catch (transitionError) {
        if (transitionError instanceof InvalidStateTransitionError) {
          throw new NonRetriableError(
            `Invalid application state transition from '${transitionError.from}' to 'scanning'.`
          );
        }
        throw transitionError;
      }

      await updateApplication(applicationId, {
        status: "scanning",
        status_message: "Opening the job page and scanning its application form.",
      });
      await logApplicationEvent(
        applicationId,
        userId,
        "session_started",
        "Application scan initiated.",
        { stepKey: "load-application", attempt: 1 }
      );

      const [profile, savedAnswers] = await Promise.all([
        loadProfileSnapshot(userId),
        loadSavedAnswers(userId),
      ]);
      return {
        profile,
        savedAnswers,
        jobUrl: appRow.job_url,
        canonicalApplyUrl: appRow.canonical_apply_url,
        platform: appRow.platform,
      };
    });

    if (!isAutomationConfigured()) {
      throw new NonRetriableError(
        "Automatic applications are temporarily unavailable. Please apply manually."
      );
    }

    const detectionResult = await runAutomationStep(
      step,
      "scan-form-fields",
      applicationId,
      async (attempt) => {
        const result = await detectRequiredFields(
          loadResult.canonicalApplyUrl || loadResult.jobUrl,
          async (sessionId) => {
            await updateApplication(applicationId, {
              browserbase_session_id: sessionId,
              browserbase_session_url: buildBrowserbaseSessionUrl(sessionId),
            });
            await logApplicationEvent(
              applicationId,
              userId,
              "page_opened",
              "Opened the job application page.",
              { stepKey: "open-job-page", attempt }
            );
          }, async (phase: CaptchaPhase) => {
            const captchaMessages: Record<CaptchaPhase, string> = {
              detected: "CAPTCHA detected",
              solving: "Browserbase CAPTCHA solver attempted the challenge",
              solved: "CAPTCHA solved",
              not_solved: "CAPTCHA not solved",
            };
            await logApplicationEvent(
              applicationId,
              userId,
              `captcha_${phase}`,
              captchaMessages[phase],
              { stepKey: `captcha-${phase}`, attempt }
            );
          }, cookieBannerReporter(applicationId, userId, attempt),
          applicationFormReporter(applicationId, userId, attempt),
          {
            originalUrl: loadResult.jobUrl,
            platform: loadResult.platform as DetectedPlatform,
            keepSessionOpen: true,
          }
        );
        await logApplicationEvent(
          applicationId,
          userId,
          "form_detected",
          `Fields detected: ${result.fields.length}`,
          { fieldCount: result.fields.length, stepKey: "fields-detected", attempt: 1 }
        );
        return result;
      }
    );

    const fields = detectionResult.fields;
    await runAutomationStep(step, "save-platform-schema", applicationId, async () => {
      const platform = loadResult.platform as DetectedPlatform;
      const domain = extractDomainFromUrl(detectionResult.applicationUrl);
      await updateApplication(applicationId, {
        canonical_apply_url: detectionResult.applicationUrl,
      });
      if (platform !== "unsupported") {
        await savePlatformSchema(supabase, platform, domain, fields);
      }
    });

    const comparison = await runAutomationStep(step, "map-profile-answers", applicationId, async () =>
      mapProfileToFields(fields, loadResult.profile, loadResult.savedAnswers)
    );
    const safeSummary = getSafeMappingSummary(comparison);
    await logApplicationEvent(
      applicationId,
      userId,
      "profile_compared",
      `Profile comparison: ${safeSummary.filled} mapped, ${safeSummary.missing} required answer(s) needed.`,
      {
        stepKey: "compare-profile",
        attempt: 1,
        total: safeSummary.total,
        filled: safeSummary.filled,
        missing: safeSummary.missing,
        missingFieldLabels: safeSummary.missingFieldLabels,
      }
    );

    const hasMissing = comparison.missingFields.length > 0;
    const initialStatus: ApplicationStatus = hasMissing ? "missing_info" : "ready_to_fill";
    const initialMessage = hasMissing
      ? `${comparison.missingFields.length} required answer(s) needed.`
      : "All required information is ready.";

    await runAutomationStep(step, "persist-field-mappings", applicationId, async () => {
      const answerRows = comparison.mappings
        .filter((mapping) => mapping.value !== null)
        .map((mapping) => ({
          application_id: applicationId,
          user_id: userId,
          field_key: mapping.fieldKey,
          question_key: mapping.label,
          category: mapping.category ?? null,
          label: mapping.label,
          answer: mapping.value,
          status: mapping.status,
          source: mapping.source,
          updated_at: new Date().toISOString(),
        }));

      if (answerRows.length > 0) {
        const { error } = await supabase.from("application_answers").upsert(
          answerRows,
          { onConflict: "application_id,field_key" }
        );
        if (error) throw new Error(`Could not persist mapped answers: ${error.message}`);
      }

      await updateApplication(applicationId, {
        status: initialStatus,
        status_message: initialMessage,
        detected_fields: fields,
        field_mappings: comparison.mappings,
        missing_fields: comparison.missingFields,
      });
      await logApplicationEvent(
        applicationId,
        userId,
        hasMissing ? "missing_info_detected" : "ready_to_fill",
        initialMessage,
        {
          stepKey: hasMissing ? "missing-info-detected" : "ready-to-fill",
          attempt: 1,
          missingCount: comparison.missingFields.length,
          missingFieldLabels: comparison.missingFields.map((mapping) => mapping.label),
        }
      );
    });

    let mappings = comparison.mappings;
    if (hasMissing) {
      // Release the Browserbase session before the potentially 24-hour pause.
      // Browserbase plan has a 5-minute default session timeout and only 3 concurrent
      // sessions — holding a slot across a user-input pause wastes concurrency and
      // causes a "CDP websocket failed to open" error on resume because the session
      // is COMPLETED by then. getOrCreateAutomationSession in fillApplicationForm
      // detects the COMPLETED status and opens a fresh session automatically.
      const sessionToRelease = detectionResult.sessionId;
      if (sessionToRelease) {
        await step.run("release-session-before-pause", async () => {
          await releaseBrowserbaseSessionById(sessionToRelease);
        });
      }

      const completedEvent = await step.waitForEvent("wait-for-user-info", {
        event: InfoCompletedEvent.event,
        timeout: "24h",
        match: "data.applicationId",
      });

      if (!completedEvent) {
        const timeoutMessage = "Waiting for your input timed out.";
        await step.run("cancel-after-user-input-timeout", async () => {
          await updateApplication(applicationId, {
            status: "cancelled",
            status_message: timeoutMessage,
            error: timeoutMessage,
          });
          await refundApplicationCredit(applicationId, userId);
          await logApplicationEvent(
            applicationId,
            userId,
            "application_cancelled",
            timeoutMessage
          );
        });
        return { status: "cancelled", message: timeoutMessage };
      }

      const completedData = InfoCompletedEventSchema.safeParse(completedEvent.data);
      if (!completedData.success || completedData.data.userId !== userId) {
        throw new NonRetriableError("The application answer event is invalid.");
      }
      const { data: resumedApplication, error: resumeError } = await supabase
        .from("job_applications")
        .select("status, field_mappings, detected_fields, missing_fields")
        .eq("id", applicationId)
        .eq("user_id", userId)
        .maybeSingle();
      if (resumeError) throw new Error(`Could not reload saved answers: ${resumeError.message}`);
      if (!resumedApplication || resumedApplication.status !== "ready_to_fill") {
        throw new NonRetriableError("Saved answers are not ready to resume this application.");
      }
      mappings = (resumedApplication.field_mappings ?? []) as FieldMapping[];
      await logApplicationEvent(
        applicationId,
        userId,
        "ready_to_fill",
        "Missing information received. Resuming the application.",
        { stepKey: "resume-after-user-info", attempt: 1 }
      );
    }

    const profileSummary = [
      loadResult.profile.full_name,
      loadResult.profile.summary,
      loadResult.profile.skills.join(", "),
      ...loadResult.profile.experiences.map(
        (experience) => `${experience.title} at ${experience.company}`
      ),
    ]
      .filter(Boolean)
      .join("\n");
    const dryRun = isDryRun();
    let activeSessionId: string | null = detectionResult.sessionId ?? null;
    let finalResult: Awaited<ReturnType<typeof fillApplicationForm>> | null = null;

    for (let pass = 0; pass < 3; pass += 1) {
      await step.run(`mark-in-progress-${pass + 1}`, async () => {
        await updateApplication(applicationId, {
          status: "in_progress",
          status_message: pass === 0
            ? "Filling the application form."
            : "Resuming the form with your answers.",
        });
      });
      const fillResult = await runAutomationStep(step, `fill-form-${pass + 1}`, applicationId, async (attempt) => {
        await logApplicationEvent(
          applicationId,
          userId,
          "fill_started",
          "AI agent is filling application fields.",
          { stepKey: `fill-form-${pass + 1}`, attempt }
        );
        if (!loadResult.profile.resume?.storage_path) {
          throw new NonRetriableError("Upload a résumé to your Profile before applying.");
        }
        const { data: signedResume, error: signedUrlError } = await supabase.storage
          .from("resumes")
          .createSignedUrl(loadResult.profile.resume.storage_path, 300);
        if (signedUrlError || !signedResume?.signedUrl) {
          throw new Error("Could not securely access the uploaded résumé.");
        }

        const result = await fillApplicationForm({
          url: detectionResult.applicationUrl,
          fallbackUrl: loadResult.jobUrl,
          platform: loadResult.platform as DetectedPlatform,
          fields,
          mappings,
          resumeUrl: signedResume.signedUrl,
          profileSummary,
          dryRun,
          sessionId: activeSessionId,
          keepSessionOpen: pass < 2,
          onSessionCreated: async (sessionId) => {
            activeSessionId = sessionId;
            await updateApplication(applicationId, {
              browserbase_session_id: sessionId,
              browserbase_session_url: buildBrowserbaseSessionUrl(sessionId),
            });
            await logApplicationEvent(
              applicationId,
              userId,
              "session_started",
              "Browser session started for form completion.",
              { stepKey: `fill-session-${pass + 1}`, attempt }
            );
          },
          onCookieBanner: cookieBannerReporter(applicationId, userId, attempt),
          onApplicationForm: applicationFormReporter(applicationId, userId, attempt),
        });
        if (!result.success && result.unresolvedFields.length === 0) {
          throw new Error(`Submit failed: ${result.error ?? "The job site did not confirm completion."}`);
        }
        return result;
      });

      await step.run(`log-field-fill-results-${pass + 1}`, async () => {
        await logApplicationEvent(
          applicationId,
          userId,
          "field_fill_results",
          `Attempted ${fillResult.logs.length} form field(s).`,
          {
            stepKey: `fill-results-${pass + 1}`,
            attempt: 1,
            fields: fillResult.logs.map((entry) => ({
              fieldKey: entry.fieldKey,
              label: entry.label,
              type: entry.fieldType,
              strategy: entry.strategy,
              attempts: entry.attempts,
              success: entry.success,
            })),
          }
        );
      });

      if (fillResult.success) {
        finalResult = fillResult;
        break;
      }

      if (fillResult.unresolvedFields.length === 0 || pass === 2) {
        throw new NonRetriableError(
          fillResult.error ?? "The application form could not be completed safely."
        );
      }

      const unresolvedByKey = new Map(
        fillResult.unresolvedFields.map((field) => [field.key, field])
      );
      const missingMappings = fillResult.unresolvedFields.map((field): FieldMapping => ({
        fieldKey: field.key,
        label: field.label,
        fieldType: field.type,
        category: field.category,
        profileKey: null,
        value: null,
        source: "none",
        status: "missing",
        required: true,
        options: field.options,
        missing: true,
      }));
      mappings = [
        ...mappings.filter((mapping) => !unresolvedByKey.has(mapping.fieldKey)),
        ...missingMappings,
      ];
      await step.run(`persist-late-missing-info-${pass + 1}`, async () => {
        await updateApplication(applicationId, {
          status: "missing_info",
          status_message: `${missingMappings.length} required answer(s) need your input.`,
          detected_fields: fields,
          field_mappings: mappings,
          missing_fields: missingMappings,
        });
        await logApplicationEvent(
          applicationId,
          userId,
          "missing_info_detected",
          `${missingMappings.length} additional required answer(s) need your input.`,
          {
            stepKey: `late-missing-info-${pass + 1}`,
            attempt: 1,
            missingCount: missingMappings.length,
            missingFieldLabels: missingMappings.map((mapping) => mapping.label),
          }
        );
      });

      const sessionToRelease = activeSessionId;
      if (sessionToRelease) {
        await step.run(`release-session-before-late-info-${pass + 1}`, async () => {
          await releaseBrowserbaseSessionById(sessionToRelease);
        });
        activeSessionId = null;
      }

      const lateAnswers = await step.waitForEvent(`wait-for-late-info-${pass + 1}`, {
        event: InfoCompletedEvent.event,
        timeout: "24h",
        match: "data.applicationId",
      });
      if (!lateAnswers) {
        const timeoutMessage = "Waiting for your input timed out.";
        await step.run(`cancel-after-late-input-timeout-${pass + 1}`, async () => {
          await updateApplication(applicationId, {
            status: "cancelled",
            status_message: timeoutMessage,
            error: timeoutMessage,
          });
          await refundApplicationCredit(applicationId, userId);
          await logApplicationEvent(
            applicationId,
            userId,
            "application_cancelled",
            timeoutMessage
          );
        });
        return { status: "cancelled", message: timeoutMessage };
      }

      const lateAnswersData = InfoCompletedEventSchema.safeParse(lateAnswers.data);
      if (!lateAnswersData.success || lateAnswersData.data.userId !== userId) {
        throw new NonRetriableError("The application answer event is invalid.");
      }

      mappings = await step.run(`reload-saved-answers-${pass + 1}`, async () => {
        const { data: resumedApplication, error: reloadError } = await supabase
          .from("job_applications")
          .select("status, field_mappings")
          .eq("id", applicationId)
          .eq("user_id", userId)
          .maybeSingle();
        if (reloadError) throw new Error(`Could not reload saved answers: ${reloadError.message}`);
        if (!resumedApplication) {
          throw new NonRetriableError("Application record not found to resume.");
        }
        return (resumedApplication.field_mappings ?? []) as FieldMapping[];
      });
    }

    if (!finalResult) {
      throw new NonRetriableError("The application form could not be completed.");
    }

    if (finalResult.dryRun) {
      const message = "Dry run finished: form filled, not submitted";
      await updateApplication(applicationId, {
        status: "dry_run",
        status_message: message,
      });
      await logApplicationEvent(applicationId, userId, "dry_run_completed", message);
      return { status: "dry_run", submitted: false, message };
    }

    if (!finalResult.submitted) {
      throw new NonRetriableError(
        "The job site did not confirm that your application was submitted."
      );
    }

    const submittedMessage = "Application submitted successfully.";
    await updateApplication(applicationId, {
      status: "submitted",
      tracker_stage: "submitted",
      status_message: submittedMessage,
    });
    await logApplicationEvent(
      applicationId,
      userId,
      "application_submitted",
      submittedMessage,
      { confirmed: true }
    );
    return { status: "submitted", submitted: true, message: submittedMessage };
  }
);

// ─── Shared Failure Handler (Idempotent Credit Refund + Failure Reason) ──────

/**
 * Shared idempotent failure handler used by both `detect-application-fields-failure`
 * and `submit-job-application-failure` (filtered by `event.data.function_id`).
 */
export async function handleInngestFunctionFailure(params: {
  eventData: unknown;
  error: unknown;
  sourceFunctionId: string;
}): Promise<{ handled: boolean; skipped?: string; failureReason?: string }> {
  const rawEvent =
    typeof params.eventData === "object" &&
      params.eventData !== null &&
      "event" in params.eventData
      ? (params.eventData as { event: unknown }).event
      : undefined;
  const failedData =
    typeof rawEvent === "object" && rawEvent !== null && "data" in rawEvent
      ? (rawEvent as { data: unknown }).data
      : undefined;

  const applicationId = z
    .string()
    .uuid()
    .safeParse(
      typeof failedData === "object" && failedData !== null
        ? (failedData as Record<string, unknown>).applicationId
        : undefined
    ).data;

  if (!applicationId) {
    console.error("[inngest] Failure handler received no valid applicationId.");
    return { handled: false, skipped: "missing_application_id" };
  }

  const supabase = createAdminClient();
  const { data: application, error: lookupError } = await supabase
    .from("job_applications")
    .select("*")
    .eq("id", applicationId)
    .maybeSingle();

  if (lookupError || !application) {
    console.error("[inngest] Failure handler application lookup failed.");
    return { handled: false, skipped: "not_found" };
  }

  if (["submitted", "dry_run", "unsupported"].includes(application.status)) {
    return { handled: false, skipped: `terminal_${application.status}` };
  }

  const alreadyTimedOut =
    application.status === "failed" && application.failure_reason === "timeout";

  const failedStep = application.failed_step ?? params.sourceFunctionId;
  const errorCode =
    (application.error_code as AutomationErrorCode | null) ??
    classifyAutomationFailure(params.error, failedStep);
  const failureReason = alreadyTimedOut
    ? "timeout"
    : classifyFailureReason(params.error, failedStep);
  const attempt = Math.max(1, application.attempt_count ?? 1);
  const diagnostic = getSafeAutomationError(params.error);
  const technicalMessage =
    application.error_log ??
    `[${failureReason}] ${diagnostic.name}: ${getAutomationTechnicalMessage(params.error)}`;
  const friendlyMessage =
    failureReason === "db_error"
      ? "We couldn't load your application details because of a data/setup issue. Please try again. No application was submitted."
      : failureReason === "application_not_found"
        ? "We couldn't find this application record. Please restart the application."
        : AUTOMATION_ERROR_MESSAGES[errorCode];

  const tasks: Promise<unknown>[] = [
    refundApplicationCredit(application.id, application.user_id),
  ];

  if (application.status !== "cancelled" && !alreadyTimedOut) {
    tasks.push(
      updateApplication(application.id, {
        status: "failed",
        failure_reason: failureReason,
        status_message: friendlyMessage,
        error: friendlyMessage,
        error_code: errorCode,
        failed_step: failedStep,
        attempt_count: attempt,
        error_log: technicalMessage,
      })
    );
  }

  if (!alreadyTimedOut) {
    tasks.push(
      logApplicationEvent(
        application.id,
        application.user_id,
        "automation_error",
        friendlyMessage,
        {
          sourceFunctionId: params.sourceFunctionId,
          failureReason,
          errorCode,
          failedStep,
          attempt,
          stepKey: `failure-${params.sourceFunctionId}-${failedStep}`,
          nonRetriable: params.error instanceof NonRetriableError,
        }
      )
    );
  }

  await Promise.allSettled(tasks);
  return { handled: true, failureReason };
}

/**
 * Resolve the primary apply URL, fallback URL, and ATS platform from a `job_applications` row,
 * falling back to `jobs_cache` only when any field is missing on the application record.
 */
async function resolveApplicationJobTarget(
  supabase: ReturnType<typeof createAdminClient>,
  app: {
    job_id?: string | null;
    job_url?: string | null;
    canonical_apply_url?: string | null;
    platform?: string | null;
    job_title?: string | null;
    company?: string | null;
  }
): Promise<{
  primaryUrl: string;
  originalUrl: string;
  platform: DetectedPlatform;
  jobMeta: { title: string | null; company: string | null; location: string | null };
}> {
  let primaryUrl = (app.canonical_apply_url || app.job_url || "").trim();
  let originalUrl = (app.job_url || primaryUrl).trim();
  let platform = (app.platform || "unsupported") as DetectedPlatform;
  let title: string | null = app.job_title ?? null;
  let company: string | null = app.company ?? null;
  let location: string | null = null;

  if (
    (!primaryUrl || !originalUrl || platform === "unsupported" || !title || !company) &&
    app.job_id
  ) {
    const { data: cachedJob } = await supabase
      .from("jobs_cache")
      .select("id, url, job_url, source_url, platform, title, company, location")
      .eq("id", app.job_id)
      .maybeSingle();

    if (cachedJob) {
      const cachedUrl = (cachedJob.job_url || cachedJob.url || "").trim();
      if (!primaryUrl) primaryUrl = cachedUrl;
      if (!originalUrl) originalUrl = cachedUrl || (cachedJob.source_url || "").trim();
      if (platform === "unsupported" && cachedJob.platform) {
        platform = cachedJob.platform as DetectedPlatform;
      }
      if (!title && cachedJob.title) title = cachedJob.title as string;
      if (!company && cachedJob.company) company = cachedJob.company as string;
      if (cachedJob.location) location = cachedJob.location as string;
    }
  }

  return {
    primaryUrl,
    originalUrl: originalUrl || primaryUrl,
    platform,
    jobMeta: { title, company, location },
  };
}

function makeSubStepReporter(applicationId: string): (subStep: string) => Promise<void> {
  let lastSubStep = "";
  return async (subStep: string) => {
    if (!subStep || subStep === lastSubStep) return;
    lastSubStep = subStep;
    await updateApplication(applicationId, { status_message: subStep }).catch(() => undefined);
  };
}

async function loadDetectContext(
  supabase: ReturnType<typeof createAdminClient>,
  applicationId: string,
  userId: string,
  displayAttempt: number
) {
  const { data: app, error: appErr } = await supabase
    .from("job_applications")
    .select("id, user_id, job_id, status, job_url, canonical_apply_url, platform, job_title, company")
    .eq("id", applicationId)
    .maybeSingle();
  if (appErr) throw new Error(`Could not load application: ${appErr.message}`);
  if (!app) throw new NonRetriableError(`Application ${applicationId} not found.`);
  if (app.user_id !== userId) throw new NonRetriableError("Application ownership mismatch.");

  const target = await resolveApplicationJobTarget(supabase, app);
  if (!target.primaryUrl) {
    throw new NonRetriableError("Target job posting could not be loaded.");
  }

  const [profile, savedAnswers] = await Promise.all([
    loadProfileSnapshot(userId),
    loadSavedAnswers(userId),
  ]);

  await updateApplication(applicationId, {
    status: "scanning",
    attempt_count: displayAttempt,
    status_message: "Scanning the application form for required fields.",
  });
  await logApplicationEvent(applicationId, userId, "scanning", "Scanning application form.", {
    stepKey: "detect-load-application",
    attempt: displayAttempt,
  });

  return {
    jobId: app.job_id as string,
    jobUrl: target.primaryUrl,
    originalUrl: target.originalUrl,
    platform: target.platform,
    jobMeta: target.jobMeta,
    profile,
    savedAnswers,
  };
}

async function loadSubmitContext(
  supabase: ReturnType<typeof createAdminClient>,
  applicationId: string,
  userId: string,
  pass: number,
  displayAttempt: number
) {
  return withSubmitApplication({
    applicationId,
    userId,
    load: async () =>
      await supabase
        .from("job_applications")
        .select("id, user_id, job_id, job_url, canonical_apply_url, platform, job_title, company, detected_fields, field_mappings, filled_fields, browserbase_session_id")
        .eq("id", applicationId)
        .maybeSingle(),
    resolve: async (app: SubmitApplicationRow) => {
      const target = await resolveApplicationJobTarget(supabase, app);
      if (!target.primaryUrl) {
        throw new NonRetriableError("Target job posting URL could not be loaded for submission.");
      }

      const profile = await loadProfileSnapshot(userId);

      await updateApplication(applicationId, {
        status: "in_progress",
        attempt_count: displayAttempt,
        status_message: "Filling the application form.",
      });
      await logApplicationEvent(applicationId, userId, "fill_started", "Starting form fill.", {
        stepKey: `submit-load-pass-${pass}`,
        attempt: displayAttempt,
      });

      return {
        applyUrl: target.primaryUrl,
        fallbackUrl: target.originalUrl,
        platform: target.platform,
        jobMeta: target.jobMeta,
        fields: (app.detected_fields ?? []) as DetectedField[],
        mappings: (app.field_mappings ?? []) as FieldMapping[],
        profile,
        filledFields: (app.filled_fields ?? {}) as Record<string, boolean>,
        existingSessionId: (app.browserbase_session_id as string | null) ?? null,
      };
    },
  });
}

// ─── Function 1: detect-application-fields ───────────────────────────────────

export const detectApplicationFields = inngest.createFunction(
  {
    id: "detect-application-fields",
    name: "detect-application-fields",
    triggers: [{ event: ApplicationDetectEvent }],
    concurrency: [
      { limit: 1, key: "event.data.userId" },
      { limit: 3 },
    ],
    retries: 2,
  },
  async ({ event, step, attempt: rawAttempt = 0 }) => {
    const parsed = ApplicationDetectEventSchema.safeParse(event.data);
    if (!parsed.success) {
      throw new NonRetriableError(
        `Invalid job/application.detect event: ${parsed.error.issues
          .map((i) => `${i.path.join(".") || "data"}: ${i.message}`)
          .join("; ")}`
      );
    }

    const { applicationId, userId, resumeSessionId } = parsed.data;
    const supabase = createAdminClient();
    const inngestAttempt = typeof rawAttempt === "number" ? rawAttempt : 0;
    const displayAttempt = inngestAttempt + 1;
    let activeDetectSessionId: string | null = resumeSessionId ?? null;
    const reportSubStep = makeSubStepReporter(applicationId);

    const loadResult = await runAutomationStep(
      step,
      "load-application",
      applicationId,
      () => loadDetectContext(supabase, applicationId, userId, displayAttempt),
      () => activeDetectSessionId,
      inngestAttempt
    );

    if (!isAutomationConfigured()) {
      throw new NonRetriableError("Automatic applications are temporarily unavailable.");
    }

    const detectionResult = await runAutomationStep(
      step,
      "scan-form-fields",
      applicationId,
      async (stepAttempt) => {
        // Hard deadline lives INSIDE this step.run so the setTimeout is created
        // and cleared within a single Inngest checkpoint. Placing it outside
        // (wrapping multiple step.run calls) leaks the timer across checkpoints:
        // when the function later suspends at step.waitForEvent, the orphaned
        // timer still fires 15 min later and wrongly marks the run as timeout.
        return executeWithRunDeadline({
          applicationId,
          userId,
          stepId: "scan-form-fields",
          deadlineMs: DETECT_RUN_DEADLINE_MS,
          getSessionId: () => activeDetectSessionId,
          action: async (remainingMs, isTimedOut) => {
            try {
              const result = await detectRequiredFields(
                loadResult.jobUrl,
                async (sessionId) => {
                  activeDetectSessionId = sessionId;
                  if (isTimedOut()) {
                    await releaseBrowserbaseSessionById(sessionId);
                    return;
                  }
                  await updateApplication(applicationId, {
                    browserbase_session_id: sessionId,
                    browserbase_session_url: buildBrowserbaseSessionUrl(sessionId),
                  });
                  await logApplicationEvent(applicationId, userId, "page_opened", "Opened job page.", {
                    stepKey: "detect-page-opened",
                    attempt: stepAttempt,
                  });
                },
                async (phase: CaptchaPhase) => {
                  const captchaMessages: Record<CaptchaPhase, string> = {
                    detected: "CAPTCHA detected",
                    solving: "Browserbase CAPTCHA solver attempted the challenge",
                    solved: "CAPTCHA challenge cleared",
                    not_solved: "CAPTCHA requires manual completion",
                  };
                  await logApplicationEvent(
                    applicationId,
                    userId,
                    `captcha_${phase}`,
                    captchaMessages[phase],
                    { stepKey: `detect-captcha-${phase}`, attempt: stepAttempt }
                  );
                },
                cookieBannerReporter(applicationId, userId, stepAttempt),
                applicationFormReporter(applicationId, userId, stepAttempt),
                {
                  originalUrl: loadResult.originalUrl,
                  platform: loadResult.platform,
                  sessionId: resumeSessionId ?? null,
                  keepSessionOpen: false,
                  keepSessionOpenOnCaptcha: true,
                  continueOnCurrentPage: Boolean(resumeSessionId),
                  timeoutMs: remainingMs,
                  onSubStep: reportSubStep,
                  jobMeta: loadResult.jobMeta,
                }
              );
              await logApplicationEvent(
                applicationId,
                userId,
                "form_detected",
                `Fields detected: ${result.fields.length}`,
                { stepKey: "detect-form-detected", attempt: stepAttempt, fieldCount: result.fields.length }
              );
              return { captchaPaused: false as const, result };
            } catch (err) {
              if (isHumanGateError(err)) {
                return {
                  captchaPaused: true as const,
                  sessionId: activeDetectSessionId,
                  blocker: err.blocker,
                };
              }
              throw err;
            }
          },
        });
      },
      () => activeDetectSessionId,
      inngestAttempt
    );

    if (detectionResult.captchaPaused) {
      const resumed = await waitForHumanGateResume({
        sessionId: detectionResult.sessionId,
        persistPause: async () => {
          await updateApplication(applicationId, {
            status: "missing_info",
            failure_reason: "captcha",
            status_message:
              "Open the live browser to complete the CAPTCHA or sign in. Return here and click Resume to continue on the same page.",
            missing_fields: [],
          });
          await logApplicationEvent(
            applicationId,
            userId,
            "captcha_required",
            "CAPTCHA or login wall detected; waiting for user completion in Watch Live.",
            {
              stepKey: "detect-captcha-pause",
              attempt: displayAttempt,
              blocker: detectionResult.blocker,
            }
          );
        },
        waitForResume: async () => {
          const event = await step.waitForEvent("wait-for-captcha-human", {
            event: CaptchaResolvedEvent.event,
            timeout: "10m",
            match: "data.applicationId",
          });
          if (!event) return false;
          const resolved = CaptchaResolvedEventSchema.safeParse(event.data);
          return resolved.success && resolved.data.userId === userId;
        },
        releaseSession: releaseBrowserbaseSessionById,
        persistTimeout: async () => {
          await updateApplication(applicationId, {
            status: "failed",
            failure_reason: "captcha",
            error_code: "CAPTCHA_REQUIRED",
            status_message:
              "Verification timed out. Please complete the application manually.",
          });
          await refundApplicationCredit(applicationId, userId);
        },
        persistResume: () =>
          updateApplication(applicationId, {
            status: "scanning",
            failure_reason: null,
            status_message: "Resuming scan after verification...",
          }),
        resume: (sessionId) =>
          step.sendEvent("re-emit-detect-after-captcha", {
            id: `detect-${applicationId}-captcha-${Date.now()}`,
            name: ApplicationDetectEvent.name,
            data: ApplicationDetectEventSchema.parse({
              applicationId,
              userId,
              ...(sessionId ? { resumeSessionId: sessionId } : {}),
            }),
          }),
      });
      return resumed
        ? { status: "resumed_after_captcha" }
        : { status: "failed", reason: "captcha_timeout" };
    }

    const scanned = detectionResult.result;

    await runAutomationStep(
      step,
      "save-platform-schema",
      applicationId,
      async () => {
        const domain = extractDomainFromUrl(scanned.applicationUrl);
        const shouldBackfillTitle =
          (!loadResult.jobMeta?.title ||
            loadResult.jobMeta.title.trim().toLowerCase() === "this role") &&
          Boolean(scanned.resolvedJobTitle);
        await updateApplication(applicationId, {
          canonical_apply_url: scanned.applicationUrl,
          ...(shouldBackfillTitle
            ? { job_title: scanned.resolvedJobTitle }
            : {}),
        });
        if (loadResult.platform !== "unsupported") {
          await savePlatformSchema(supabase, loadResult.platform, domain, scanned.fields);
        }
          },
          () => activeDetectSessionId,
          inngestAttempt
        );

        const mapped = await runAutomationStep(
          step,
          "map-profile-answers",
          applicationId,
          async () => {
            const comparison = mapProfileToFields(
              scanned.fields,
              loadResult.profile,
              loadResult.savedAnswers
            );

            // Feature 3 (Part 3B): Generate cover letter ONLY if a detected field is a cover letter or motivation field
            const coverLetterFields = comparison.mappings.filter(
              (m) => isCoverLetterOrMotivationField(m) && !m.value
            );

            if (coverLetterFields.length > 0) {
              try {
                const targetTitle =
                  scanned.resolvedJobTitle ||
                  loadResult.jobMeta?.title ||
                  "this role";
                const targetCompany =
                  loadResult.jobMeta?.company || "the company";
                const letter = await generateCoverLetter(
                  loadResult.profile,
                  loadResult.profile.summary,
                  {
                    title: targetTitle,
                    company: targetCompany,
                  }
                );

                const filledKeys = new Set(
                  coverLetterFields.map((f) => f.fieldKey)
                );
                for (const mapping of comparison.mappings) {
                  if (filledKeys.has(mapping.fieldKey)) {
                    mapping.value = letter;
                    mapping.status = "filled";
                    mapping.source = "llm";
                  }
                }
                comparison.missingFields = comparison.missingFields.filter(
                  (m) => !filledKeys.has(m.fieldKey)
                );

                if (loadResult.jobId) {
                  await supabase.from("cover_letters").upsert(
                    {
                      user_id: userId,
                      job_id: loadResult.jobId,
                      content: letter,
                      source: "ai_apply",
                    },
                    { onConflict: "user_id,job_id" }
                  );
                }
              } catch (clErr) {
                console.warn(
                  "[detectApplicationFields] Cover letter generation failed; continuing apply flow:",
                  getSafeAutomationError(clErr)
                );
              }
            }

            return comparison;
          },
          () => activeDetectSessionId,
          inngestAttempt
        );

        const missing = mapped.missingFields.length > 0;
        await runAutomationStep(
          step,
          "persist-field-mappings",
          applicationId,
          async () => {
            await updateApplication(applicationId, {
              status: missing ? "missing_info" : "ready_to_fill",
              status_message: missing
                ? `${mapped.missingFields.length} required answer(s) needed.`
                : "All required information is ready.",
              detected_fields: scanned.fields,
              field_mappings: mapped.mappings,
              missing_fields: mapped.missingFields,
            });
            await logApplicationEvent(
              applicationId,
              userId,
              missing ? "missing_info_detected" : "ready_to_fill",
              missing ? "Missing required answers." : "Ready for submission.",
              { stepKey: "detect-persist-mappings", attempt: displayAttempt }
            );
          },
          () => activeDetectSessionId,
          inngestAttempt
        );

    const hasMissing = mapped.missingFields.length > 0;

    if (hasMissing) {
      const sessionToRelease = activeDetectSessionId;
      if (sessionToRelease) {
        await step.run("release-session-before-user-info", async () => {
          await releaseBrowserbaseSessionById(sessionToRelease);
        });
        activeDetectSessionId = null;
      }

      const completed = await step.waitForEvent("wait-for-user-info", {
        event: InfoCompletedEvent.event,
        timeout: "24h",
        match: "data.applicationId",
      });
      if (!completed) {
        await updateApplication(applicationId, {
          status: "cancelled",
          status_message: "Waiting for your input timed out.",
        });
        await refundApplicationCredit(applicationId, userId);
        return { status: "cancelled" };
      }

      const completedData = InfoCompletedEventSchema.safeParse(completed.data);
      if (!completedData.success || completedData.data.userId !== userId) {
        throw new NonRetriableError("The application answer event is invalid.");
      }

      const { data: resumedApp, error: reloadErr } = await supabase
        .from("job_applications")
        .select("status, field_mappings")
        .eq("id", applicationId)
        .eq("user_id", userId)
        .maybeSingle();

      if (reloadErr || !resumedApp) {
        throw new NonRetriableError("Could not reload application after receiving user answers.");
      }

      await logApplicationEvent(
        applicationId,
        userId,
        "ready_to_fill",
        "Missing information received. Ready for submission.",
        { stepKey: "detect-resume-after-user-info", attempt: 1 }
      );
    }

    await step.sendEvent("emit-submit-job-application", {
      id: `submit-${applicationId}-pass-0`,
      name: ApplicationSubmitEvent.name,
      data: ApplicationSubmitEventSchema.parse({ applicationId, userId, pass: 0 }),
    });

    return { status: "ready_to_fill", dispatchedSubmit: true };
  }
);

// ─── Function 2: detect-application-fields (failure) ─────────────────────────

export const detectApplicationFieldsFailure = inngest.createFunction(
  {
    id: "detect-application-fields-failure",
    name: "detect-application-fields (failure)",
    triggers: [
      {
        event: "inngest/function.failed",
        if: 'event.data.function_id == "jobbuddy-detect-application-fields"',
      },
    ],
  },
  async ({ event }) => {
    const errObj =
      typeof event.data === "object" && event.data !== null && "error" in event.data
        ? (event.data as { error: unknown }).error
        : new Error("detect-application-fields failed");
    return handleInngestFunctionFailure({
      eventData: event.data,
      error: errObj,
      sourceFunctionId: "detect-application-fields",
    });
  }
);

// ─── Function 3: submit-job-application ──────────────────────────────────────

export const submitJobApplication = inngest.createFunction(
  {
    id: "submit-job-application",
    name: "submit-job-application",
    triggers: [{ event: ApplicationSubmitEvent }],
    concurrency: [
      { limit: 1, key: "event.data.userId" },
      { limit: 3 },
    ],
    retries: 2,
  },
  async ({ event, step, attempt: rawAttempt = 0 }) => {
    const parsed = ApplicationSubmitEventSchema.safeParse(event.data);
    if (!parsed.success) {
      throw new NonRetriableError(
        `Invalid job/application.submit event: ${parsed.error.issues
          .map((i) => `${i.path.join(".") || "data"}: ${i.message}`)
          .join("; ")}`
      );
    }

    const {
      applicationId,
      userId,
      pass = 0,
      resumeSessionId,
      resumeAfterSubmit = false,
    } = parsed.data;
    const supabase = createAdminClient();
    const inngestAttempt = typeof rawAttempt === "number" ? rawAttempt : 0;
    const displayAttempt = inngestAttempt + 1;
    let activeSubmitSessionId: string | null = resumeSessionId ?? null;
    const reportSubStep = makeSubStepReporter(applicationId);

    const ctx = await runAutomationStep(
      step,
      "load-submit-context",
      applicationId,
      () => loadSubmitContext(supabase, applicationId, userId, pass, displayAttempt),
      () => activeSubmitSessionId,
      inngestAttempt
    );

    const fillOutcome = await runAutomationStep(
      step,
      `fill-form-${pass + 1}`,
      applicationId,
      async (stepAttempt) => {
        // Hard deadline lives INSIDE this step.run so the setTimeout is created
        // and cleared within a single Inngest checkpoint (see detect fix above).
        return executeWithRunDeadline({
          applicationId,
          userId,
          stepId: `fill-form-${pass + 1}`,
          deadlineMs: SUBMIT_RUN_DEADLINE_MS,
          getSessionId: () => activeSubmitSessionId,
          action: async (remainingMs, isTimedOut) => {
            if (!ctx.profile.resume?.storage_path) {
              throw new NonRetriableError("Upload a résumé to your Profile before applying.");
            }
            const { data: signedResume, error: signedErr } = await supabase.storage
              .from("resumes")
              .createSignedUrl(ctx.profile.resume.storage_path, 300);
            if (signedErr || !signedResume?.signedUrl) {
              throw new Error("Could not access uploaded résumé.");
            }

            const profileSummary = [ctx.profile.full_name, ctx.profile.summary]
              .filter(Boolean)
              .join("\n");

            // Hotfix 4: on Inngest retry (attempt > 0) reuse the existing
            // Browserbase session if it is still RUNNING; otherwise a fresh
            // session is created automatically by createAutomationSession.
            const retrySessionId =
              resumeSessionId ??
              (inngestAttempt > 0 ? (ctx.existingSessionId ?? null) : null);

            // Hotfix 4: build the set of field keys already verified so the
            // filler can skip them on retry.
            const verifiedFieldKeys = new Set(
              Object.entries(ctx.filledFields)
                .filter(([, ok]) => ok)
                .map(([k]) => k)
            );

            // Hotfix 4: accumulate filled fields locally so we can persist the
            // updated map after each fill without a read-modify-write race.
            const localFilledFields: Record<string, boolean> = { ...ctx.filledFields };

            try {
              const result = await fillApplicationForm({
                url: ctx.applyUrl,
                fallbackUrl: ctx.fallbackUrl,
                platform: ctx.platform,
                jobMeta: ctx.jobMeta,
                fields: ctx.fields,
                mappings: ctx.mappings,
                resumeUrl: signedResume.signedUrl,
                profileSummary,
                dryRun: isDryRun(),
                sessionId: retrySessionId,
                keepSessionOpen: false,
                keepSessionOpenOnCaptcha: true,
                continueOnCurrentPage: Boolean(resumeSessionId),
                continueAfterSubmit: resumeAfterSubmit,
                timeoutMs: remainingMs,
                onSubStep: reportSubStep,
                onSessionCreated: async (sessionId) => {
                  activeSubmitSessionId = sessionId;
                  if (isTimedOut()) {
                    await releaseBrowserbaseSessionById(sessionId);
                    return;
                  }
                  await updateApplication(applicationId, {
                    browserbase_session_id: sessionId,
                    browserbase_session_url: buildBrowserbaseSessionUrl(sessionId),
                  });
                  await logApplicationEvent(
                    applicationId,
                    userId,
                    "session_started",
                    "New Browserbase session opened for submit.",
                    { stepKey: `submit-session-${pass}`, attempt: stepAttempt }
                  );
                },
                onCookieBanner: cookieBannerReporter(applicationId, userId, stepAttempt),
                onApplicationForm: applicationFormReporter(applicationId, userId, stepAttempt),
                onCaptchaEvent: async (phase) => {
                  const captchaMessages: Record<CaptchaPhase, string> = {
                    detected: "CAPTCHA detected",
                    solving: "Browserbase CAPTCHA solver attempted the challenge",
                    solved: "CAPTCHA challenge cleared",
                    not_solved: "CAPTCHA requires manual completion",
                  };
                  await logApplicationEvent(
                    applicationId,
                    userId,
                    `captcha_${phase}`,
                    captchaMessages[phase],
                    { stepKey: `submit-captcha-${phase}`, attempt: stepAttempt }
                  );
                },
                verifiedFieldKeys,
                onFieldFilled: async (fieldKey, succeeded) => {
                  localFilledFields[fieldKey] = succeeded;
                  await updateApplication(applicationId, {
                    filled_fields: localFilledFields,
                  });
                },
              });
              return { captchaPaused: false as const, result };
            } catch (error) {
              if (isHumanGateError(error)) {
                return {
                  captchaPaused: true as const,
                  sessionId: activeSubmitSessionId,
                  blocker: error.blocker,
                  resumeAfterSubmit: error.afterSubmit,
                };
              }
              throw error;
            }
          },
        });
      },
      () => activeSubmitSessionId,
      inngestAttempt
    );

    if (fillOutcome.captchaPaused) {
      const resumed = await waitForHumanGateResume({
        sessionId: fillOutcome.sessionId,
        persistPause: async () => {
          await updateApplication(applicationId, {
            status: "missing_info",
            failure_reason: "captcha",
            status_message:
              "Open the live browser to complete the CAPTCHA or sign in. Return here and click Resume to continue on the same page.",
            missing_fields: [],
          });
          await logApplicationEvent(
            applicationId,
            userId,
            "captcha_required",
            "CAPTCHA or login wall detected during form filling; waiting for user completion in Watch Live.",
            {
              stepKey: `submit-captcha-pause-${pass}`,
              attempt: displayAttempt,
              blocker: fillOutcome.blocker,
            }
          );
        },
        waitForResume: async () => {
          const event = await step.waitForEvent("wait-for-captcha-human", {
            event: CaptchaResolvedEvent.event,
            timeout: "10m",
            match: "data.applicationId",
          });
          if (!event) return false;
          const resolved = CaptchaResolvedEventSchema.safeParse(event.data);
          return resolved.success && resolved.data.userId === userId;
        },
        releaseSession: releaseBrowserbaseSessionById,
        persistTimeout: async () => {
          await updateApplication(applicationId, {
            status: "failed",
            failure_reason: "captcha",
            error_code: "CAPTCHA_REQUIRED",
            status_message:
              "Verification timed out. Please complete the application manually.",
          });
          await refundApplicationCredit(applicationId, userId);
        },
        persistResume: () =>
          updateApplication(applicationId, {
            status: "in_progress",
            failure_reason: null,
            status_message: "Resuming form filling after verification...",
          }),
        resume: async (sessionId) => {
          await step.sendEvent("re-emit-submit-after-captcha", {
            id: `submit-${applicationId}-pass-${pass}-captcha-${Date.now()}`,
            name: ApplicationSubmitEvent.name,
            data: ApplicationSubmitEventSchema.parse({
              applicationId,
              userId,
              pass,
              ...(sessionId ? { resumeSessionId: sessionId } : {}),
              ...(fillOutcome.resumeAfterSubmit ? { resumeAfterSubmit: true } : {}),
            }),
          });
        },
      });
      return resumed
        ? { status: "resumed_after_captcha" }
        : { status: "failed", reason: "captcha_timeout" };
    }

    const fillResult = fillOutcome.result;

    if (!fillResult.success && fillResult.unresolvedFields.length > 0) {
      if (pass < MAX_MISSING_INFO_PASSES) {
        const missingMappings: FieldMapping[] = fillResult.unresolvedFields.map((field) => ({
          fieldKey: field.key,
          label: field.label,
          fieldType: field.type,
          category: field.category ?? undefined,
          profileKey: null,
          value: null,
          source: "none",
          status: "missing",
          required: true,
          options: field.options ?? undefined,
          missing: true,
        }));

        await updateApplication(applicationId, {
          status: "missing_info",
          status_message: `${missingMappings.length} required answer(s) need your input.`,
          missing_fields: missingMappings,
        });

        await logApplicationEvent(
          applicationId,
          userId,
          "missing_info_detected",
          `${missingMappings.length} late required answer(s) need your input.`,
          {
            stepKey: `submit-late-missing-info-${pass}`,
            missingCount: missingMappings.length,
            missingFieldLabels: missingMappings.map((m) => m.label),
          }
        );

        const sessionToRelease = activeSubmitSessionId;
        if (sessionToRelease) {
          await step.run(`release-submit-session-before-late-info-${pass}`, async () => {
            await releaseBrowserbaseSessionById(sessionToRelease);
          });
          activeSubmitSessionId = null;
        }

        const lateAnswers = await step.waitForEvent(`wait-for-late-info-${pass}`, {
          event: InfoCompletedEvent.event,
          timeout: "24h",
          match: "data.applicationId",
        });

        if (!lateAnswers) {
          await updateApplication(applicationId, {
            status: "cancelled",
            status_message: "Waiting for your input timed out.",
          });
          await refundApplicationCredit(applicationId, userId);
          return { status: "cancelled", message: "User input timed out." };
        }

        await step.sendEvent(`re-emit-submit-pass-${pass + 1}`, {
          id: `submit-${applicationId}-pass-${pass + 1}`,
          name: ApplicationSubmitEvent.name,
          data: ApplicationSubmitEventSchema.parse({
            applicationId,
            userId,
            pass: pass + 1,
          }),
        });

        return { status: "missing_info", waitingForPass: pass + 1 };
      }

      throw new NonRetriableError(
        fillResult.error ?? "The application form could not be completed safely."
      );
    }

    if (fillResult.dryRun) {
      const msg = "Dry run finished: form filled, not submitted";
      await updateApplication(applicationId, { status: "dry_run", status_message: msg });
      await logApplicationEvent(applicationId, userId, "dry_run_completed", msg, {
        stepKey: "submit-dry-run",
      });
      return { status: "dry_run", submitted: false };
    }

    if (!fillResult.submitted) {
      throw new NonRetriableError(
        fillResult.error ?? "The job site did not confirm submission."
      );
    }

    const submittedMsg = "Application submitted successfully.";
    await updateApplication(applicationId, {
      status: "submitted",
      tracker_stage: "submitted",
      status_message: submittedMsg,
    });
    await logApplicationEvent(applicationId, userId, "application_submitted", submittedMsg, {
      stepKey: "submit-confirmed",
      confirmed: true,
      confirmationText: fillResult.confirmationText ?? null,
      confirmationUrl: fillResult.confirmationUrl ?? null,
      referenceNumber: fillResult.referenceNumber ?? null,
      sessionReplayUrl: activeSubmitSessionId
        ? buildBrowserbaseSessionUrl(activeSubmitSessionId)
        : null,
    });
    return { status: "submitted", submitted: true };
  }
);

// ─── Function 4: submit-job-application (failure) ────────────────────────────

export const submitJobApplicationFailure = inngest.createFunction(
  {
    id: "submit-job-application-failure",
    name: "submit-job-application (failure)",
    triggers: [
      {
        event: "inngest/function.failed",
        if: 'event.data.function_id == "jobbuddy-submit-job-application"',
      },
    ],
  },
  async ({ event }) => {
    const errObj =
      typeof event.data === "object" && event.data !== null && "error" in event.data
        ? (event.data as { error: unknown }).error
        : new Error("submit-job-application failed");
    return handleInngestFunctionFailure({
      eventData: event.data,
      error: errObj,
      sourceFunctionId: "submit-job-application",
    });
  }
);

/** Compatibility alias for existing event callers. */
export const detectFieldsJob = detectApplicationFields;

// ─── Function 5: sweep-orphaned-sessions (cron) ───────────────────────────────

/**
 * Hotfix 4: sweeper cron that releases Browserbase sessions left open by
 * failed/finished function runs.  Runs every 10 minutes and targets
 * applications in a terminal state whose session ID was never cleared.
 */
export const sweepOrphanedSessions = inngest.createFunction(
  {
    id: "sweep-orphaned-sessions",
    name: "Sweep orphaned Browserbase sessions",
    triggers: [{ cron: "*/10 * * * *" }],
  },
  async () => {
    const supabase = createAdminClient();
    const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();

    const { data: stale } = await supabase
      .from("job_applications")
      .select("id, browserbase_session_id")
      .not("browserbase_session_id", "is", null)
      .in("status", ["failed", "submitted", "dry_run", "cancelled"])
      .lt("updated_at", cutoff);

    if (!stale?.length) return { released: 0 };

    let released = 0;
    for (const app of stale) {
      if (!app.browserbase_session_id) continue;
      try {
        await releaseBrowserbaseSessionById(app.browserbase_session_id as string);
        await supabase
          .from("job_applications")
          .update({ browserbase_session_id: null })
          .eq("id", app.id);
        released++;
      } catch {
        // Ignore individual failures — session may already be released.
      }
    }

    return { released };
  }
);

// ─── Function 6: analyze-resume-ats ───────────────────────────────────────────

export const analyzeResumeAts = inngest.createFunction(
  {
    id: "analyze-resume-ats",
    name: "Analyze Resume ATS Score",
    triggers: [{ event: ResumeAtsAnalyzeEvent }],
    retries: 1,
  },
  async ({ event, step }) => {
    const parsed = ResumeAtsAnalyzeEventSchema.safeParse(event.data);
    if (!parsed.success) {
      throw new NonRetriableError("Invalid resume/ats.analyze event payload.");
    }
    const { resumeId, userId } = parsed.data;
    const score = await step.run("score-resume-ats", async () => {
      return analyzeAndSaveResumeAts(resumeId, userId);
    });
    return { ok: true, overall: score.overall };
  }
);

/** Functions served by app/api/inngest/route.ts. */
export const functions = [
  // temporarily disabled, re-enable before production: sweepOrphanedSessions,
  analyzeResumeAts,
  applyRun,
];
