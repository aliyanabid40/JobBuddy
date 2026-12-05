/**
 * @file app/api/user/saved-answers/[id]/route.ts
 * Update or delete a specific saved answer (Phase 6, Part 3).
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const UpdateSavedAnswerSchema = z.object({
  answer: z.any(),
});

export async function PATCH(request: Request, props: RouteParams) {
  try {
    const params = await props.params;
    const answerId = params.id;

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = UpdateSavedAnswerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Invalid answer data" }, { status: 400 });
    }

    const { data, error } = await supabase
      .from("user_saved_answers")
      .update({
        answer: parsed.data.answer,
        updated_at: new Date().toISOString(),
      })
      .eq("id", answerId)
      .eq("user_id", user.id)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, answer: data });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message || "Server error" }, { status: 500 });
  }
}

export async function DELETE(request: Request, props: RouteParams) {
  try {
    const params = await props.params;
    const answerId = params.id;

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const { error } = await supabase
      .from("user_saved_answers")
      .delete()
      .eq("id", answerId)
      .eq("user_id", user.id);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message || "Server error" }, { status: 500 });
  }
}

