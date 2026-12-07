/**
 * @file scripts/dev-apply-run.ts
 * Dev harness that drives ONE real AI Apply run without the user's browser.
 *
 * It mirrors what app/api/applications/route.ts does on POST:
 *   1. pick an existing job from jobs_cache (a specific posting, not a board),
 *   2. insert a fresh job_applications row via the service-role client,
 *   3. reserve a credit through the same RPC the API route uses,
 *   4. insert the "queued" timeline event,
 *   5. send the job/application.detect event to the local Inngest dev server.
 *
 * Run:
 *   node --env-file=.env.local scripts/dev-apply-run.ts
 *   node --env-file=.env.local scripts/dev-apply-run.ts --platform lever
 *   node --env-file=.env.local scripts/dev-apply-run.ts --job-id <uuid>
 *   node --env-file=.env.local scripts/dev-apply-run.ts --url <job url>
 *   node --env-file=.env.local scripts/dev-apply-run.ts --watch
 *
 * Dry run is enforced by AI_APPLY_DRY_RUN in .env.local; this script never
 * changes it and never disables the submit guard.
 */

import { createClient } from "@supabase/supabase-js";
import { inngest } from "../lib/inngest/client.ts";
import { applyStartEventId } from "../lib/apply/eventIds.ts";
import { ApplyStartEvent } from "../lib/inngest/events.ts";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in env.");
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return undefined;
  const next = process.argv[idx + 1];
  return next && !next.startsWith("--") ? next : "";
}

const SPECIFIC_JOB_URL = /\/j\/|\/jobs?\/[a-z0-9-]{6,}|gh_jid=|jobId=/i;

async function pickJob() {
  const jobId = arg("job-id");
  if (jobId) {
    const { data, error } = await admin
      .from("jobs_cache")
      .select("id, user_id, title, company, platform, url, job_url, source_url")
      .eq("id", jobId)
      .maybeSingle();
    if (error || !data) throw new Error(`job ${jobId} not found: ${error?.message}`);
    return data;
  }

  const platform = arg("platform");
  const url = arg("url");
  let query = admin
    .from("jobs_cache")
    .select("id, user_id, title, company, platform, url, job_url, source_url")
    .order("fetched_at", { ascending: false })
    .limit(50);
  if (platform) query = query.eq("platform", platform);
  const { data, error } = await query;
  if (error || !data?.length) throw new Error(`no jobs found: ${error?.message}`);

  const needle = url?.toLowerCase();
  const match = data.find((j) => {
    const link = (j.job_url || j.url || "").toLowerCase();
    if (needle) return link.includes(needle);
    return SPECIFIC_JOB_URL.test(link);
  });
  if (!match) throw new Error("no specific job posting matched the filter");
  return match;
}

