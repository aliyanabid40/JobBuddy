/**
 * @file app/api/applications/[id]/tracker/route.ts
 * PATCH - Update tracker_stage and/or tracker_notes for an owned application.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const PatchTrackerSchema = z.object({
  tracker_stage: z.enum(["submitted", "interview", "offer", "rejected"]).optional(),
  tracker_notes: z.string().max(4000).optional(),
});

export async function PATCH(request: Request, props: RouteParams) {
  try {
    const { id: applicationId } = await props.params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = PatchTrackerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Invalid tracker update payload." },
        { status: 400 }
      );
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (parsed.data.tracker_stage !== undefined) {
      patch.tracker_stage = parsed.data.tracker_stage;
    }
    if (parsed.data.tracker_notes !== undefined) {
      patch.tracker_notes = parsed.data.tracker_notes;
    }

    const { data, error } = await supabase
      .from("job_applications")
      .update(patch)
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .select("id, tracker_stage, tracker_notes")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json(
        { ok: false, error: "Application not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, application: data });
  } catch (err) {
    console.error("[api/applications/[id]/tracker PATCH] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not update tracker card." },
      { status: 500 }
    );
  }
}
