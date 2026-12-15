/**
 * @file app/api/applications/route.ts
 * Application management API (Phase 6, Part 1 & 2).
 *
 * GET  - Fetch all applications for the authenticated user.
 * POST - Queue a new application attempt, enforce rate & plan limits, and trigger `applyToJob`.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest/client";
import { resolveApplyUrl } from "@/lib/automation/resolveApplyUrl";
import { isJobDead } from "@/lib/jobs/liveness";
import type { Platform } from "@/lib/jobs/types";
import {
  refundApplicationCredit,
  reserveApplicationCredit,
} from "@/lib/applications/credits";
import {
  DAILY_APPLY_LIMITS,
  getDailyLimitUpgradeMessage,
} from "@/lib/applications/plans";
import { resolveEffectivePlan } from "@/lib/stripe/client";
import { ApplyStartEvent } from "@/lib/inngest/events";
import { MATCH_THRESHOLD } from "@/config/match";
import { checkUserProfileCompleteness, APPLY_MIN_COMPLETENESS } from "@/lib/profile/completeness";
import { applyStartEventId } from "@/lib/apply/eventIds";

const CreateApplicationSchema = z.object({
  jobId: z.string().uuid("jobId must be a valid UUID"),
  idempotencyKey: z.string().uuid("idempotencyKey must be a valid UUID"),
  confirmLowMatch: z.boolean().optional(),
}).strict();

type ApplicationErrorCode =
  | "NO_CREDITS"
  | "NO_RESUME"
  | "ALREADY_APPLIED"
  | "JOB_NOT_FOUND"
  | "UNSUPPORTED_PLATFORM"
  | "LOW_MATCH_CONFIRM_REQUIRED"
  | "PROFILE_INCOMPLETE"
  | "INVALID_REQUEST"
  | "UNAUTHENTICATED"
  | "INTERNAL_ERROR";

function applicationErrorResponse(
  code: ApplicationErrorCode,
  message: string,
  status: number,
  debug?: string,
  extra: Record<string, unknown> = {}
) {
  return NextResponse.json(
    {
      ok: false,
      code,
      error: message,
      ...extra,
      ...(process.env.NODE_ENV !== "production" && debug ? { debug } : {}),
    },
    { status }
  );
}

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const { data: applications, error } = await supabase
      .from("job_applications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, applications: applications ?? [] });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Server error",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let applicationId: string | null = null;
  let userId: string | null = null;
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return applicationErrorResponse(
        "UNAUTHENTICATED",
        "Please sign in before starting an automatic application.",
        401,
        authError?.message
      );
    }
    userId = user.id;
    const admin = createAdminClient();

    const body = await request.json().catch(() => null);
    const parsed = CreateApplicationSchema.safeParse(body);
    if (!parsed.success) {
      return applicationErrorResponse(
        "INVALID_REQUEST",
        "Choose a valid job before starting an automatic application.",
        400,
        parsed.error.issues.map((issue) => issue.message).join("; ")
      );
    }

    const { jobId, idempotencyKey, confirmLowMatch } = parsed.data;

    const { data: idempotentApplication, error: idempotencyError } = await admin
      .from("job_applications")
      .select("id, status")
      .eq("user_id", user.id)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (idempotencyError) {
      return applicationErrorResponse(
        "INTERNAL_ERROR",
        "We couldn't check this application request. Please try again.",
        500,
        idempotencyError.message
      );
    }
    if (idempotentApplication) {
      return NextResponse.json({
        ok: true,
        applicationId: idempotentApplication.id,
        status: idempotentApplication.status,
        reused: true,
      });
    }

    // Check if user already applied to this job (avoid duplicate applications)
    const { data: existingApp, error: duplicateError } = await admin
      .from("job_applications")
      .select("id, status")
      .eq("user_id", user.id)
      .eq("job_id", jobId)
      .not("status", "in", '("failed","cancelled")')
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (duplicateError) throw duplicateError;
    if (existingApp) {
      return applicationErrorResponse(
        "ALREADY_APPLIED",
        "You already have an active application for this job.",
        409,
        undefined,
        { applicationId: existingApp.id, status: existingApp.status }
      );
    }

    // Fetch the job
    const { data: job, error: jobError } = await supabase
      .from("jobs_cache")
      .select("id, platform, job_url, url, source_url, title, company, match_score")
      .eq("id", jobId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (jobError || !job) {
      return applicationErrorResponse(
        "JOB_NOT_FOUND",
        "This job is no longer available. Refresh the Jobs page and try again.",
        404,
        jobError?.message
      );
    }

    // Server-side Auto-Apply Match Guard (Feature 1 - Part 1B)
    const { data: aiMatch } = await supabase
      .from("job_match_scores")
      .select("score")
      .eq("user_id", user.id)
      .eq("job_id", jobId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const effectiveMatchScore = aiMatch?.score ?? job.match_score ?? 0;
    if (effectiveMatchScore < MATCH_THRESHOLD && confirmLowMatch !== true) {
      return applicationErrorResponse(
        "LOW_MATCH_CONFIRM_REQUIRED",
        `Low match (${effectiveMatchScore}%). Confirmation required before automatic apply.`,
        409,
        undefined,
        { score: effectiveMatchScore, threshold: MATCH_THRESHOLD }
      );
    }

    const jobUrl = job.job_url || job.url;
    if (!jobUrl) {
      return applicationErrorResponse(
        "INVALID_REQUEST",
        "This job does not have an application link. You can apply manually from the listing.",
        400
      );
    }

    const platform = job.platform as Platform;
    if (!["greenhouse", "lever", "workable", "wellfound"].includes(platform)) {
      return applicationErrorResponse(
        "UNSUPPORTED_PLATFORM",
        "This job platform is not supported for automatic applications yet.",
        400
      );
    }
    const canonicalApplyUrl = resolveApplyUrl({
      platform,
      jobUrl,
      sourceUrl: job.source_url,
    });

    // Preflight liveness: catch a removed posting (404/410) here so we never
    // reserve a credit or queue an Inngest run that is guaranteed to fail.
    // Fails open on network errors so a live job is never blocked.
    const liveness = await isJobDead([canonicalApplyUrl, jobUrl]);
    if (liveness.dead) {
      return applicationErrorResponse(
        "JOB_NOT_FOUND",
        "This job posting is no longer available. The employer appears to have removed it.",
        410,
        `preflight_http_${liveness.status ?? "unknown"}`,
        { jobClosed: true }
      );
    }

    // Profile Completeness Gating: block AI apply until required fields are
    // present and the profile clears the apply threshold (currently 80%).
    const completeness = await checkUserProfileCompleteness(user.id);
    if (!completeness.canApply) {
      return applicationErrorResponse(
        "PROFILE_INCOMPLETE",
        `Please complete your profile (at least ${APPLY_MIN_COMPLETENESS}% with all required fields) before starting an automatic application.`,
        403,
        undefined,
        {
          redirectUrl: "/dashboard/profile",
          missingFields: completeness.missingFields,
        }
      );
    }

    const { data: resume, error: resumeError } = await supabase
      .from("resumes")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (resumeError) {
      return applicationErrorResponse(
        "INTERNAL_ERROR",
        "We couldn't check your resume. Please try again.",
        500,
        resumeError.message
      );
    }
    if (!resume) {
      return applicationErrorResponse(
        "NO_RESUME",
        "Upload a resume before starting an automatic application.",
        400
      );
    }

    // Plan & Daily Apply Limits
    const subscriptionRes = await supabase
      .from("subscriptions")
      .select("plan, status")
      .eq("user_id", user.id)
      .maybeSingle();

    if (subscriptionRes.error) {
      return applicationErrorResponse(
        "INTERNAL_ERROR",
        "We couldn't verify your application plan. Please try again.",
        500,
        subscriptionRes.error.message
      );
    }

    const plan = resolveEffectivePlan(
      subscriptionRes.data?.plan,
      subscriptionRes.data?.status
    );
    const limit = DAILY_APPLY_LIMITS[plan];
    const usageDate = new Date().toISOString().slice(0, 10);

    /*
     * Insert first so the database can bind the quota reservation/refund to
     * this exact attempt. The reservation RPC atomically enforces the limit.
     */
    const { data: application, error: insertError } = await admin
      .from("job_applications")
      .insert({
        user_id: user.id,
        job_id: job.id,
        platform,
        job_url: jobUrl,
        canonical_apply_url: canonicalApplyUrl,
        job_title: job.title,
        company: job.company,
        status: "queued",
        status_message: "Application queued for AI scan.",
        idempotency_key: idempotencyKey,
      })
      .select("id")
      .single();

    if (insertError || !application?.id) {
      if (insertError?.code === "23505") {
        const { data: racedApplication } = await admin
          .from("job_applications")
          .select("id, status")
          .eq("user_id", user.id)
          .eq("idempotency_key", idempotencyKey)
          .maybeSingle();
        if (racedApplication) {
          return NextResponse.json({
            ok: true,
            applicationId: racedApplication.id,
            status: racedApplication.status,
            reused: true,
          });
        }
      }
      console.error("[api/applications] insert failed:", insertError?.message);
      return applicationErrorResponse(
        "INTERNAL_ERROR",
        "We couldn't create your application. Please try again.",
        500,
        insertError?.message
      );
    }
    applicationId = application.id;

    const creditReserved = await reserveApplicationCredit({
      applicationId: application.id,
      userId: user.id,
      usageDate,
      dailyLimit: limit,
    });

    if (!creditReserved) {
      const { error: deleteError } = await admin
        .from("job_applications")
        .delete()
        .eq("id", application.id)
        .eq("user_id", user.id);
      if (deleteError) {
        throw deleteError;
      }
      applicationId = null;
      return applicationErrorResponse(
        "NO_CREDITS",
        getDailyLimitUpgradeMessage(plan),
        402
      );
    }

    const { error: queueEventError } = await admin.from("application_events").insert({
      application_id: application.id,
      user_id: user.id,
      event_type: "queued",
      message: "Application queued for the AI agent.",
      metadata: { platform: job.platform },
    });
    if (queueEventError) throw queueEventError;

    try {
      const event = ApplyStartEvent.create({
        applicationId: application.id,
        userId: user.id,
      });
      await event.validate();
      await inngest.send({
        id: applyStartEventId(application.id),
        name: event.name,
        data: event.data,
      });
    } catch (sendError) {
      const message =
        sendError instanceof Error ? sendError.message : "Unknown dispatch error";
      console.error("[api/applications] inngest dispatch failed:", message);

      await admin
        .from("job_applications")
        .update({
          status: "failed",
          status_message: "The AI worker could not be started. Your application credit was returned.",
          error: "Could not start the automation worker.",
        })
        .eq("id", application.id);
      await refundApplicationCredit(application.id, user.id);
      await admin.from("application_events").insert({
        application_id: application.id,
        user_id: user.id,
        event_type: "automation_error",
        message: "The AI worker could not be started.",
        metadata: { stage: "event_dispatch" },
      });

      return applicationErrorResponse(
        "INTERNAL_ERROR",
        "The AI Agent couldn't start. Your application credit has been returned.",
        500,
        message
      );
    }

    return NextResponse.json(
      { ok: true, applicationId: application.id, status: "queued" },
      { status: 201 }
    );
  } catch (error) {
    if (applicationId && userId) {
      const friendlyMessage = "The AI agent could not start. Your application credit was returned.";
      await Promise.allSettled([
        supabaseApplicationFailure(applicationId, userId, friendlyMessage),
        refundApplicationCredit(applicationId, userId),
      ]);
    }
    return applicationErrorResponse(
      "INTERNAL_ERROR",
      "The AI Agent couldn't start. Please try again.",
      500,
      error instanceof Error ? error.message : String(error)
    );
  }
}

async function supabaseApplicationFailure(
  applicationId: string,
  userId: string,
  message: string
): Promise<void> {
  const supabase = createAdminClient();
  await supabase
    .from("job_applications")
    .update({
      status: "failed",
      status_message: message,
      error: "Could not start the automation worker.",
    })
    .eq("id", applicationId)
    .eq("user_id", userId);
  await supabase.from("application_events").insert({
    application_id: applicationId,
    user_id: userId,
    event_type: "automation_error",
    message,
    metadata: { stage: "queue_setup" },
  });
}
