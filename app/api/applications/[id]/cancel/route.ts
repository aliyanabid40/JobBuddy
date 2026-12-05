/**
 * @file app/api/applications/[id]/cancel/route.ts
 * Cancel an active application (Phase 6, Part 6).
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refundApplicationCredit } from "@/lib/applications/credits";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, props: RouteParams) {
  try {
    const params = await props.params;
    const applicationId = params.id;

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const { data: application, error } = await supabase
      .from("job_applications")
      .select("id, status")
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (error || !application) {
      return NextResponse.json({ ok: false, error: "Application not found" }, { status: 404 });
    }

    const cancelReason = "Application cancelled by user.";
    const { data: cancelled, error: cancelError } = await supabase
      .from("job_applications")
      .update({
        status: "cancelled",
        status_message: cancelReason,
        updated_at: new Date().toISOString(),
      })
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .not("status", "in", '("submitted","dry_run","failed","cancelled","unsupported")')
      .select("id")
      .maybeSingle();
    if (cancelError || !cancelled) {
      return NextResponse.json(
        { ok: false, error: "This application can no longer be cancelled." },
        { status: 409 }
      );
    }

    // Refund credit
    await refundApplicationCredit(application.id, user.id);

    // Log audit event
    await supabase.from("application_events").insert({
      application_id: applicationId,
      user_id: user.id,
      event_type: "application_cancelled",
      message: cancelReason,
      metadata: {},
    });

    return NextResponse.json({ ok: true, status: "cancelled" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Server error";
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500 }
    );
  }
}
