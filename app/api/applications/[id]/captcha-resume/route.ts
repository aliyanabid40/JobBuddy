/**
 * @file app/api/applications/[id]/captcha-resume/route.ts
 * Resume an Inngest AI Apply run after the user completes a CAPTCHA in Watch Live.
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createBrowserbaseClient } from "@/lib/applications/browserbase-session";
import { inngest } from "@/lib/inngest/client";
import {
  CaptchaResolvedEvent,
  CaptchaResolvedEventSchema,
} from "@/lib/inngest/events";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(_request: Request, props: RouteParams) {
  try {
    const { id: applicationId } = await props.params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    }

    const admin = createAdminClient();
    const { data: app, error: appErr } = await admin
      .from("job_applications")
      .select("id, user_id, status, failure_reason, browserbase_session_id")
      .eq("id", applicationId)
      .maybeSingle();

    if (appErr || !app) {
      return NextResponse.json({ error: "Application not found." }, { status: 404 });
    }
    if (app.user_id !== user.id) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    if (app.status !== "missing_info" || app.failure_reason !== "captcha") {
      return NextResponse.json(
        { error: "Application is not paused on a CAPTCHA check." },
        { status: 409 }
      );
    }

    if (!app.browserbase_session_id) {
      return NextResponse.json(
        { error: "The CAPTCHA browser session is unavailable. Start the application again." },
        { status: 409 }
      );
    }

    try {
      const browserbase = await createBrowserbaseClient();
      const liveSession = await browserbase.sessions.retrieve(
        app.browserbase_session_id
      );
      if (liveSession.status !== "RUNNING") {
        return NextResponse.json(
          { error: "The CAPTCHA browser session expired. Start the application again." },
          { status: 409 }
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Could not verify the CAPTCHA browser session. Please try again shortly." },
        { status: 503 }
      );
    }

    await inngest.send({
      id: `captcha-resume-${applicationId}-${Date.now()}`,
      name: CaptchaResolvedEvent.name,
      data: CaptchaResolvedEventSchema.parse({
        applicationId,
        userId: user.id,
      }),
    });

    await admin
      .from("job_applications")
      .update({
        failure_reason: null,
        status_message: "Resuming automation after CAPTCHA check...",
      })
      .eq("id", applicationId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[api/applications/captcha-resume] error:", error);
    return NextResponse.json(
      { error: "Could not resume application." },
      { status: 500 }
    );
  }
}
