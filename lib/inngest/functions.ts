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
  BlockerDetectedError,
  AutomationFormNotFoundError,
  type CaptchaPhase,
  type CookieBannerOutcome,
  type ApplicationFormReporter,
} 
from "@/lib/automation/browser";
import { cookieBannerTimelineMessage } from "@/lib/automation/dismissCookieBanner";
import type { BlockerType } from "@/lib/automation/guardrails";
import {
  AUTOMATION_ERROR_MESSAGES,
  NON_RETRIABLE_AUTOMATION_CODES,
  classifyAutomationFailure,
  getAutomationTechnicalMessage,
  getSafeAutomationError,
  isTransientAutomationFailure,
  type AutomationErrorCode,
} from "@/lib/automation/failure";
import {
  extractDomainFromUrl,
  savePlatformSchema,
} from "@/lib/automation/platform-schemas";
import {
  mapProfileToFields,
  getSafeMappingSummary,
} from "@/lib/applications/mapProfileToFields";
import { buildBrowserbaseSessionUrl } from "@/lib/applications/browserbase-url";
import {
  attachSession,
  finishRun,
  pauseRunForUser,
  patchRun,
  startRun,
} from "@/lib/applications/runs";
import { createStepRecorder } from "@/lib/automation/runSteps";
import {
  assertTransition,
  InvalidStateTransitionError,
  type ApplicationStatus,
} from "@/lib/applications/stateMachine";
import {
  ApplyRequestedEvent,
  ApplyRequestedEventSchema,
  InfoCompletedEvent,
  InfoCompletedEventSchema,
} from "@/lib/inngest/events";
import { isDryRun } from "@/lib/automation/form-filler";
import { refundApplicationCredit as refundReservedApplicationCredit } from "@/lib/applications/credits";
import type {
  ApplyProfileSnapshot,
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
  const { error } = await supabase
    .from("job_applications")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", applicationId);

  if (error) {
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

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function runAutomationStep<T>(
  step: InngestStepRunner,
  stepId: string,
  applicationId: string,
  action: (attempt: number) => Promise<T>
): Promise<T> {
  const output = await step.run(stepId, async () => {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const result = await action(attempt);
        if (attempt > 1) {
          await updateApplication(applicationId, {
            error_code: null,
            failed_step: null,
            error_log: null,
            attempt_count: attempt,
          });
        }
        return result;
      } catch (error: unknown) {
        const blocker = getBlocker(error);
        const errorCode: AutomationErrorCode = classifyAutomationFailure(
          error,
          stepId,
          blocker
        );
        const diagnostic = getSafeAutomationError(error);
        const retryable =
          !(error instanceof AutomationFormNotFoundError) &&
          !(error instanceof NonRetriableError) &&
          !NON_RETRIABLE_AUTOMATION_CODES.has(errorCode) &&
          blocker !== "captcha" &&
          blocker !== "job_closed" &&
          blocker !== "not_found" &&
          isTransientAutomationFailure(error);

        console.error("[applyToJob] automation step failed", {
          stepId,
          attempt,
          errorCode,
          model: getConfiguredStagehandModel(),
          ...diagnostic,
        });

        try {
          await updateApplication(applicationId, {
            error_code: errorCode,
            failed_step: stepId,
            attempt_count: attempt,
            error_log: `${diagnostic.name}: ${diagnostic.message}`,
          });
        } catch (persistError: unknown) {
          console.error("[applyToJob] could not persist sanitized step failure", {
            stepId,
            attempt,
            ...getSafeAutomationError(persistError),
          });
        }

        if (!retryable || attempt === maxAttempts) {
          throw new NonRetriableError(AUTOMATION_ERROR_MESSAGES[errorCode]);
        }
        await wait(500 * attempt);
      }
    }
    throw new NonRetriableError("The automation step did not complete.");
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
      const technicalMessage =
        application.error_log ??
        `${diagnostic.name}: ${getAutomationTechnicalMessage(error)}`;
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

    /*
     * Phase 1: open the run checkpoint before any browser work. The run holds
     * the plan, filled/missing fields and the Browserbase replay link, so a
     * failure at any later step stays inspectable and resumable.
     */
    const run = await startRun({
      applicationId,
      userId,
      jobUrl: loadResult.canonicalApplyUrl || loadResult.jobUrl,
      platform: loadResult.platform,
      resumeJson: loadResult.profile,
      resumePdfPath: loadResult.profile.resume?.storage_path ?? null,
    });

    /*
     * Phase 2: every browser action is logged as a numbered step against this
     * run (50-step cap), so the run is auditable and cannot loop forever.
     */
    const stepLog = createStepRecorder(
      { id: run.id, application_id: run.application_id, user_id: run.user_id },
      logApplicationEvent
    );

    const detectionResult = await runAutomationStep(
      step,
      "scan-form-fields",
      applicationId,
      async (attempt) => {
        const result = await detectRequiredFields(
          loadResult.canonicalApplyUrl || loadResult.jobUrl,
          async (sessionId) => {
          const replayUrl = buildBrowserbaseSessionUrl(sessionId);
          await updateApplication(applicationId, {
            browserbase_session_id: sessionId,
            browserbase_session_url: replayUrl,
          });
          await attachSession(run.id, sessionId, replayUrl);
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
    await stepLog.record({
      node: "browser_actor",
      action: "scroll-and-scan-form-fields",
      result: `${fields.length} interactive form field(s) collected after scrolling the page`,
      observation: `Fresh DOM scan of ${detectionResult.applicationUrl} returned ${fields.length} interactive field(s)`,
      captureCheckpoint: true,
      ok: fields.length > 0,
    });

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

    /*
     * Planner node: turn the field comparison into the checklist this run has
     * to satisfy. A run is not complete until every checklist item is verified.
     */
    const planChecklist = comparison.mappings.map((mapping) => ({
      fieldKey: mapping.fieldKey,
      label: mapping.label,
      fieldType: mapping.fieldType,
      required: mapping.required ?? false,
      requiresUserInput: mapping.value === null,
      done: false,
    }));
    await patchRun(run.id, {
      current_step: "planner",
      plan_checklist: planChecklist,
      missing_fields: comparison.missingFields,
    });
    await stepLog.record({
      node: "planner",
      action: "build-plan-checklist",
      result: `Planned ${planChecklist.length} question(s); ${comparison.missingFields.length} need the user`,
      observation: `Profile mapped ${comparison.mappings.length - comparison.missingFields.length}/${comparison.mappings.length} question(s)`,
    });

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
      /*
       * AskUser node: pause and keep the checkpoint. The run stays open as
       * `awaiting_user`, so the saved answers resume this same run instead of
       * starting a brand new one.
       */
      await pauseRunForUser(run.id, comparison.missingFields);
      await stepLog.record({
        node: "ask_user",
        action: "pause-for-missing-fields",
        result: `Waiting for ${comparison.missingFields.length} answer(s) from the user`,
        observation: comparison.missingFields.map((mapping) => mapping.label).join(", "),
      });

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
      await patchRun(run.id, { status: "running", current_step: "browser_actor" });
      await stepLog.record({
        node: "ask_user",
        action: "resume-with-user-answers",
        result: "Answers saved to the profile; resuming the run",
      });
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
    let finalResult: Awaited<ReturnType<typeof fillApplicationForm>> | null = null;

    for (let pass = 0; pass < 3; pass += 1) {
      await updateApplication(applicationId, {
        status: "in_progress",
        status_message: pass === 0
          ? "Filling the application form."
          : "Resuming the form with your answers.",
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
          onSessionCreated: async (sessionId) => {
            const replayUrl = buildBrowserbaseSessionUrl(sessionId);
            await updateApplication(applicationId, {
              browserbase_session_id: sessionId,
              browserbase_session_url: replayUrl,
            });
            await attachSession(run.id, sessionId, replayUrl);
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

      /* BrowserActor node: one logged step per field, each with its outcome. */
      for (const entry of fillResult.logs) {
        await stepLog.record({
          node: "browser_actor",
          action: `${entry.success ? "fill" : "fill-failed"} "${entry.label}"`,
          result: entry.success
            ? `set via ${entry.strategy}`
            : entry.error ?? "could not be completed",
          observation: `${entry.fieldType} control observed in a fresh scan before acting`,
          ok: entry.success,
        });
      }

      /*
       * Verifier node: only fields whose read-back succeeded count as filled.
       * Nothing downstream may assume a field landed without that proof.
       */
      const filledKeys = new Set(
        fillResult.logs.filter((entry) => entry.success).map((entry) => entry.fieldKey)
      );
      const confirmedFields = Object.fromEntries(
        mappings
          .filter((mapping) => mapping.value !== null && filledKeys.has(mapping.fieldKey))
          .map((mapping) => [mapping.fieldKey, mapping.value])
      );
      await patchRun(run.id, { current_step: "verifier", filled_fields: confirmedFields });
      await stepLog.record({
        node: "verifier",
        action: "verify-filled-fields",
        result: `${filledKeys.size}/${fillResult.logs.length} field(s) confirmed by read-back`,
        ok: fillResult.logs.every((entry) => entry.success),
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

      await pauseRunForUser(run.id, missingMappings);
      await stepLog.record({
        node: "ask_user",
        action: "pause-for-late-missing-fields",
        result: `Waiting for ${missingMappings.length} answer(s) surfaced by the fill pass`,
        observation: missingMappings.map((mapping) => mapping.label).join(", "),
      });

      const lateAnswers = await step.waitForEvent(`wait-for-late-info-${pass + 1}`, {
        event: InfoCompletedEvent.event,
        timeout: "24h",
        match: "data.applicationId",
      });
      if (!lateAnswers) {
        const timeoutMessage = "Waiting for your input timed out.";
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
        return { status: "cancelled", message: timeoutMessage };
      }

      const lateAnswersData = InfoCompletedEventSchema.safeParse(lateAnswers.data);
      if (!lateAnswersData.success || lateAnswersData.data.userId !== userId) {
        throw new NonRetriableError("The application answer event is invalid.");
      }
      const { data: resumedApplication, error: reloadError } = await supabase
        .from("job_applications")
        .select("status, field_mappings")
        .eq("id", applicationId)
        .eq("user_id", userId)
        .maybeSingle();
      if (reloadError) throw new Error(`Could not reload saved answers: ${reloadError.message}`);
      if (!resumedApplication || resumedApplication.status !== "ready_to_fill") {
        throw new NonRetriableError("Saved answers are not ready to resume this application.");
      }
      mappings = (resumedApplication.field_mappings ?? []) as FieldMapping[];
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
      await patchRun(run.id, { current_step: "submitter" });
      await stepLog.record({
        node: "submitter",
        action: "stop-before-submit-dry-run",
        result: "Dry run: every field verified, submission intentionally skipped",
        captureCheckpoint: true,
      });
      await stepLog.flush();
      await finishRun(run.id, "completed");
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
      status_message: submittedMessage,
    });

    /* Submitter node: the form went out; record the action itself. */
    await patchRun(run.id, { current_step: "submitter" });
    await stepLog.record({
      node: "submitter",
      action: "submit-application",
      result: "Application form submitted",
      captureCheckpoint: true,
    });

    /*
     * Confirmer node: success is only claimed with concrete proof captured
     * from the page — a confirmation message, never the absence of an error.
     */
    const confirmationProof = finalResult.confirmationText?.trim() ?? null;
    await patchRun(run.id, { current_step: "confirmer" });
    await stepLog.record({
      node: "confirmer",
      action: "capture-confirmation-proof",
      result: confirmationProof
        ? `Confirmation captured: "${confirmationProof.slice(0, 160)}"`
        : "Confirmation page reached without explicit text",
      observation: confirmationProof ?? "The site did not expose confirmation text",
      captureCheckpoint: true,
    });
    await stepLog.flush();
    await finishRun(run.id, "completed");

    await logApplicationEvent(
      applicationId,
      userId,
      "application_submitted",
      submittedMessage,
      { confirmed: true, confirmationText: confirmationProof }
    );
    return { status: "submitted", submitted: true, message: submittedMessage };
  }
);

/** Compatibility alias for existing event callers. */
export const detectFieldsJob = applyToJob;

/** Functions served by app/api/inngest/route.ts. */
export const functions = [applyToJob];
