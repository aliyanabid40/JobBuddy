/**
 * @file app/api/applications/[id]/answers/route.ts
 * Save user-provided answers for missing application fields (Phase 6, Part 3).
 *
 * Validates with Zod, updates application_answers, saves to user_saved_answers
 * if remember is checked, updates application status to ready_to_fill,
 * writes an application_events row, and resumes the LangGraph agent.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  fieldDisplayLabelMatches,
  getFieldDisplayLabel,
  normalize,
  isResumeField,
} from "@/lib/applications/mapProfileToFields";
import {
  InvalidStateTransitionError,
  assertTransition,
} from "@/lib/applications/stateMachine";
import {
  findMissingRequiredAnswers,
  hasUserProvidedAnswer,
} from "@/lib/applications/answer-validation";
import { validateAnswerForField } from "@/lib/applications/mapProfileToFields";
import type {
  DetectedField,
  FieldMapping,
  FieldType,
  SemanticCategory,
} from "@/lib/automation-types";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const AnswerItemSchema = z.object({
  fieldKey: z.string().min(1),
  label: z.string().default(""),
  category: z.string().nullable().optional(),
  fieldType: z.enum([
    "text",
    "email",
    "tel",
    "url",
    "number",
    "file",
    "select",
    "radio",
    "checkbox",
    "textarea",
    "date",
  ]).optional(),
  value: z.union([z.string(), z.array(z.string()), z.boolean()]),
});

const SaveAnswersSchema = z.object({
  answers: z.array(AnswerItemSchema).default([]),
  remember: z.boolean().default(true),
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
    const parsed = SaveAnswersSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Invalid payload" },
        { status: 400 }
      );
    }

    const { answers, remember } = parsed.data;

    // Only accept answers for fields this application actually paused on.
    const { data: application, error: appError } = await supabase
      .from("job_applications")
      .select("id, user_id, status, missing_fields, field_mappings")
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (appError || !application) {
      return NextResponse.json({ ok: false, error: "Application not found" }, { status: 404 });
    }

    if (application.status !== "missing_info" && application.status !== "ready_to_fill") {
      return NextResponse.json(
        { ok: false, error: "This application is no longer waiting for answers." },
        { status: 409 }
      );
    }

    const missingFields = (application.missing_fields ?? []) as FieldMapping[];
    const missingByKey = new Map(missingFields.map((field) => [field.fieldKey, field]));
    const answersByKey = new Map<string, (typeof answers)[number]>();

    // Query latest resume in case a resume upload is being answered
    const { data: latestResume } = await supabase
      .from("resumes")
      .select("storage_path, file_name")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: persistedAnswers, error: persistedAnswersError } = await supabase
      .from("application_answers")
      .select("field_key, answer")
      .eq("application_id", application.id)
      .eq("user_id", user.id);
    if (persistedAnswersError) {
      return NextResponse.json(
        { ok: false, error: "Could not load previously saved answers. Please retry." },
        { status: 500 }
      );
    }

    const answerValues = new Map<string, unknown>();
    for (const field of missingFields) {
      const saved = persistedAnswers?.find(
        (row) => row.field_key === normalize(field.fieldKey)
      );
      if (saved && hasUserProvidedAnswer(saved.answer, field.fieldType)) {
        answerValues.set(field.fieldKey, saved.answer);
      }
    }

    const invalidAnswers: Record<string, string> = {};
    for (const answer of answers) {
      const missing = missingByKey.get(answer.fieldKey);
      if (
        !missing ||
        !fieldDisplayLabelMatches(
          answer.fieldKey,
          answer.label,
          missing.fieldKey,
          missing.label
        )
      ) {
        return NextResponse.json(
          { ok: false, error: "One or more answers do not match this application form." },
          { status: 400 }
        );
      }

      const isResume =
        missing.category === "resume" ||
        missing.profileKey === "resume" ||
        isResumeField({ label: missing.label, type: missing.fieldType });

      if (isResume && (!answer.value || answer.value === "resume")) {
        answer.value = latestResume?.storage_path || latestResume?.file_name || "resume";
      }

      if (!hasUserProvidedAnswer(answer.value, missing.fieldType) && !isResume) continue;

      const required = missing.required ?? missing.missing;

      if (
        missing.fieldType === "checkbox" &&
        Array.isArray(answer.value) &&
        missing.options?.length
      ) {
        if (answer.value.some((value) => !missing.options?.includes(value))) {
          invalidAnswers[answer.fieldKey] = `Choose a valid option for "${missing.label}".`;
          continue;
        }
      } else {
        const value = typeof answer.value === "boolean"
          ? String(answer.value)
          : Array.isArray(answer.value)
            ? answer.value.join(", ")
            : answer.value;
        const field: DetectedField = {
          key: missing.fieldKey,
          label: missing.label,
          type: missing.fieldType as FieldType,
          required,
          options: missing.options,
          category: (missing.category ?? answer.category ?? undefined) as SemanticCategory | undefined,
          requiresManualAnswer: false,
        };
        const validated = validateAnswerForField(value, field);
        if (validated === null) {
          invalidAnswers[answer.fieldKey] = `Enter a valid answer for "${missing.label}".`;
          continue;
        }
        if (typeof answer.value === "string") {
          answer.value = validated;
        }
      }

      answersByKey.set(answer.fieldKey, answer);
      answerValues.set(
        answer.fieldKey,
        Array.isArray(answer.value) ? JSON.stringify(answer.value) : answer.value
      );
    }

    const providedAnswers = [...answersByKey.values()];
    const satisfiedResumeFields = new Set(
      latestResume?.storage_path
        ? missingFields
            .filter(
              (field) =>
                field.category === "resume" ||
                field.profileKey === "resume" ||
                isResumeField({ label: field.label, type: field.fieldType })
            )
            .map((field) => field.fieldKey)
        : []
    );
    const missingRequiredFields = findMissingRequiredAnswers(
      missingFields,
      answerValues,
      satisfiedResumeFields
    );
    const remainingFields = missingFields.filter(
      (field) =>
        missingRequiredFields.some((missing) => missing.fieldKey === field.fieldKey) ||
        Object.hasOwn(invalidAnswers, field.fieldKey)
    );

    const complete = remainingFields.length === 0;
    if (providedAnswers.length === 0 && !complete) {
      return NextResponse.json(
        {
          ok: false,
          error: "No answers could be saved. Correct the highlighted answer(s) and try again.",
          invalidAnswers,
        },
        { status: 400 }
      );
    }

    if (complete && application.status === "missing_info") {
      try {
        assertTransition("missing_info", "ready_to_fill");
      } catch (error) {
        if (error instanceof InvalidStateTransitionError) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
        }
        throw error;
      }
    }

    const now = new Date().toISOString();
    const answerRows = providedAnswers.map((answer) => {
      const label = getFieldDisplayLabel(
        answer.fieldKey,
        missingByKey.get(answer.fieldKey)?.label ?? answer.label
      );
      return {
        application_id: application.id,
        user_id: user.id,
        field_key: normalize(answer.fieldKey),
        question_key: label,
        category: answer.category || null,
        label,
        answer:
          typeof answer.value === "string"
            ? answer.value
            : Array.isArray(answer.value)
              ? JSON.stringify(answer.value)
              : String(answer.value),
        status: "filled",
        source: "user_input",
        updated_at: now,
      };
    });

    if (answerRows.length > 0) {
      const { error: appAnswersError } = await supabase
        .from("application_answers")
        .upsert(answerRows, { onConflict: "application_id,field_key" });
      if (appAnswersError) {
        return NextResponse.json(
          { ok: false, error: "Could not save your application answers. Please try again." },
          { status: 500 }
        );
      }
    }

    if (remember && providedAnswers.length > 0) {
      const savedRows = providedAnswers.map((answer) => {
        const label = getFieldDisplayLabel(
          answer.fieldKey,
          missingByKey.get(answer.fieldKey)?.label ?? answer.label
        );
        return {
          user_id: user.id,
          field_key: normalize(answer.fieldKey),
          category: answer.category || null,
          label,
          answer: answer.value,
          updated_at: now,
        };
      });
      const { error: savedAnswersError } = await supabase
        .from("user_saved_answers")
        .upsert(savedRows, { onConflict: "user_id,field_key" });
      if (savedAnswersError) {
        return NextResponse.json(
          { ok: false, error: "Your application answers were saved, but could not be remembered for future applications." },
          { status: 500 }
        );
      }
    }

    const answeredValues = new Map(
      providedAnswers.map((answer) => [
        answer.fieldKey,
        typeof answer.value === "string"
          ? answer.value
          : Array.isArray(answer.value)
            ? JSON.stringify(answer.value)
            : String(answer.value),
      ])
    );
    const updatedMappings = ((application.field_mappings ?? []) as FieldMapping[]).map(
      (mapping) => {
        const value = answeredValues.get(mapping.fieldKey);
        if (value !== undefined) {
          return {
            ...mapping,
            value,
            source: "user" as const,
            status: "filled" as const,
            missing: false,
          };
        }
        const isResume =
          mapping.category === "resume" ||
          mapping.profileKey === "resume" ||
          isResumeField({ label: mapping.label, type: mapping.fieldType });
        if (isResume && latestResume?.storage_path) {
          return {
            ...mapping,
            fieldType: "file" as const,
            category: "resume" as const,
            profileKey: "resume",
            value: latestResume.storage_path,
            source: "profile" as const,
            status: "filled" as const,
            missing: false,
          };
        }
        return mapping;
      }
    );

    const existingMappingKeys = new Set(updatedMappings.map((m) => m.fieldKey));
    for (const missing of missingFields) {
      if (existingMappingKeys.has(missing.fieldKey)) continue;
      const value = answeredValues.get(missing.fieldKey);
      if (value !== undefined) {
        updatedMappings.push({
          ...missing,
          value,
          source: "user" as const,
          status: "filled" as const,
          missing: false,
        });
      }
    }

    const updatedStatusMessage = complete
      ? "Your answers are saved. The AI agent is resuming."
      : `Your answers are saved. ${remainingFields.length} answer(s) remain.`;
    const { data: updated, error: updateError } = await supabase
      .from("job_applications")
      .update({
        status: complete ? "ready_to_fill" : "missing_info",
        status_message: updatedStatusMessage,
        field_mappings: updatedMappings,
        missing_fields: remainingFields,
        updated_at: now,
      })
      .eq("id", application.id)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();
    if (updateError || !updated) {
      return NextResponse.json(
        { ok: false, error: "Could not update this application. Please try again." },
        { status: 500 }
      );
    }

    if (!complete) {
      try {
        const { createAdminClient } = await import("@/lib/supabase/admin");
        const admin = createAdminClient();
        await admin.from("application_events").insert({
          application_id: application.id,
          user_id: user.id,
          event_type: "partial_info_saved",
          message: `Saved ${providedAnswers.length} answer(s); ${missingRequiredFields.length} required answer(s) remain.`,
          metadata: {
            answersCount: providedAnswers.length,
            remainingCount: missingRequiredFields.length,
          },
        });
      } catch (eventErr) {
        console.warn("[api/applications/answers] partial-answer event warning:", eventErr);
      }
      return NextResponse.json({
        ok: true,
        complete: false,
        status: "missing_info",
        remainingCount: remainingFields.length,
        remainingFieldKeys: remainingFields.map((field) => field.fieldKey),
        invalidAnswers,
        message: updatedStatusMessage,
      });
    }

    try {
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const admin = createAdminClient();
      await admin.from("application_events").upsert(
        {
          application_id: application.id,
          user_id: user.id,
          event_type: "info_completed",
          message: `User completed ${providedAnswers.length} required question(s).`,
          step_key: `info_completed_${Date.now()}`,
          attempt: 1,
          metadata: {
            answersCount: providedAnswers.length,
            fieldKeys: providedAnswers.map((a) => a.fieldKey),
            rememberSaved: remember,
          },
        },
        {
          onConflict: "application_id,step_key,attempt",
          ignoreDuplicates: true,
        }
      );
    } catch (eventErr) {
      console.warn("[api/applications/answers] application_events upsert warning:", eventErr);
    }

    try {
      const { inngest } = await import("@/lib/inngest/client");
      await inngest.send([
        {
          name: "apply/user-answer",
          data: {
            applicationId: application.id,
            userId: user.id,
            answers: Object.fromEntries(
              providedAnswers.map((answer) => [
                answer.fieldKey,
                typeof answer.value === "string"
                  ? answer.value
                  : Array.isArray(answer.value)
                    ? answer.value.join(", ")
                    : String(answer.value),
              ])
            ),
          },
        },
      ]);
    } catch (inngestErr) {
      console.error(
        "[api/applications/answers] inngest.send failed:",
        inngestErr instanceof Error ? inngestErr.message : "unknown error"
      );
      return NextResponse.json(
        {
          ok: false,
          error: "Answers were saved, but automation could not resume. Please retry.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      ok: true,
      status: "ready_to_fill",
      message: "Answers saved successfully. Automation resuming.",
    });
  } catch (error: unknown) {
    console.error(
      "[api/applications/answers] unexpected error:",
      error instanceof Error ? error.message : "unknown error"
    );
    return NextResponse.json(
      { ok: false, error: "Could not save answers. Please try again." },
      { status: 500 }
    );
  }
}
