/**
 * @file app/api/apply/status/route.ts
 * Returns the most recent non-failed, non-cancelled job_application row
 * for the authenticated user and the given jobId.
 *
 * GET /api/apply/status?jobId=<uuid>
 *
 * Response shapes:
 *   { applicationId: string; status: string; status_message: string | null; job_url: string | null }
 *   { applicationId: null }   — no active application found
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Statuses that mean the application is complete (terminal, non-active). */
const INACTIVE_STATUSES = ["cancelled", "failed"];

/** After a CAPTCHA failure, block auto-retry for the same job for this long. */
const CAPTCHA_COOLDOWN_MS = 30 * 60 * 1000;

export async function GET(request: Request) {
  // Read request-bound URL data outside the error handler so Cache Components
  // can treat prerender bailouts as dynamic work rather than an application error.
  const { searchParams } = new URL(request.url);
  const jobId = searchParams.get("jobId");

  try {
    if (!jobId) {
      return NextResponse.json(
        { error: "jobId query parameter is required." },
        { status: 400 }
      );
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Not authenticated." },
        { status: 401 }
      );
    }

    // Find the most recent application for this job that is not in a failed/
    // cancelled terminal state. If the user has re-tried and there are multiple
    // rows, we want the newest active one.
    const { data: row, error: queryError } = await supabase
      .from("job_applications")
      .select("*")
      .eq("user_id", user.id)
      .eq("job_id", jobId)
      .not("status", "in", `(${INACTIVE_STATUSES.map((s) => `"${s}"`).join(",")})`)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (queryError) {
      console.error("[api/apply/status] query failed:", queryError.message);
      return NextResponse.json(
        { error: "Could not look up application status." },
        { status: 500 }
      );
    }

    // Recent CAPTCHA failures put this user + job into a short cooldown.
    const { data: cooldownRow } = await supabase
      .from("job_applications")
      .select("id")
      .eq("user_id", user.id)
      .eq("job_id", jobId)
      .eq("error_code", "CAPTCHA_REQUIRED")
      .gte("updated_at", new Date(Date.now() - CAPTCHA_COOLDOWN_MS).toISOString())
      .limit(1)
      .maybeSingle();

    const captchaCooldown = Boolean(cooldownRow);

    if (!row) {
      return NextResponse.json({ applicationId: null, captchaCooldown });
    }

    return NextResponse.json({
      applicationId: row.id,
      status: row.status,
      status_message: row.status_message ?? null,
      job_url: row.job_url ?? null,
      missing_fields: row.missing_fields ?? [],
      error: row.error ?? null,
      error_code: row.error_code ?? null,
      failure_reason: row.failure_reason ?? null,
      failed_step: row.failed_step ?? null,
      attempt_count: row.attempt_count ?? null,
      error_log: row.error_log ?? null,
      browserbase_session_id: row.browserbase_session_id ?? null,
      browserbase_session_url: row.browserbase_session_url ?? null,
      created_at: row.created_at ?? null,
      updated_at: row.updated_at ?? null,
      captchaCooldown,
    });
  } catch (error) {
    console.error(
      "[api/apply/status] unexpected error:",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json(
      { error: "Unexpected server error." },
      { status: 500 }
    );
  }
}
