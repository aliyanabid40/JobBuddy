/**
 * @file app/api/interview/[id]/answer/route.ts
 * POST: Submit candidate's answer for strict evaluation.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { evaluateAnswer } from "@/lib/interview/service";

const SubmitAnswerSchema = z.object({
  questionIndex: z.number().int().min(0).max(4),
  userAnswer: z.string().min(5, "Answer must be at least 5 characters long").max(5000),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parseResult = SubmitAnswerSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { ok: false, error: parseResult.error.issues[0]?.message || "Invalid answer payload" },
        { status: 400 }
      );
    }

    const { questionIndex, userAnswer } = parseResult.data;

    const evaluation = await evaluateAnswer({
      sessionId: id,
      userId: user.id,
      questionIndex,
      userAnswer,
    });

    return NextResponse.json({
      ok: true,
      evaluation,
    });
  } catch (err: any) {
    console.error("[api/interview/[id]/answer POST] error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to evaluate answer" },
      { status: 500 }
    );
  }
}
