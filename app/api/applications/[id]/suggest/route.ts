/**
 * @file app/api/applications/[id]/suggest/route.ts
 * AI draft suggestion for open-text form fields (Phase 6, Part 3).
 *
 * Generates suggestions strictly grounded in the candidate's profile and resume.
 * Refuses to generate or suggest affirmative answers for sensitive/legal fields.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isSensitiveField } from "@/lib/applications/mapProfileToFields";
import type { SemanticCategory } from "@/lib/automation-types";
import {
  getGeminiApiKeys,
  createGeminiClient,
  getGeminiCandidateModels,
} from "@/lib/ai/gemini";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const SuggestRequestSchema = z.object({
  label: z.string().min(1),
  category: z.string().nullable().optional(),
});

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

    const body = await request.json().catch(() => null);
    const parsed = SuggestRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Invalid request payload" }, { status: 400 });
    }

    const { label } = parsed.data;
    const category = parsed.data.category ?? undefined;

    // Guardrail: Never suggest legal, work auth, or demographic answers!
    if (isSensitiveField(label, category as SemanticCategory | undefined)) {
      return NextResponse.json({
        ok: false,
        error: "Sensitive questions cannot be pre-filled by AI. Please choose an answer directly.",
      });
    }

    // Load user profile & experience & summary
    const [profileRes, expRes, eduRes, skillsRes] = await Promise.all([
      supabase.from("profiles").select("full_name, summary").eq("id", user.id).maybeSingle(),
      supabase
        .from("experiences")
        .select("company, title, start_date, end_date")
        .eq("user_id", user.id)
        .order("is_current", { ascending: false }),
      supabase.from("educations").select("institution, degree, field_of_study").eq("user_id", user.id),
      supabase.from("skills").select("name").eq("user_id", user.id),
    ]);

    const profileText = `
Name: ${profileRes.data?.full_name || ""}
Summary: ${profileRes.data?.summary || ""}
Skills: ${(skillsRes.data || []).map((s) => s.name).join(", ")}
Experience: ${(expRes.data || []).map((e) => `${e.title} at ${e.company}`).join("; ")}
Education: ${(eduRes.data || []).map((ed) => `${ed.degree} in ${ed.field_of_study} from ${ed.institution}`).join("; ")}
`.trim();

    const keys = getGeminiApiKeys();
    const client = createGeminiClient(keys[0]);
    const models = getGeminiCandidateModels();

    const prompt = `
You are drafting a concise response for a job application question on behalf of the candidate.
Question: "${label}"

Candidate Profile:
${profileText}

Rules:
1. Ground your response strictly in the candidate's real profile above.
2. Never invent companies, credentials, projects, or facts that are not present.
3. Keep the answer clear, professional, and within 2-4 sentences.
4. Output only the suggested text without markdown headers, prefixes, or disclaimers.
`;

    for (const model of models) {
      try {
        const result = await client.models.generateContent({
          model,
          contents: prompt,
        });
        const suggestion = result.text?.trim();
        if (suggestion) {
          return NextResponse.json({ ok: true, suggestion });
        }
      } catch {
        continue;
      }
    }

    return NextResponse.json({
      ok: false,
      error: "Could not generate suggestion at this time.",
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Server error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