async function creditsFor(userId: string) {
  const { data } = await admin
    .from("user_credits")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

/**
 * Resume a run paused on a CAPTCHA by sending application/captcha.resolved,
 * mirroring app/api/applications/[id]/captcha-resume/route.ts with the
 * service-role client (no browser auth needed).
 *   node --env-file=.env.local scripts/dev-apply-run.ts --resume <applicationId>
 */
async function resumeCaptcha() {
  const applicationId = arg("resume");
  if (!applicationId) throw new Error("--resume requires an applicationId");
  const { data: app, error } = await admin
    .from("job_applications")
    .select("id, user_id, status, failure_reason")
    .eq("id", applicationId)
    .maybeSingle();
  if (error || !app) throw new Error(`application not found: ${error?.message}`);
  console.log("resume target:", {
    id: app.id,
    status: app.status,
    failure_reason: app.failure_reason,
  });
  await admin
    .from("job_applications")
    .update({
      failure_reason: null,
      status_message: "Resuming automation after CAPTCHA check...",
    })
    .eq("id", applicationId);
  const useV2 = process.env.APPLY_ENGINE?.trim().toLowerCase() === "v2";
  const res = await inngest.send({
    id: `${useV2 ? "human-done" : "captcha-resume"}-${applicationId}-${Date.now()}`,
    name: useV2 ? "apply/human-done" : "application/captcha.resolved",
    data: { applicationId, userId: app.user_id },
  });
  console.log(`${useV2 ? "human-done" : "captcha resume"} sent:`, JSON.stringify(res));
  console.log("APPLICATION_ID=" + applicationId);
}

async function main() {
  if (arg("resume") !== undefined) {
    await resumeCaptcha();
    return;
  }
  const job = await pickJob();
  const userId = job.user_id as string;
  const jobUrl = (job.job_url || job.url) as string;
  const platform = job.platform as string;

  console.log("── picked job ─────────────────────────────");
  console.log({ jobId: job.id, platform, title: job.title, url: jobUrl });

  const before = await creditsFor(userId);
  console.log("credits before:", before);

  const idempotencyKey = crypto.randomUUID();
  const { data: application, error: insertError } = await admin
    .from("job_applications")
    .insert({
      user_id: userId,
      job_id: job.id,
      platform,
      job_url: jobUrl,
      canonical_apply_url: jobUrl,
      job_title: job.title,
      company: job.company,
      status: "queued",
      status_message: "Dev harness: queued for AI scan.",
      idempotency_key: idempotencyKey,
    })
    .select("id")
    .single();

  if (insertError || !application?.id) {
    throw new Error(`insert failed: ${insertError?.message}`);
  }
  const applicationId = application.id;
  console.log("application id:", applicationId);

  const usageDate = new Date().toISOString().slice(0, 10);
  const { data: reserved, error: reserveError } = await admin.rpc("reserve_application_credit", {
    p_application_id: applicationId,
    p_user_id: userId,
    p_usage_date: usageDate,
    p_daily_limit: 999,
  });
  if (reserveError) throw new Error(`reserve credit failed: ${reserveError.message}`);
  console.log("credit reserved:", reserved);

  const after = await creditsFor(userId);
  console.log("credits after reserve:", after);

  await admin.from("application_events").insert({
    application_id: applicationId,
    user_id: userId,
    event_type: "queued",
    message: "Application queued by dev harness.",
    metadata: { platform, harness: true },
  });

  const useV2 = process.env.APPLY_ENGINE?.trim().toLowerCase() === "v2";
  let sendResult;
  if (useV2) {
    const event = ApplyStartEvent.create({ applicationId, userId });
    await event.validate();
    sendResult = await inngest.send({
      id: applyStartEventId(applicationId),
      name: event.name,
      data: event.data,
    });
  } else {
    sendResult = await inngest.send({
      id: `detect-${applicationId}`,
      name: "job/application.detect",
      data: { applicationId, userId },
    });
  }
  console.log("inngest send:", JSON.stringify(sendResult));

  const watch = process.argv.includes("--watch");
  if (watch) {
    console.log("── watching application_events (Ctrl+C to stop) ──");
    let last = "";
    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const { data: ev } = await admin
        .from("application_events")
        .select("created_at, event_type, step_key, attempt, message")
        .eq("application_id", applicationId)
        .order("created_at", { ascending: true });
      const { data: appRow } = await admin
        .from("job_applications")
        .select("status, failure_reason, error_code, failed_step, status_message, attempts, attempt_count")
        .eq("id", applicationId)
        .maybeSingle();
      const snapshot = JSON.stringify({ appRow, evCount: ev?.length ?? 0 });
      if (snapshot !== last) {
        last = snapshot;
        console.log("status:", JSON.stringify(appRow));
      }
      if (appRow && ["submitted", "dry_run", "unconfirmed", "failed", "cancelled", "missing_info"].includes(appRow.status)) {
        console.log("── final timeline ──");
        for (const e of ev ?? []) {
          console.log(`  ${e.created_at}  ${e.event_type}  [${e.step_key}#${e.attempt}]  ${e.message}`);
        }
        break;
      }
    }
  }

  console.log("APPLICATION_ID=" + applicationId);
}

main().catch((err) => {
  console.error("dev-apply-run failed:", err);
  process.exit(1);
});
