/**
 * @file app/api/applications/[id]/answers/route.ts
 * Save user-provided answers for missing application fields (Phase 6, Part 3).
 *
 * Validates with Zod, updates application_answers, saves to user_saved_answers
 * if remember is checked, updates application status to ready_to_fill,
 * writes an application_events row, and sends Inngest event application/info.completed.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { inngest } from "@/lib/inngest/client";
import { normalize } from "@/lib/applications/mapProfileToFields";
import {
  InfoCompletedEvent,
  InfoCompletedEventSchema,
} from "@/lib/inngest/events";
import {
  InvalidStateTransitionError,
  assertTransition,
} from "@/lib/applications/stateMachine";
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
  label: z.string().min(1),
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
  answers: z.array(AnswerItemSchema).min(1, "At least one answer is required."),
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

    if (application.status === "missing_info") {
      try {
        assertTransition("missing_info", "ready_to_fill");
      } catch (error) {
        if (error instanceof InvalidStateTransitionError) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
        }
        throw error;
      }
    }

    const missingFields = (application.missing_fields ?? []) as FieldMapping[];
    const missingByKey = new Map(missingFields.map((field) => [field.fieldKey, field]));
    const answersByKey = new Map(answers.map((answer) => [answer.fieldKey, answer]));

    for (const answer of answers) {
      const missing = missingByKey.get(answer.fieldKey);
      if (!missing || missing.label !== answer.label) {
        return NextResponse.json(
          { ok: false, error: "One or more answers do not match this application form." },
          { status: 400 }
        );
      }

      const required = missing.required ?? missing.missing;
      const empty =
        answer.value === "" ||
        (typeof answer.value === "string" && answer.value.trim().length === 0) ||
        (Array.isArray(answer.value) && answer.value.length === 0) ||
        (missing.fieldType === "checkbox" && answer.value === false);
      if (required && empty) {
        return NextResponse.json(
          { ok: false, error: `"${missing.label}" is required.` },
          { status: 400 }
        );
      }

      if (!empty) {
        if (
          missing.fieldType === "checkbox" &&
          Array.isArray(answer.value) &&
          missing.options?.length
        ) {
          if (answer.value.some((value) => !missing.options?.includes(value))) {
            return NextResponse.json(
              { ok: false, error: `Choose a valid option for "${missing.label}".` },
              { status: 400 }
            );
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
          if (!validateAnswerForField(value, field)) {
            return NextResponse.json(
              { ok: false, error: `Enter a valid answer for "${missing.label}".` },
              { status: 400 }
            );
          }
        }
      }
    }

    const missingRequiredFields = missingFields.filter((field) => {
      const required = field.required ?? field.missing;
      const answer = answersByKey.get(field.fieldKey);
      if (!required || !answer) return required;
      if (answer.value === false && field.fieldType === "checkbox") return true;
      if (typeof answer.value === "string") return answer.value.trim().length === 0;
      if (Array.isArray(answer.value)) return answer.value.length === 0;
      return false;
    });

    if (missingRequiredFields.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          error: `Please complete all required questions (${missingRequiredFields.length} remaining).`,
        },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const answerRows = answers.map((answer) => ({
      application_id: application.id,
      user_id: user.id,
      field_key: normalize(answer.fieldKey),
      question_key: answer.label,
      category: answer.category || null,
      label: answer.label,
      answer:
        typeof answer.value === "string"
          ? answer.value
          : Array.isArray(answer.value)
            ? JSON.stringify(answer.value)
            : String(answer.value),
      status: "filled",
      source: "user_input",
      updated_at: now,
    }));

    const { error: appAnswersError } = await supabase
      .from("application_answers")
      .upsert(answerRows, { onConflict: "application_id,field_key" });
    if (appAnswersError) {
      return NextResponse.json(
        { ok: false, error: "Could not save your application answers. Please try again." },
        { status: 500 }
      );
    }

    if (remember) {
      const savedRows = answers.map((answer) => ({
        user_id: user.id,
        field_key: normalize(answer.fieldKey),
        category: answer.category || null,
        label: answer.label,
        answer: answer.value,
        updated_at: now,
      }));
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
      answers.map((answer) => [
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
        return value === undefined
          ? mapping
          : {
              ...mapping,
              value,
              source: "user" as const,
              status: "filled" as const,
              missing: false,
            };
      }
    );

    const updatedStatusMessage = "Your answers are saved. The AI agent is resuming.";
    const { data: updated, error: updateError } = await supabase
      .from("job_applications")
      .update({
        status: "ready_to_fill",
        status_message: updatedStatusMessage,
        field_mappings: updatedMappings,
        missing_fields: [],
        updated_at: now,
      })
      .eq("id", application.id)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();
    if (updateError || !updated) {
      return NextResponse.json(
        { ok: false, error: "Could not resume this application. Please try again." },
        { status: 500 }
      );
    }

    const { error: eventError } = await supabase.from("application_events").insert({
      application_id: application.id,
      user_id: user.id,
      event_type: "info_completed",
      message: `User completed ${answers.length} required question(s).`,
      metadata: {
        answersCount: answers.length,
        fieldKeys: answers.map((a) => a.fieldKey),
        rememberSaved: remember,
      },
    });
    if (eventError) {
      return NextResponse.json(
        { ok: false, error: "Your answers were saved, but the application timeline could not be updated." },
        { status: 500 }
      );
    }

    // Re-send is safe: the worker matches the application ID and reloads the
    // persisted mappings after receiving this event.
    try {
      const eventData = InfoCompletedEventSchema.parse({
        applicationId: application.id,
        userId: user.id,
      });
      const event = InfoCompletedEvent.create(eventData);
      await event.validate();
      await inngest.send({ name: event.name, data: event.data });
    } catch {
      return NextResponse.json(
        { ok: false, error: "Your answers were saved, but the AI worker could not be resumed. Please retry." },
        { status: 502 }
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
