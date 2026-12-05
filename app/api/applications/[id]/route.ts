/**
 * @file app/api/applications/[id]/route.ts
 * Single application inspection endpoint (Phase 6, Prompt B).
 *
 * GET - Returns the application details, live events timeline, and answers/missing fields.
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, props: RouteParams) {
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

    const [appRes, eventsRes, answersRes] = await Promise.all([
      supabase
        .from("job_applications")
        .select("*")
        .eq("id", applicationId)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("application_events")
        .select("id, event_type, message, metadata, created_at")
        .eq("application_id", applicationId)
        .order("created_at", { ascending: true }),
      supabase
        .from("application_answers")
        .select("id, field_key, category, label, answer, status, source")
        .eq("application_id", applicationId),
    ]);

    if (appRes.error || !appRes.data) {
      return NextResponse.json({ ok: false, error: "Application not found" }, { status: 404 });
    }

    return NextResponse.json({
      ok: true,
      application: appRes.data,
      events: eventsRes.data || [],
      answers: answersRes.data || [],
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Server error";
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request, props: RouteParams) {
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

    // Delete dependent tables for this application first if not cascading
    await Promise.all([
      supabase.from("application_events").delete().eq("application_id", applicationId),
      supabase.from("application_answers").delete().eq("application_id", applicationId),
    ]);

    const { error: deleteError } = await supabase
      .from("job_applications")
      .delete()
      .eq("id", applicationId)
      .eq("user_id", user.id);

    if (deleteError) {
      return NextResponse.json({ ok: false, error: deleteError.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, message: "Application deleted successfully." });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Server error";
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500 }
    );
  }
}

